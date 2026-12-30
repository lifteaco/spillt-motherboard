// SpillT Motherboard — direct Instagram auto-publish.
// Deploy in Supabase Edge Functions as "publish-to-instagram".
//
// Alison's rule (23 Dec 2026): once Alison + Phoebe have approved (2/2; Kera not needed), liftea.co@gmail.com has overridden, or fast lane, Motherboard itself queues it and
// publishes at the card time to @spill.t.co. Music named on the card is
// attached to the post via Meta's Instagram Audio API (Facebook Login
// route only) — never baked into the video, and never silently dropped:
// if the exact track is not in the third-party audio catalogue, the row
// fails visibly instead of publishing silent. Undo / needs-changes
// cancels the queue row before publish.
//
// Instagram's API has no future-schedule field, so this function is the
// scheduler: pg_cron calls {mode:"reconcile"} every minute; it syncs the
// queue from cards+votes, then publishes due rows
// (container -> poll FINISHED -> media_publish). A container left
// processing is resumed next run, never recreated. Any publish call
// whose outcome is uncertain parks the row as unknown_do_not_retry.
//
// Secrets (Supabase dashboard > Edge Functions > Secrets; never repo/chat):
//   META_ACCESS_TOKEN     long-lived Facebook user/Page token, Page linked
//                         to @spill.t.co, scopes instagram_basic,
//                         instagram_content_publish, pages_show_list,
//                         pages_read_engagement, pages_read_user_content
//   META_IG_USER_ID       IG professional account id for @spill.t.co
//   INSTAGRAM_CRON_SECRET shared with pg_cron Vault secret
// Optional: META_GRAPH_VERSION (default v26.0)
// SUPABASE_URL / SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE_KEY are
// provided automatically by Supabase.
import { createClient } from "jsr:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-cron-secret",
};
const EXPECTED_USERNAME = "spill.t.co";
const EDITORS = [
  "liftea.co@gmail.com",
  "alisonhengzl@gmail.com",
  "l.puayboon@gmail.com",
];
// Alison + Phoebe 2/2 gate (31 Dec 2026; Kera votes do not count): latest vote per person wins; undo rows are needs_changes
// with an [undo-vote] note and count as no vote.
const TEAM_APPROVERS: Record<string, string[]> = {
  Alison: ["alison", "alison heng", "liftea", "liftea co"],
  Phoebe: ["phoebe", "phoebe loh", "phoebe loh puay boon", "puay boon", "l puayboon"],
};

function canonicalApprover(authorName: string): string | null {
  const norm = String(authorName || "").toLowerCase()
    .replace(/[^a-z ]+/g, " ").replace(/\s+/g, " ").trim();
  for (const [name, aliases] of Object.entries(TEAM_APPROVERS)) {
    if (aliases.includes(norm)) return name;
  }
  return null;
}
function marker(dateLabel: string, name: string): string | null {
  const m = new RegExp("\\[" + name + ":([^\\]]+)\\]").exec(dateLabel || "");
  return m ? m[1] : null;
}
function decodeMarker(v: string | null): string {
  if (!v) return "";
  try { return decodeURIComponent(v); } catch { return v; }
}
function destinations(platform: string) {
  const lower = String(platform || "").toLowerCase();
  return {
    instagram: lower.includes("instagram") &&
      !lower.includes("instagram stories"),
  };
}
function mediaList(item: any): { url: string; type: string }[] {
  const raw = String(item.media_url || "").trim();
  if (!raw) return [];
  let urls: string[] = [];
  if (raw.startsWith("[")) {
    try {
      const parsed = JSON.parse(raw);
      urls = (Array.isArray(parsed) ? parsed : []).map((x: any) =>
        typeof x === "string" ? x : x?.url
      ).filter(Boolean);
    } catch { urls = []; }
  } else {
    urls = [raw];
  }
  return urls.map((url) => ({
    url,
    type: /\.(mp4|mov|webm)(\?|$)/i.test(url) ? "video" : "image",
  }));
}
function plannedPostAt(item: any): Date | null {
  const m = marker(item.date_label, "post-at");
  if (m) {
    const at = new Date(m);
    if (!isNaN(at.getTime())) return at;
  }
  const d = /^(\d{4}-\d{2}-\d{2})/.exec(item.date_label || "");
  if (d) {
    const due = new Date(d[1] + "T10:00:00+08:00");
    if (!isNaN(due.getTime())) return due;
  }
  return null;
}
async function sha256(text: string): Promise<string> {
  const buf = await crypto.subtle.digest(
    "SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)]
    .map((b) => b.toString(16).padStart(2, "0")).join("");
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { ...cors, "Content-Type": "application/json" },
    });
  try {
    // Auth: pg_cron shared secret, or a signed-in full editor (manual
    // reconcile from the dashboard/page). Nobody else can trigger this.
    const cronSecret = Deno.env.get("INSTAGRAM_CRON_SECRET");
    const isCron = !!cronSecret &&
      req.headers.get("x-cron-secret") === cronSecret;
    if (!isCron) {
      const authClient = createClient(
        Deno.env.get("SUPABASE_URL")!,
        Deno.env.get("SUPABASE_ANON_KEY")!,
        { global: { headers: { Authorization: req.headers.get("Authorization") || "" } } },
      );
      const { data } = await authClient.auth.getUser();
      const email = (data?.user?.email || "").toLowerCase();
      if (!EDITORS.includes(email)) return json({ error: "editors_only" }, 403);
    }

    const admin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );
    const token = Deno.env.get("META_ACCESS_TOKEN");
    const igUserId = Deno.env.get("META_IG_USER_ID");
    const graphVersion = Deno.env.get("META_GRAPH_VERSION") || "v26.0";
    const graph = `https://graph.facebook.com/${graphVersion}`;

    const [{ data: items }, { data: votes }, { data: queue },
      { data: comments }] =
      await Promise.all([
        admin.from("content_items").select("*").eq("section", "review"),
        admin.from("approval_votes").select("*")
          .order("created_at", { ascending: false }).limit(500),
        admin.from("instagram_publish_queue").select("*"),
        admin.from("team_comments").select("*")
          .order("created_at", { ascending: false }).limit(500),
      ]);
    const queueByCard = new Map((queue || []).map((q: any) => [q.card_id, q]));

    // Latest vote per approver per card (votes newest-first).
    function approval(item: any) {
      const latest: Record<string, string> = {};
      let finalApprovalAt: Date | null = null;
      for (const v of votes || []) {
        if (v.item !== item.id && v.item !== item.title) continue;
        const who = canonicalApprover(v.author_name);
        if (!who || who in latest) continue;
        latest[who] = String(v.note || "").startsWith("[undo-vote]")
          ? "undo" : v.vote;
        if (latest[who] === "approve") {
          const t = new Date(v.created_at);
          if (!isNaN(t.getTime()) &&
              (!finalApprovalAt || t > finalApprovalAt)) finalApprovalAt = t;
        }
      }
      const approved = Object.keys(TEAM_APPROVERS)
        .filter((n) => latest[n] === "approve");
      // Alison admin override (24 Dec 2026): latest [approval-override:on]
      // marker by Alison unlocks the 2/2 gate; a later needs-changes/undo
      // vote clears it. Votes themselves are untouched.
      let overrideActive = false;
      for (const c of comments || []) {
        if (c.topic !== item.id && c.topic !== item.title) continue;
        const m = /^\[approval-override:(on|off)\]/.exec(String(c.body || "").trim());
        if (!m) continue;
        if (canonicalApprover(c.author_name) !== "Alison") continue;
        if (m[1] === "on") {
          const at = new Date(c.created_at).getTime();
          overrideActive = !(votes || []).some((v: any) =>
            (v.item === item.id || v.item === item.title) &&
            v.vote === "needs_changes" &&
            new Date(v.created_at).getTime() > at);
          if (overrideActive) {
            const t = new Date(c.created_at);
            if (!isNaN(t.getTime()) &&
                (!finalApprovalAt || t > finalApprovalAt)) finalApprovalAt = t;
          }
        }
        break;
      }
      // liftea.co@gmail.com override (31 Dec 2026): Alison approve vote
      // stamped [liftea-override] unlocks alone unless later cleared.
      const lifteaVote = (votes || []).find((v: any) =>
        (v.item === item.id || v.item === item.title) &&
        v.vote === "approve" && canonicalApprover(v.author_name) === "Alison" &&
        String(v.note || "").includes("[liftea-override]"));
      let lifteaOverride = false;
      if (lifteaVote) {
        const at = new Date(lifteaVote.created_at).getTime();
        lifteaOverride = !(votes || []).some((v: any) =>
          (v.item === item.id || v.item === item.title) &&
          v.vote === "needs_changes" &&
          new Date(v.created_at).getTime() > at);
        if (lifteaOverride) {
          const t = new Date(lifteaVote.created_at);
          if (!isNaN(t.getTime()) &&
              (!finalApprovalAt || t > finalApprovalAt)) finalApprovalAt = t;
        }
      }
      return {
        allApproved: (approved.includes('Alison') && approved.includes('Phoebe')) || overrideActive || lifteaOverride || /\[fastlane:/.test(String(item.date_label || '')),
        approved,
        finalApprovalAt,
      };
    }

    const summary: Record<string, unknown> = {
      queued: [], cancelled: [], published: [], blocked: [], failed: [],
    };

    // ---- Reconcile queue from cards + votes -------------------------------
    for (const item of items || []) {
      if (!destinations(item.platform).instagram) continue;
      if (/posted/i.test(item.status || "")) continue;
      if (/idea/i.test(item.status || "")) continue;
      const media = mediaList(item);
      const gate = approval(item);
      const existing = queueByCard.get(item.id);
      const eligible = gate.allApproved && media.length > 0 &&
        !!(item.caption || "").trim();

      if (!eligible) {
        // Undo / needs-changes / media or caption removed: cancel before
        // publish. Never touch published/processing/unknown rows.
        if (existing && ["queued", "blocked_not_connected"].includes(existing.status)) {
          await admin.from("instagram_publish_queue")
            .update({ status: "cancelled",
              last_error: "Approval/media/caption no longer complete (Alison + Phoebe 2/2 / liftea override gate)." })
            .eq("id", existing.id).eq("status", existing.status);
          (summary.cancelled as string[]).push(item.id);
        }
        continue;
      }

      let publishAt = plannedPostAt(item);
      if (!publishAt) {
        const base = gate.finalApprovalAt || new Date();
        const sg = new Date(base.getTime() + 8 * 3600 * 1000);
        publishAt = new Date(Date.UTC(
          sg.getUTCFullYear(), sg.getUTCMonth(), sg.getUTCDate() + 1, 2, 0, 0));
      }
      const music = decodeMarker(marker(item.date_label, "music"));
      const snapshot = {
        caption: item.caption,
        media,
        music,
        publish_at: publishAt.toISOString(),
      };
      const hash = await sha256(JSON.stringify(snapshot));

      if (!existing) {
        const { error } = await admin.from("instagram_publish_queue").insert({
          card_id: item.id,
          status: token && igUserId ? "queued" : "blocked_not_connected",
          ...snapshot,
          snapshot_hash: hash,
          last_error: token && igUserId ? ""
            : "Meta not connected yet — waiting for Alison's one-time Meta authorization.",
        });
        if (!error) (summary.queued as string[]).push(item.id);
      } else if (["queued", "blocked_not_connected", "cancelled"].includes(existing.status)) {
        // Refresh snapshot while still unpublished; cancelled rows only
        // re-queue when the card is Alison + Phoebe eligible again.
        await admin.from("instagram_publish_queue").update({
          status: token && igUserId ? "queued" : "blocked_not_connected",
          ...snapshot,
          snapshot_hash: hash,
          last_error: token && igUserId ? ""
            : "Meta not connected yet — waiting for Alison's one-time Meta authorization.",
        }).eq("id", existing.id).eq("status", existing.status);
      }
      // blocked_duplicate / processing / published / failed /
      // unknown_do_not_retry rows are left exactly as they are.
    }

    if (!token || !igUserId) {
      return json({ ok: true, connected: false, ...summary,
        note: "Queue reconciled. Publishing waits for META_ACCESS_TOKEN + META_IG_USER_ID secrets." });
    }

    // ---- Verify account before any publish --------------------------------
    const meRes = await fetch(
      `${graph}/${igUserId}?fields=username&access_token=${encodeURIComponent(token)}`);
    const me = await meRes.json().catch(() => ({}));
    if (!meRes.ok || me.username !== EXPECTED_USERNAME) {
      return json({ ok: false, error: "account_mismatch",
        expected: EXPECTED_USERNAME, got: me.username || null,
        detail: me.error?.message || meRes.status }, 502);
    }

    // ---- Publish due rows ---------------------------------------------------
    const { data: due } = await admin.from("instagram_publish_queue")
      .select("*")
      .or(`and(status.eq.queued,publish_at.lte.${new Date().toISOString()}),` +
          `and(status.eq.processing,claimed_at.lt.${new Date(Date.now() - 3 * 60 * 1000).toISOString()})`)
      .order("publish_at", { ascending: true }).limit(3);

    for (const row of due || []) {
      const claimId = crypto.randomUUID();
      const { data: claimed } = await admin.from("instagram_publish_queue")
        .update({ status: "processing", claim_id: claimId,
          claimed_at: new Date().toISOString(),
          attempts: (row.attempts || 0) + 1 })
        .eq("id", row.id).eq("status", row.status)
        .select().maybeSingle();
      if (!claimed) continue; // another run claimed it

      const fail = async (status: string, error: string) => {
        await admin.from("instagram_publish_queue")
          .update({ status, last_error: error.slice(0, 500) })
          .eq("id", row.id).eq("claim_id", claimId);
        (summary.failed as string[]).push(row.card_id);
      };

      try {
        // Re-check the Alison + Phoebe gate + snapshot at publish time: an undo in
        // the last minute must stop this publish.
        const { data: item } = await admin.from("content_items")
          .select("*").eq("id", row.card_id).maybeSingle();
        if (!item || !approval(item).allApproved) {
          await fail("cancelled", "Alison + Phoebe approval / liftea override no longer complete at publish time.");
          continue;
        }
        const media = mediaList(item);
        const music = decodeMarker(marker(item.date_label, "music"));
        if (!media.length || !(item.caption || "").trim()) {
          await fail("cancelled", "Media/caption missing at publish time.");
          continue;
        }

        let containerId: string | null = row.container_id;
        if (!containerId) {
          // Music: exact track from the third-party audio catalogue.
          let audioConfig: Record<string, unknown> | null = null;
          let audioId: string | null = row.audio_id;
          if (music) {
            if (!(media.length === 1 && media[0].type === "video")) {
              await fail("failed",
                "Music can only attach to a single-video Reel; card is not one. Not published silent.");
              continue;
            }
            if (!audioId) {
              const query = music.replace(/\s*\d+:\d+\s*$/, "").trim();
              const audioRes = await fetch(
                `${graph}/ig_audio?audio_type=music&user_id=${igUserId}` +
                `&search_query=${encodeURIComponent(query)}` +
                `&access_token=${encodeURIComponent(token)}`);
              const audioBody = await audioRes.json().catch(() => ({}));
              const norm = (s: string) => s.toLowerCase()
                .replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
              const wanted = norm(query);
              const hit = (audioBody.data || []).find((a: any) => {
                const title = norm(a.title || "");
                const artist = norm(a.display_artist || a.artist || "");
                return wanted.includes(title) &&
                  (!artist || wanted.includes(artist));
              });
              if (!audioRes.ok || !hit?.audio_id) {
                await fail("failed",
                  `Exact track "${music}" not found in Instagram third-party audio catalogue. Not published silent.`);
                continue;
              }
              audioId = String(hit.audio_id);
              await admin.from("instagram_publish_queue")
                .update({ audio_id: audioId })
                .eq("id", row.id).eq("claim_id", claimId);
            }
            audioConfig = { audio_id: audioId, audio_volume: 100, video_volume: 0 };
          }

          const form = new URLSearchParams({ access_token: token });
          if (media.length === 1 && media[0].type === "video") {
            form.set("media_type", "REELS");
            form.set("video_url", media[0].url);
            form.set("share_to_feed", "true");
            if (audioConfig) {
              form.set("audio_configuration", JSON.stringify(audioConfig));
            }
          } else if (media.length === 1) {
            form.set("image_url", media[0].url);
          } else {
            const children: string[] = [];
            for (const m of media) {
              const childForm = new URLSearchParams({
                access_token: token, is_carousel_item: "true",
                ...(m.type === "video"
                  ? { media_type: "VIDEO", video_url: m.url }
                  : { image_url: m.url }),
              });
              const childRes = await fetch(`${graph}/${igUserId}/media`,
                { method: "POST", body: childForm });
              const child = await childRes.json().catch(() => ({}));
              if (!childRes.ok || !child.id) {
                throw new Error("carousel_child_failed: " +
                  (child.error?.message || childRes.status));
              }
              children.push(child.id);
            }
            form.set("media_type", "CAROUSEL");
            form.set("children", children.join(","));
          }
          form.set("caption", item.caption);

          let containerRes: Response;
          try {
            containerRes = await fetch(`${graph}/${igUserId}/media`,
              { method: "POST", body: form });
          } catch (e) {
            // Container may exist server-side; never create a second one
            // blindly.
            await fail("unknown_do_not_retry",
              "Container create outcome unknown: " + String(e));
            continue;
          }
          const container = await containerRes.json().catch(() => ({}));
          if (!containerRes.ok || !container.id) {
            await fail("failed", "Container create failed: " +
              (container.error?.message || containerRes.status));
            continue;
          }
          containerId = String(container.id);
          await admin.from("instagram_publish_queue")
            .update({ container_id: containerId })
            .eq("id", row.id).eq("claim_id", claimId);
        }

        // Poll processing; leave row processing for next run if slow.
        let statusCode = "";
        for (let i = 0; i < 18; i++) {
          const stRes = await fetch(
            `${graph}/${containerId}?fields=status_code` +
            `&access_token=${encodeURIComponent(token)}`);
          const st = await stRes.json().catch(() => ({}));
          statusCode = st.status_code || "";
          if (statusCode === "FINISHED" || statusCode === "PUBLISHED") break;
          if (statusCode === "ERROR" || statusCode === "EXPIRED") {
            await fail("failed", `Container ${statusCode}.`);
            break;
          }
          await sleep(5000);
        }
        if (statusCode !== "FINISHED" && statusCode !== "PUBLISHED") {
          if (statusCode !== "ERROR" && statusCode !== "EXPIRED") {
            // Still processing: release claim lease, resume next minute
            // with the same container.
            await admin.from("instagram_publish_queue")
              .update({ claimed_at: new Date(0).toISOString(),
                last_error: "Container still processing; resuming next run." })
              .eq("id", row.id).eq("claim_id", claimId);
          }
          continue;
        }

        let publishRes: Response;
        try {
          publishRes = await fetch(`${graph}/${igUserId}/media_publish`, {
            method: "POST",
            body: new URLSearchParams({
              access_token: token, creation_id: containerId }),
          });
        } catch (e) {
          await fail("unknown_do_not_retry",
            "Publish outcome unknown — check @spill.t.co before any retry: " +
            String(e));
          continue;
        }
        const published = await publishRes.json().catch(() => ({}));
        if (!publishRes.ok || !published.id) {
          await fail("failed", "Publish failed: " +
            (published.error?.message || publishRes.status));
          continue;
        }
        await admin.from("instagram_publish_queue").update({
          status: "published", ig_media_id: String(published.id),
          last_error: "",
        }).eq("id", row.id).eq("claim_id", claimId);
        await admin.from("content_items")
          .update({ status: "Posted" }).eq("id", row.card_id);
        (summary.published as string[]).push(row.card_id);
      } catch (e) {
        await fail("failed", String(e));
      }
    }

    return json({ ok: true, connected: true, account: me.username, ...summary });
  } catch (e) {
    return json({ error: String(e) }, 500);
  }
});

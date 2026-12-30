// SpillT Motherboard — auto-post a Telegram posting via the SpillT bot.
// Deploy in Supabase Edge Functions as "post-to-telegram".
// Secrets needed (Supabase dashboard > Edge Functions > Secrets):
//   TELEGRAM_BOT_TOKEN  (from BotFather — never put in the web page/repo)
//   TELEGRAM_CHAT_ID    (@spillt_thetea or the numeric chat id)
// SUPABASE_URL plus SUPABASE_PUBLISHABLE_KEYS / SUPABASE_SECRET_KEYS
// (JSON objects keyed by key name) are provided automatically by
// Supabase; legacy SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE_KEY are
// fallbacks only.
import { createClient } from "jsr:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
// Alison + Phoebe (full editors) + Kera (Telegram-only editor) may auto-post.
const TELEGRAM_EDITORS = ["liftea.co@gmail.com", "alisonhengzl@gmail.com", "l.puayboon@gmail.com", "lchiayee8@gmail.com"];
// Telegram approval gate (Alison, 31 Dec 2026): approvals are Alison +
// Phoebe only (2/2) on every platform including Telegram; Kera is not
// needed and her votes do not count. liftea.co@gmail.com overrides all
// approvals ([liftea-override] approve vote or Override marker).
// Latest vote per person wins.
const TEAM_APPROVERS: Record<string, string[]> = {
  Alison: ["alison", "alison heng", "liftea", "liftea co"],
  Phoebe: ["phoebe", "phoebe loh", "phoebe loh puay boon", "puay boon", "l puayboon"],
};
// Send timing lives ON THE CARD (Alison, 23 Dec 2026): the card's
// date_label ends with [tg-send:now] or [tg-send:<ISO +08:00>]. The bot
// reads it from the card and must not send a scheduled posting early.
// Fallbacks for older postings: [send:...] marker in the posting title,
// then a future posting_date (scheduled 09:00 SGT that day).
function sendInfoFrom(marker: string | null, postingDate: string | null) {
  if (marker === "now") return { mode: "now", at: null as Date | null };
  if (marker) {
    const at = new Date(marker);
    if (!isNaN(at.getTime())) return { mode: "scheduled", at };
  }
  if (postingDate) {
    const due = new Date(postingDate + "T09:00:00+08:00");
    if (!isNaN(due.getTime()) && due.getTime() > Date.now()) {
      return { mode: "scheduled", at: due };
    }
  }
  return { mode: "now", at: null as Date | null };
}
// New Supabase API keys arrive as JSON objects, e.g.
// SUPABASE_SECRET_KEYS='{"default":"sb_secret_..."}'. Passing the raw
// JSON string to createClient sends the whole object as the key.
function keyFromEnv(jsonName: string, legacyName: string): string {
  const raw = Deno.env.get(jsonName);
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      const value = parsed?.default || Object.values(parsed || {})[0];
      if (typeof value === "string" && value) return value;
    } catch { /* fall through to legacy */ }
  }
  return Deno.env.get(legacyName) || "";
}
// Public channel username. 29 Dec 2026 Alison's tap failed with
// "Bad Request: chat not found" even though Lena bot was added as
// admin 28 Dec: the TELEGRAM_CHAT_ID secret restored that day may
// hold a stale/wrong id (or a group id, not this channel). A public
// @username resolves without a numeric id, so on chat-not-found we
// retry once against the channel username before giving up.
const PUBLIC_CHANNEL = "@spillt_thetea";
async function telegramCall(
  token: string,
  method: string,
  payload: Record<string, unknown>,
): Promise<any> {
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return await res.json();
}
function isChatNotFound(body: any): boolean {
  return !body?.ok &&
    /chat not found/i.test(String(body?.description || ""));
}
// Send/delete to the configured chat first; if Telegram says the
// chat does not exist and it was not already the public channel,
// retry once with @spillt_thetea. Never retries other errors, so a
// real send is never duplicated.
async function telegramCallWithChannelFallback(
  token: string,
  method: string,
  chatId: string,
  payload: Record<string, unknown>,
): Promise<any> {
  const first = await telegramCall(token, method, { ...payload, chat_id: chatId });
  if (!isChatNotFound(first) || chatId === PUBLIC_CHANNEL) return first;
  const retry = await telegramCall(
    token, method, { ...payload, chat_id: PUBLIC_CHANNEL });
  if (retry.ok) return retry;
  return {
    ...retry,
    description:
      `${retry.description || "telegram error"} ` +
      `(configured chat id also failed: ${first.description || "chat not found"}; ` +
      `check the bot is an admin of the ${PUBLIC_CHANNEL} channel itself, ` +
      `not only a group, with Post messages permission)`,
  };
}
function canonicalApprover(authorName: string): string | null {
  const norm = String(authorName || "").toLowerCase()
    .replace(/[^a-z ]+/g, " ").replace(/\s+/g, " ").trim();
  for (const [name, aliases] of Object.entries(TEAM_APPROVERS)) {
    if (aliases.includes(norm)) return name;
  }
  return null;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { ...cors, "Content-Type": "application/json" },
    });
  try {
    const token = Deno.env.get("TELEGRAM_BOT_TOKEN");
    const chatId = (Deno.env.get("TELEGRAM_CHAT_ID") || "").trim() ||
      PUBLIC_CHANNEL;
    if (!token) return json({ error: "bot_not_configured" }, 503);

    // Pass the caller's JWT explicitly: with the new publishable key on
    // the page, relying on the Authorization header alone can leave
    // getUser() with no user, so signed-in editors got editors_only.
    const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    const publishableKey = keyFromEnv(
      "SUPABASE_PUBLISHABLE_KEYS", "SUPABASE_ANON_KEY");
    const authClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      publishableKey,
    );
    const { data: userData } = jwt
      ? await authClient.auth.getUser(jwt)
      : { data: { user: null } };
    const email = (userData?.user?.email || "").toLowerCase();
    if (!TELEGRAM_EDITORS.includes(email)) return json({ error: "editors_only" }, 403);

    // Accept every name the page has ever sent for the posting id:
    // 28 Dec 2026 the deployed function expected "post_id" while the
    // page sent "posting_id", so Alison's tap failed with
    // "post_id required" even though the posting exists.
    const body = await req.json();
    const posting_id = body.posting_id || body.post_id || body.id;
    const action = body.action;
    if (!posting_id) return json({ error: "posting_id_required" }, 400);

    // Primary client carries the signed-in editor's JWT. Root cause of
    // 28-29 Dec "permission denied for table telegram_postings": the
    // setup SQL grants anon/authenticated (editors get update/delete
    // via is_spillt_telegram_editor()) but never grants service_role.
    // A secret/service-role key bypasses RLS, NOT table GRANTs, so the
    // admin client is denied before policies are reached. The editor
    // who tapped is already verified above and has every grant this
    // function needs (read postings/votes/comments/cards, update
    // posting status/title), so use their token first and keep the
    // admin client only as a fallback.
    const editorClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      publishableKey,
      { global: { headers: { Authorization: `Bearer ${jwt}` } } },
    );
    const admin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      keyFromEnv("SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY"),
    );
    let db = editorClient;
    let { data: posting, error } = await db
      .from("telegram_postings").select("*").eq("id", posting_id).maybeSingle();
    if (error || !posting) {
      const retry = await admin
        .from("telegram_postings").select("*").eq("id", posting_id).maybeSingle();
      if (retry.data) {
        posting = retry.data;
        error = null;
        db = admin;
      } else if (retry.error && !error) {
        error = retry.error;
      }
    }
    if (error) {
      return json({
        error: "posting_lookup_failed",
        detail: `${error.code || ""} ${error.message || error}`.trim(),
      }, 502);
    }
    if (!posting) return json({ error: "posting_not_found" }, 404);
    const held = /\[tg-hold\]/.test(String(posting.title || ""));
    if (action === "delete") {
      const m = /\[tg-msg:(\d+)\]/.exec(String(posting.title || ""));
      if (!m) return json({ error: "no_message_id_saved" }, 409);
      const delBody = await telegramCallWithChannelFallback(
        token, "deleteMessage", chatId, { message_id: Number(m[1]) });
      if (!delBody.ok) return json({ error: "telegram_delete_failed", detail: delBody.description }, 502);
      const newTitle = String(posting.title || "").replace(/\s*\[tg-msg:\d+\]/g, "")
        .replace(/\s*\[tg-hold\]/g, "") + " [tg-hold]";
      const { error: updErr } = await db.from("telegram_postings")
        .update({ status: "draft", title: (newTitle.length > 160 ? newTitle.slice(0, 150) + " [tg-hold]" : newTitle) }).eq("id", posting_id);
      if (updErr) return json({ ok: true, deleted: true, warning: "deleted_but_status_update_failed", detail: updErr.message });
      return json({ ok: true, deleted: true });
    }
    if (held) return json({ error: "held_do_not_send" }, 409);
    if (posting.status === "posted") return json({ error: "already_posted" }, 409);
    // Draft copies never send (25 Dec 2026 duplicate silent copy sat
    // beside the ready/pinned loop, both claiming the 09:00 schedule).
    if (posting.status !== "ready") return json({ error: "draft_not_ready" }, 409);

    // Card-synced postings: enforce Alison + Phoebe approval (2/2), or liftea override and the
    // card's scheduled/post-straight-away timing server-side too, so the
    // bot cannot send early or before both approve.
    const cardMatch = /\[card:([^\]]+)\]\s*$/.exec(String(posting.title || ""));
    let cardSendMarker: string | null = null;
    if (cardMatch) {
      const { data: card } = await db
        .from("content_items").select("date_label").eq("id", cardMatch[1]).maybeSingle();
      const m = /\[tg-send:([^\]]+)\]/.exec(String(card?.date_label || ""));
      cardSendMarker = m ? m[1] : null;
      const { data: votes } = await db
        .from("approval_votes").select("*")
        .eq("item", cardMatch[1])
        .order("created_at", { ascending: false });
      const latest: Record<string, string> = {};
      for (const vote of votes || []) {
        const who = canonicalApprover(vote.author_name);
        if (who && !(who in latest)) latest[who] = vote.vote;
      }
      const approved = Object.keys(TEAM_APPROVERS)
        .filter((name) => latest[name] === "approve");
      // liftea.co@gmail.com override (31 Dec 2026): an Alison approve
      // vote stamped [liftea-override] unlocks alone, unless a later
      // needs-changes/undo vote clears it.
      const lifteaVote = (votes || []).find((v: any) =>
        v.vote === "approve" && canonicalApprover(v.author_name) === "Alison" &&
        String(v.note || "").includes("[liftea-override]"));
      let lifteaOverride = false;
      if (lifteaVote) {
        const at = new Date(lifteaVote.created_at).getTime();
        lifteaOverride = !(votes || []).some((v: any) =>
          v.vote === "needs_changes" && new Date(v.created_at).getTime() > at);
      }
      // Alison admin override (24 Dec 2026): latest [approval-override:on]
      // marker by Alison in team_comments unlocks the 2/2 gate; a later
      // needs-changes/undo vote clears it. Votes themselves are untouched.
      let overrideActive = false;
      if (approved.length < Object.keys(TEAM_APPROVERS).length) {
        const { data: markers } = await db
          .from("team_comments").select("*")
          .eq("topic", cardMatch[1])
          .order("created_at", { ascending: false }).limit(50);
        for (const c of markers || []) {
          const m = /^\[approval-override:(on|off)\]/.exec(String(c.body || "").trim());
          if (!m) continue;
          const norm = String(c.author_name || "").toLowerCase()
            .replace(/[^a-z ]+/g, " ").replace(/\s+/g, " ").trim();
          if (!["alison", "alison heng", "liftea", "liftea co"].includes(norm)) continue;
          if (m[1] === "on") {
            const at = new Date(c.created_at).getTime();
            overrideActive = !(votes || []).some((v: any) =>
              v.vote === "needs_changes" &&
              new Date(v.created_at).getTime() > at);
          }
          break;
        }
      }
      if (!overrideActive && !lifteaOverride &&
          approved.length < Object.keys(TEAM_APPROVERS).length) {
        return json({
          error: "approval_required",
          approved,
          waiting: Object.keys(TEAM_APPROVERS).filter((n) => !approved.includes(n)),
        }, 403);
      }
    }
    const postingSend = /\[send:([^\]]+)\]/.exec(String(posting.title || ""));
    const sendInfo = sendInfoFrom(
      cardSendMarker ?? (postingSend ? postingSend[1] : null),
      posting.posting_date || null,
    );
    if (sendInfo.mode === "scheduled" && sendInfo.at &&
        sendInfo.at.getTime() > Date.now()) {
      return json({
        error: "scheduled_not_due",
        scheduled_for: sendInfo.at.toISOString(),
      }, 403);
    }

    const text = posting.announcement_text ||
      String(posting.title || "").replace(/\s*\[(?:card|send):[^\]]+\]\s*/g, " ").trim();
    // telegram_postings stores attachment_path in the public team-uploads
    // bucket (there is no attachment_url column) — build the public URL.
    const url = posting.attachment_url || (posting.attachment_path
      ? `${Deno.env.get("SUPABASE_URL")}/storage/v1/object/public/team-uploads/${posting.attachment_path}`
      : "");
    const type = posting.attachment_type || "";
    let method = "sendMessage";
    let payload: Record<string, unknown> = { text };
    if (url && type.startsWith("image/")) {
      method = "sendPhoto";
      payload = { photo: url, caption: text.slice(0, 1024) };
    } else if (url && type.startsWith("video/")) {
      method = "sendVideo";
      payload = { video: url, caption: text.slice(0, 1024) };
    } else if (url) {
      method = "sendDocument";
      payload = { document: url, caption: text.slice(0, 1024) };
    }
    const tgBody = await telegramCallWithChannelFallback(
      token, method, chatId, payload);
    if (!tgBody.ok) return json({ error: "telegram_failed", detail: tgBody.description, telegram_error_code: tgBody.error_code }, 502);

    const msgId = tgBody.result?.message_id;
    const newTitle = msgId
      ? String(posting.title || "").replace(/\s*\[tg-msg:\d+\]/g, "") + ` [tg-msg:${msgId}]`
      : posting.title;
    const { error: updErr } = await db.from("telegram_postings")
      .update({ status: "posted", title: (String(newTitle).length > 160 ? String(newTitle).slice(0, 160 - (` [tg-msg:${msgId}]`).length) + ` [tg-msg:${msgId}]` : String(newTitle)) }).eq("id", posting_id);
    // Message already sent: never report plain failure (invites a
    // duplicate retry). Surface the warning with the message id.
    if (updErr) return json({ ok: true, message_id: msgId, warning: "sent_but_status_update_failed_do_not_retry", detail: updErr.message });
    return json({ ok: true, message_id: tgBody.result?.message_id });
  } catch (e) {
    return json({ error: String(e) }, 500);
  }
});

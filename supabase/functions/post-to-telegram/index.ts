// SpillT Motherboard — auto-post a Telegram posting via the SpillT bot.
// Deploy in Supabase Edge Functions as "post-to-telegram".
// Secrets needed (Supabase dashboard > Edge Functions > Secrets):
//   TELEGRAM_BOT_TOKEN  (from BotFather — never put in the web page/repo)
//   TELEGRAM_CHAT_ID    (@spillt_thetea or the numeric chat id)
// SUPABASE_URL / SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE_KEY are
// provided automatically by Supabase.
import { createClient } from "jsr:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const EDITORS = ["liftea.co@gmail.com", "alisonhengzl@gmail.com"];

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { ...cors, "Content-Type": "application/json" },
    });
  try {
    const token = Deno.env.get("TELEGRAM_BOT_TOKEN");
    const chatId = Deno.env.get("TELEGRAM_CHAT_ID") || "@spillt_thetea";
    if (!token) return json({ error: "bot_not_configured" }, 503);

    const authClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: req.headers.get("Authorization") || "" } } },
    );
    const { data: userData } = await authClient.auth.getUser();
    const email = (userData?.user?.email || "").toLowerCase();
    if (!EDITORS.includes(email)) return json({ error: "editors_only" }, 403);

    const { posting_id } = await req.json();
    if (!posting_id) return json({ error: "posting_id_required" }, 400);

    const admin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );
    const { data: posting, error } = await admin
      .from("telegram_postings").select("*").eq("id", posting_id).single();
    if (error || !posting) return json({ error: "posting_not_found" }, 404);
    if (posting.status === "posted") return json({ error: "already_posted" }, 409);

    const text = posting.announcement_text || posting.title;
    const url = posting.attachment_url || "";
    const type = posting.attachment_type || "";
    let method = "sendMessage";
    let payload: Record<string, unknown> = { chat_id: chatId, text };
    if (url && type.startsWith("image/")) {
      method = "sendPhoto";
      payload = { chat_id: chatId, photo: url, caption: text.slice(0, 1024) };
    } else if (url && type.startsWith("video/")) {
      method = "sendVideo";
      payload = { chat_id: chatId, video: url, caption: text.slice(0, 1024) };
    } else if (url) {
      method = "sendDocument";
      payload = { chat_id: chatId, document: url, caption: text.slice(0, 1024) };
    }
    const tg = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const tgBody = await tg.json();
    if (!tgBody.ok) return json({ error: "telegram_failed", detail: tgBody.description }, 502);

    await admin.from("telegram_postings")
      .update({ status: "posted" }).eq("id", posting_id);
    return json({ ok: true, message_id: tgBody.result?.message_id });
  } catch (e) {
    return json({ error: String(e) }, 500);
  }
});

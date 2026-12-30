# Direct Instagram auto-publish — setup

Alison approved 23 Dec 2026: Motherboard itself queues Alison + Phoebe-approved (2/2, or liftea.co@gmail.com override)
Instagram cards and publishes them at the card
time to **@spill.t.co**, with named music attached to the post via
Meta's Instagram Audio API (not baked into the video). Undo /
needs-changes before publish cancels the queue. Telegram and TikTok are
unchanged. Free only: Supabase free + Meta's free API.

## How it works

1. `instagram_publish_queue` (one row per card, ever) holds the queue.
2. `publish-to-instagram` Edge Function reconciles cards + votes every
   minute (pg_cron + pg_net), queues eligible cards, cancels rows whose
   Alison + Phoebe approval (or liftea override)/media/caption is no longer complete, and publishes due
   rows: create container → poll `FINISHED` → `media_publish`.
   Instagram's API has no future-schedule field, so this backend queue
   is the scheduler.
3. Music: the function searches `GET /ig_audio` for the exact track
   named on the card and attaches it with `audio_configuration`
   (track 100, video sound 0). If the exact track is not in the
   third-party catalogue, the row fails visibly — it never publishes
   silent as a substitute, and never bakes music into the video.
4. Duplicate guards: unique row per card; published / processing /
   unknown-outcome rows are never auto-retried; the account username is
   verified as `spill.t.co` before every publish run.
5. **Merry Christmas guard:** that card's row is seeded
   `blocked_duplicate` because a silent copy was already scheduled
   inside Instagram for 25 Dec 2026 10:00 SGT. Only after that silent
   copy's deletion is verified may an editor set the row back to
   `queued` in the Supabase dashboard to publish the music version
   instead. Never delete the row.

## One-time setup (Alison)

Meta requires a Facebook Page linked to the Instagram professional
account for the Facebook Login route (the only route with the Audio
API), plus a Meta app owned by Alison. Standard Access is enough
because the app only publishes to Alison's own account — no App Review
or Business Verification for own-account use.

1. **Link Page ↔ Instagram:** Meta Business Suite / Accounts Center —
   confirm @spill.t.co (professional account) is linked to the SpillT
   Facebook Page, and Alison has full control of both.
2. **Create Meta app:** developers.facebook.com → My Apps → Create App
   (type: Business), owned by Alison's Facebook account. Add the
   Instagram product (Instagram API with Facebook Login).
3. **Get a long-lived token:** Graph API Explorer with that app,
   permissions `instagram_basic`, `instagram_content_publish`,
   `pages_show_list`, `pages_read_engagement`,
   `pages_read_user_content`; generate a user token, exchange it for a
   long-lived token, then get the Page access token for the SpillT
   Page. Also note the Instagram account ID
   (`GET /{page-id}?fields=instagram_business_account`).
   Long-lived tokens last ~60 days and must be refreshed before expiry;
   the queue shows `blocked_not_connected`/failed visibly if the token
   dies, it does not silently post elsewhere.
4. **Supabase secrets** (dashboard → Edge Functions → Secrets — never
   chat/repo): `META_ACCESS_TOKEN`, `META_IG_USER_ID`,
   `INSTAGRAM_CRON_SECRET` (any long random string).
5. **Database:** run `supabase/instagram-auto-publish-setup.sql` in the
   SQL Editor. Before the cron block arms, create the Vault secrets it
   names (`project_url`, `instagram_cron_secret` — same random value as
   the Edge secret), then re-run the file.
6. **Deploy function:** Supabase dashboard → Edge Functions → deploy
   `publish-to-instagram` from
   `supabase/functions/publish-to-instagram/index.ts`
   (or `supabase functions deploy publish-to-instagram`).

Until steps 1–6 are done, eligible cards queue as
`blocked_not_connected` and the card says so — nothing publishes.

## Verify (no test post without Alison's explicit approval)

- Function response to a manual editor reconcile shows
  `connected: true, account: "spill.t.co"`.
- Card shows “Instagram auto-publish queued …” with time and music.
- First real publish is a genuinely approved card at its card time;
  check @spill.t.co and the queue row (`published`, `ig_media_id`).

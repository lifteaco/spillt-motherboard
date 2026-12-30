-- SpillT Motherboard — direct Instagram auto-publish queue.
-- Run once in Supabase SQL Editor (project spillt-motherboard,
-- ref bcqhdrqtvwpdbzfeysqv). Idempotent.
--
-- How it works: the publish-to-instagram Edge Function reconciles this
-- queue every minute (pg_cron below): a card ticked Instagram with
-- Alison + Phoebe latest votes "approve" (2/2) or liftea.co@gmail.com override, final media
-- and a caption is queued for its [post-at:] time (or next day 10:00 SGT
-- from final approval). Undo / needs-changes cancels the queue row
-- before publish. At the due time the function publishes to
-- @spill.t.co through Meta's Instagram API (Facebook Login route) and
-- attaches named music via the Instagram Audio API — music is attached
-- to the post, never baked into the video.
--
-- Secrets (Supabase dashboard > Edge Functions > Secrets, NEVER repo/chat):
--   META_ACCESS_TOKEN      long-lived Facebook user/Page token for the
--                          Page linked to @spill.t.co, with
--                          instagram_basic + instagram_content_publish
--                          (+ pages_show_list, pages_read_engagement,
--                          pages_read_user_content)
--   META_IG_USER_ID        Instagram professional account id for
--                          @spill.t.co (function verifies username)
--   INSTAGRAM_CRON_SECRET  random string; same value in Vault below
-- Optional: META_GRAPH_VERSION (default v26.0)
--
-- Duplicate guard: one queue row per card, ever (unique card_id).
-- Published / processing / unknown rows are never auto-retried.
-- The Merry Christmas card is seeded blocked_duplicate because a silent
-- copy was already scheduled inside Instagram for 25 Dec 2026 10:00 SGT.
-- Only after that silent copy's deletion is verified may an editor set
-- that row back to 'queued' in the dashboard to publish the music
-- version instead. Do not delete the row.

create extension if not exists pgcrypto;

create table if not exists public.instagram_publish_queue (
  id uuid primary key default gen_random_uuid(),
  card_id text not null unique,
  status text not null default 'queued' check (status in (
    'queued', 'processing', 'published', 'cancelled',
    'blocked_duplicate', 'blocked_not_connected', 'failed',
    'unknown_do_not_retry'
  )),
  publish_at timestamptz not null,
  caption text not null default '',
  media jsonb not null default '[]'::jsonb,
  music text not null default '',
  audio_id text,
  container_id text,
  ig_media_id text,
  snapshot_hash text not null default '',
  attempts int not null default 0,
  claim_id text,
  claimed_at timestamptz,
  last_error text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists instagram_queue_due_idx
  on public.instagram_publish_queue (status, publish_at);

drop trigger if exists instagram_queue_set_updated_at
  on public.instagram_publish_queue;
create trigger instagram_queue_set_updated_at
  before update on public.instagram_publish_queue
  for each row execute function public.spillt_set_updated_at();

alter table public.instagram_publish_queue enable row level security;
revoke all on public.instagram_publish_queue from anon, authenticated;
-- Team can read queue status for the card display. Writes happen only
-- through the Edge Function (service role) or the Supabase dashboard.
grant select on public.instagram_publish_queue to anon, authenticated;
drop policy if exists "anyone can read instagram queue"
  on public.instagram_publish_queue;
create policy "anyone can read instagram queue"
  on public.instagram_publish_queue for select
  to anon, authenticated using (true);

-- Merry Christmas duplicate guard (see header). Caption/media snapshot
-- is refreshed by the reconciler, but status stays blocked_duplicate
-- until an editor deliberately re-queues it after verifying the silent
-- Instagram-scheduled copy was deleted.
insert into public.instagram_publish_queue
  (card_id, status, publish_at, last_error)
values
  ('item-mxywrw6i64cu', 'blocked_duplicate',
   '2026-12-25T10:00:00+08:00',
   'Silent copy already scheduled in Instagram for 25 Dec 2026 10:00 SGT. Verify its deletion before re-queueing the music version.')
on conflict (card_id) do nothing;

-- ---------------------------------------------------------------------------
-- Every-minute reconciler/publisher via pg_cron + pg_net.
-- One-time Vault setup (run in SQL Editor with real values, do not commit):
--   select vault.create_secret('https://bcqhdrqtvwpdbzfeysqv.supabase.co', 'project_url');
--   select vault.create_secret('<same random value as INSTAGRAM_CRON_SECRET>', 'instagram_cron_secret');
-- Then re-run this file (or just the cron.schedule block) to arm it.
-- ---------------------------------------------------------------------------
create extension if not exists pg_net;
create extension if not exists pg_cron;

do $$
begin
  if exists (select 1 from vault.decrypted_secrets where name = 'project_url')
     and exists (select 1 from vault.decrypted_secrets
                 where name = 'instagram_cron_secret') then
    perform cron.schedule(
      'spillt-instagram-auto-publish',
      '* * * * *',
      $cron$
      select net.http_post(
        url := (select decrypted_secret from vault.decrypted_secrets
                where name = 'project_url')
               || '/functions/v1/publish-to-instagram',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'x-cron-secret', (select decrypted_secret
                            from vault.decrypted_secrets
                            where name = 'instagram_cron_secret')
        ),
        body := '{"mode":"reconcile"}'::jsonb,
        timeout_milliseconds := 120000
      );
      $cron$
    );
  else
    raise notice 'Vault secrets project_url / instagram_cron_secret missing — cron not armed yet.';
  end if;
end $$;

-- SpillT Motherboard — Supabase setup
-- Run this once in the Supabase dashboard SQL editor for project
-- spillt-motherboard (Singapore, ap-southeast-1).
-- It is idempotent: running it again should not duplicate tables or policies.
--
-- Security model (read before running):
-- * The team page is a public link. Anyone with the link can read, comment,
--   vote, add Telegram postings, change a posting's status/pinned flag, and
--   upload an attachment. There is no login and no delete access.
-- * Only the browser-safe publishable key belongs in the web page.
--   Never put a secret key in the page or the GitHub repo.
-- * Row Level Security (RLS) is on for every table below, and the anon role
--   only gets the exact select/insert (and narrow update) rights listed.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table if not exists public.team_comments (
  id uuid primary key default gen_random_uuid(),
  author_name text not null
    check (char_length(btrim(author_name)) between 1 and 60),
  topic text not null
    check (char_length(btrim(topic)) between 1 and 120),
  body text not null
    check (char_length(btrim(body)) between 1 and 2000),
  created_at timestamptz not null default now()
);

create table if not exists public.approval_votes (
  id uuid primary key default gen_random_uuid(),
  author_name text not null
    check (char_length(btrim(author_name)) between 1 and 60),
  item text not null
    check (char_length(btrim(item)) between 1 and 160),
  vote text not null
    check (vote in ('approve', 'needs_changes')),
  note text not null default ''
    check (char_length(note) <= 1000),
  created_at timestamptz not null default now()
);

create table if not exists public.telegram_postings (
  id uuid primary key default gen_random_uuid(),
  author_name text not null
    check (char_length(btrim(author_name)) between 1 and 60),
  title text not null
    check (char_length(btrim(title)) between 1 and 160),
  announcement_text text not null
    check (char_length(btrim(announcement_text)) between 1 and 4000),
  posting_date date,
  status text not null default 'draft'
    check (status in ('draft', 'ready', 'posted')),
  pinned boolean not null default false,
  attachment_path text
    check (
      attachment_path is null
      or (
        char_length(attachment_path) between 1 and 500
        and attachment_path ~ '^[A-Za-z0-9/_.-]+$'
        and attachment_path not like '%..%'
      )
    ),
  attachment_name text
    check (attachment_name is null or char_length(attachment_name) <= 255),
  attachment_type text
    check (attachment_type is null or char_length(attachment_type) <= 120),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists team_comments_created_at_idx
  on public.team_comments (created_at desc);

create index if not exists approval_votes_created_at_idx
  on public.approval_votes (created_at desc);

create index if not exists approval_votes_item_idx
  on public.approval_votes (item);

create index if not exists telegram_postings_created_at_idx
  on public.telegram_postings (created_at desc);

create index if not exists telegram_postings_status_date_idx
  on public.telegram_postings (status, posting_date);

-- Keep updated_at fresh when a posting's status/pinned flag changes.
create or replace function public.set_telegram_postings_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists telegram_postings_set_updated_at
  on public.telegram_postings;

create trigger telegram_postings_set_updated_at
  before update on public.telegram_postings
  for each row
  execute function public.set_telegram_postings_updated_at();

-- ---------------------------------------------------------------------------
-- Row Level Security + grants
-- ---------------------------------------------------------------------------

alter table public.team_comments enable row level security;
alter table public.approval_votes enable row level security;
alter table public.telegram_postings enable row level security;

-- Start from no public rights, then grant only what the team page needs.
-- (The dashboard/SQL editor owner keeps full access for admin cleanup.)
revoke all on public.team_comments from anon, authenticated;
revoke all on public.approval_votes from anon, authenticated;
revoke all on public.telegram_postings from anon, authenticated;

grant select, insert on public.team_comments to anon;
grant select, insert on public.approval_votes to anon;
grant select, insert on public.telegram_postings to anon;

-- Anon may update ONLY status and pinned on Telegram postings
-- (column-level grant). Title/text/date/attachment cannot be changed,
-- and there is deliberately no delete grant or delete policy anywhere.
grant update (status, pinned) on public.telegram_postings to anon;

drop policy if exists "anon can read team comments" on public.team_comments;
create policy "anon can read team comments"
  on public.team_comments
  for select
  to anon
  using (true);

drop policy if exists "anon can add team comments" on public.team_comments;
create policy "anon can add team comments"
  on public.team_comments
  for insert
  to anon
  with check (true);

drop policy if exists "anon can read approval votes" on public.approval_votes;
create policy "anon can read approval votes"
  on public.approval_votes
  for select
  to anon
  using (true);

drop policy if exists "anon can add approval votes" on public.approval_votes;
create policy "anon can add approval votes"
  on public.approval_votes
  for insert
  to anon
  with check (true);

drop policy if exists "anon can read telegram postings" on public.telegram_postings;
create policy "anon can read telegram postings"
  on public.telegram_postings
  for select
  to anon
  using (true);

drop policy if exists "anon can add telegram postings" on public.telegram_postings;
create policy "anon can add telegram postings"
  on public.telegram_postings
  for insert
  to anon
  with check (true);

drop policy if exists "anon can update telegram status and pinned"
  on public.telegram_postings;
create policy "anon can update telegram status and pinned"
  on public.telegram_postings
  for update
  to anon
  using (true)
  with check (status in ('draft', 'ready', 'posted'));

-- ---------------------------------------------------------------------------
-- Storage bucket for Telegram posting attachments
-- Public bucket, 50 MB per file, images / video / PDF only.
-- Anon can read and upload; no update or delete policy is created.
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'team-uploads',
  'team-uploads',
  true,
  52428800,
  array[
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/gif',
    'video/mp4',
    'video/quicktime',
    'video/webm',
    'application/pdf'
  ]
)
on conflict (id) do update
set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "anon can read team uploads" on storage.objects;
create policy "anon can read team uploads"
  on storage.objects
  for select
  to anon
  using (bucket_id = 'team-uploads');

drop policy if exists "anon can upload team uploads" on storage.objects;
create policy "anon can upload team uploads"
  on storage.objects
  for insert
  to anon
  with check (bucket_id = 'team-uploads');

-- Done. Next steps (outside this file):
-- 1. In the dashboard, copy the publishable key (browser-safe) into the
--    team page config. Never copy a secret key into the page or repo.
-- 2. Open the team page and test one comment, one vote, and one
--    Telegram posting with a small attachment.

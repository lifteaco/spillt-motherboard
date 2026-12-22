-- SpillT Motherboard — in-site editing setup
-- Run once in Supabase SQL Editor for project spillt-motherboard.
-- Idempotent: re-running does not overwrite editor changes (seeds use
-- ON CONFLICT DO NOTHING).
--
-- Before editors can sign in, main agent/Alison must configure Supabase
-- Auth: Site URL + redirect URL https://lifteaco.github.io/spillt-motherboard/
-- (email magic-link sign-in). Only the browser-safe publishable key belongs
-- in the web page. Never put a secret/service_role key in the page or repo.
--
-- Full editors: Alison's two emails + Phoebe (l.puayboon@gmail.com, added
-- 23 Dec 2026). Kera (lchiayee8@gmail.com, added 21 Dec 2026)
-- is a Telegram-only editor via is_spillt_telegram_editor() below.
-- After that, editors can change everything in the site themselves.

create extension if not exists pgcrypto;

create or replace function public.is_spillt_editor()
returns boolean
language sql
stable
as $$
  select lower(coalesce(auth.jwt() ->> 'email', '')) in (
    'liftea.co@gmail.com',
    'alisonhengzl@gmail.com',
    'l.puayboon@gmail.com'
  );
$$;
grant execute on function public.is_spillt_editor() to anon, authenticated;

-- Telegram-only editors: full editors + Kera. Kera can edit/delete/auto-post
-- Telegram postings, but cannot edit cards/site content or moderate.
create or replace function public.is_spillt_telegram_editor()
returns boolean
language sql
stable
as $$
  select lower(coalesce(auth.jwt() ->> 'email', '')) in (
    'liftea.co@gmail.com',
    'alisonhengzl@gmail.com',
    'l.puayboon@gmail.com',
    'lchiayee8@gmail.com'
  );
$$;
grant execute on function public.is_spillt_telegram_editor() to anon, authenticated;

create or replace function public.spillt_set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Editable post/reel/template cards
-- ---------------------------------------------------------------------------
create table if not exists public.content_items (
  id text primary key check (char_length(id) between 1 and 80),
  section text not null check (section in ('review', 'create')),
  title text not null check (char_length(btrim(title)) between 1 and 160),
  format text not null default '',
  platform text not null default '',
  status text not null default '',
  date_label text not null default '',
  hook text not null default '',
  caption text not null default '',
  notes text not null default '',
  target_metric text not null default '',
  media_url text not null default '',
  media_type text not null default '' check (media_type in ('', 'video', 'image')),
  sort_order int not null default 99,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists content_items_section_sort_idx
  on public.content_items (section, sort_order);
drop trigger if exists content_items_set_updated_at on public.content_items;
create trigger content_items_set_updated_at
  before update on public.content_items
  for each row execute function public.spillt_set_updated_at();

alter table public.content_items enable row level security;
revoke all on public.content_items from anon, authenticated;
grant select on public.content_items to anon, authenticated;
grant insert, update, delete on public.content_items to authenticated;

drop policy if exists "anyone can read content items" on public.content_items;
create policy "anyone can read content items"
  on public.content_items for select to anon, authenticated using (true);
drop policy if exists "editors can add content items" on public.content_items;
create policy "editors can add content items"
  on public.content_items for insert to authenticated
  with check (public.is_spillt_editor());
drop policy if exists "editors can update content items" on public.content_items;
create policy "editors can update content items"
  on public.content_items for update to authenticated
  using (public.is_spillt_editor()) with check (public.is_spillt_editor());
drop policy if exists "editors can delete content items" on public.content_items;
create policy "editors can delete content items"
  on public.content_items for delete to authenticated
  using (public.is_spillt_editor());

insert into public.content_items
  (id, section, title, format, platform, status, date_label, hook, caption, notes, target_metric, media_url, media_type, sort_order)
values
  ('review-1','review','Baking process reel','Reel','Instagram + TikTok','Edited · ready to post 21 Dec','Ready to post — edited 21 Dec','Tea''s in the dough. The rest is between us.','Tea''s in the dough. The rest is between us. Don''t eat this alone.','Silent cut — add trending audio in Instagram/TikTok when posting.','Likes','https://bcqhdrqtvwpdbzfeysqv.supabase.co/storage/v1/object/public/team-uploads/review/baking-process-reel.mp4','video',1),
  ('review-2','review','Flavour intro — 01 Earl Grey','Reel','Instagram + TikTok','Idea','Flavour series 1 of 5','Good gossip deserves better cookies.','','Bergamot · Dark Chocolate. Menu name: Earl Grey Sea Salt.','Comments','','',2),
  ('review-3','review','Flavour intro — 02 Matcha','Reel','Instagram + TikTok','Idea','Flavour series 2 of 5','POV: the pantry break just got better','','Uji Matcha · Brown Butter. Menu name: Matcha White Chocolate.','Likes','','',3),
  ('review-4','review','Flavour intro — 03 Peach Oolong','Reel','Instagram + TikTok','Idea','Flavour series 3 of 5','Don''t eat this alone.','','Toasted Oolong · White Peach. Menu name: Peach Oolong Mochi.','Shares/saves','','',4),
  ('review-5','review','Flavour intro — 04 Gingersnap','Reel','Instagram + TikTok','Idea','Flavour series 4 of 5','SpillT lets you in.','','Spiced Ginger · Molasses.','Follows','','',5),
  ('review-6','review','Flavour intro — 05 Dark Choc','Reel','Instagram + TikTok','Idea','Flavour series 5 of 5','Tea''s in the dough. The rest is between us.','','Steeped Black Tea · Dark Chunks. Menu name: Chocognito.','Follows','','',6),
  ('review-7','review','Pop-up recap — sold out','Post','Instagram + TikTok','Idea','From Fri 18 Dec pop-up','You cleaned us out.','Sold out. Thank you for letting us in — see you at the next one. Don''t eat this alone.','Kera''s 18 Dec pop-up sold out.','Follows','','',7),
  ('review-8','review','Christmas gifting','Carousel','Instagram + TikTok','Idea','Before 25 Dec','Good gossip deserves better cookies.','','Gift boxes for sharing. Prices/delivery to confirm before posting.','Shares/saves','','',8),
  ('review-9','review','CNY pop-up teaser','Reel','Instagram + TikTok','Idea','Ahead of Sat 23 Jan 2027','SpillT lets you in.','','Mandy''s CNY client-event pop-up, 160–180 guests. Venue/format to confirm.','Shares/saves','','',9),
  ('template-1','create','Quote card template','Template · 1080×1350','Instagram','To review','Social card template','Good gossip deserves better cookies.','','Quote card design — comment on wording, layout, colours.','Comments','https://bcqhdrqtvwpdbzfeysqv.supabase.co/storage/v1/object/public/team-uploads/review/quote-card.png','image',1),
  ('template-2','create','Flavour card template','Template · 1080×1350','Instagram','To review','Social card template','Roasted Matcha','','Flavour card design — comment on wording, layout, colours.','Likes','https://bcqhdrqtvwpdbzfeysqv.supabase.co/storage/v1/object/public/team-uploads/review/flavour-card.png','image',2),
  ('template-3','create','Drop alert template','Template · 1080×1350','Instagram','To review','Social card template','Fresh batch opens Friday.','','Drop alert design — comment on wording, layout, colours.','Shares/saves','https://bcqhdrqtvwpdbzfeysqv.supabase.co/storage/v1/object/public/team-uploads/review/drop-alert.png','image',3),
  ('template-4','create','Story cover template','Template · 1080×1920','Instagram Stories','To review','Story cover template','Tea''s in the dough.','','Story cover design — comment on wording, layout, colours.','Follows','https://bcqhdrqtvwpdbzfeysqv.supabase.co/storage/v1/object/public/team-uploads/review/story-cover.png','image',4)
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- Editable site sections (Home/Create/Ideas/Results/Brand)
-- ---------------------------------------------------------------------------
create table if not exists public.site_content (
  key text primary key check (char_length(key) between 1 and 80),
  value jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
drop trigger if exists site_content_set_updated_at on public.site_content;
create trigger site_content_set_updated_at
  before update on public.site_content
  for each row execute function public.spillt_set_updated_at();

alter table public.site_content enable row level security;
revoke all on public.site_content from anon, authenticated;
grant select on public.site_content to anon, authenticated;
grant insert, update, delete on public.site_content to authenticated;

drop policy if exists "anyone can read site content" on public.site_content;
create policy "anyone can read site content"
  on public.site_content for select to anon, authenticated using (true);
drop policy if exists "editors can add site content" on public.site_content;
create policy "editors can add site content"
  on public.site_content for insert to authenticated
  with check (public.is_spillt_editor());
drop policy if exists "editors can update site content" on public.site_content;
create policy "editors can update site content"
  on public.site_content for update to authenticated
  using (public.is_spillt_editor()) with check (public.is_spillt_editor());
drop policy if exists "editors can delete site content" on public.site_content;
create policy "editors can delete site content"
  on public.site_content for delete to authenticated
  using (public.is_spillt_editor());

insert into public.site_content (key, value) values
  ('home', $json${
    "focus": "Post the baking reel, then start the flavour intro series.",
    "weekly_goal": "3 posts",
    "ig_followers": "115",
    "ig_following": "41",
    "ig_following_posts": "41 following · 3 posts",
    "tiktok_followers": "7",
    "tiktok_following": "",
    "telegram_subscribers": "~10",
    "followers_updated": "23 Dec 2026",
    "ig_plays": "394",
    "ig_likes_comments": "31 · 16",
    "whats_working": "What's working: Comments are strongest on the logo launch carousel (13 comments, 18 Dec). The five-flavours reel reached 394 plays — about 3.4× our 115 followers.",
    "tiktok_note": "TikTok @spillt.co — not connected yet. Telegram t.me/spillt_thetea is where main announcements go first."
  }$json$::jsonb),
  ('create', $json${
    "video_styles": ["Baking Process","Flavour Reveal","Quote Card Motion","Drop Alert","Poll This-or-That"],
    "carousel_recipes": ["Flavour Intro","Pop-up Recap","Christmas Gifting","CNY Teaser"],
    "checklist": ["Hook lands in the first 3 seconds","Captions / on-screen text on","Cover frame chosen, safe zones clear","Trending audio added (Instagram / TikTok)","Caption + call to action written","Post time picked","Reply to comments after posting"]
  }$json$::jsonb),
  ('ideas', $json${
    "strategy": "Make it good, make it you, make it matter.",
    "tiles": ["Likes | Aesthetic, humour, authenticity.","Comments | Tension and impact — give people something to answer.","Shares / saves | Relatability and value.","Follows | Vision and payoff — why stay for the next one.","Sound | Our differentiator: bake sounds, the pull-to-spill tear, trending audio chosen on purpose."],
    "idea_bank": ["Alfie 🤝 Canva — blank slide to finished SpillT carousel.","PULL TO SPILL — box tear-strip close-up, first 3 seconds.","POV: the pantry break just got better — office pantry, 3pm.","Don't eat this alone — box passed across the table.","Good gossip deserves better cookies — two friends, one box, mid-conversation.","Tea's in the dough — steeping shot first, then the crumb."],
    "hooks": ["Tea's in the dough. The rest is between us.","PULL TO SPILL","Good gossip deserves better cookies.","Don't eat this alone.","This cookie starts as a cup of tea.","We steep it before we bake it.","Five flavours. One box. Who are you sharing with?","SpillT lets you in."]
  }$json$::jsonb),
  ('results', $json${
    "entries": ["18 Dec · Logo launch carousel | 12 likes · 13 comments | Strongest comments of the first posts — reveal posts get people talking.","19 Dec · Five-flavours reel | 394 plays · 9 likes · 3 comments | Plays are about 3.5× our 114 followers — reels travel beyond followers.","20 Dec · Christmas orders wrapped carousel | 10 likes · 0 comments | ","18 Dec · Pop-up | Sold out | Kera's pop-up sold out — post the thank-you while it's fresh."]
  }$json$::jsonb),
  ('brand', $json${
    "intro": "SpillT — spelling locked. Small-batch tea-infused cookies, tea steeped in the dough, never decoration.",
    "voice": "Warm not cute. Cheeky not loud. Crafted not atas. For sharing, not showing off.",
    "flavours": ["Earl Grey","Matcha","Peach Oolong","Gingersnap","Dark Choc"],
    "lines": ["SpillT lets you in.","Tea's in the dough. The rest is between us.","Good gossip deserves better cookies.","Don't eat this alone.","PULL TO SPILL"],
    "channels": "Instagram @spill.t.co\nTikTok @spillt.co\nTelegram (main announcements) t.me/spillt_thetea"
  }$json$::jsonb)
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- Ask Alfie helpline requests (private: team can send, only editors read)
-- ---------------------------------------------------------------------------
create table if not exists public.help_requests (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 60),
  question text not null check (char_length(btrim(question)) between 1 and 2000),
  status text not null default 'open' check (status in ('open', 'resolved')),
  created_at timestamptz not null default now()
);
create index if not exists help_requests_status_created_idx
  on public.help_requests (status, created_at desc);

alter table public.help_requests enable row level security;
revoke all on public.help_requests from anon, authenticated;
grant insert on public.help_requests to anon, authenticated;
grant select, update, delete on public.help_requests to authenticated;

drop policy if exists "anyone can send a help request" on public.help_requests;
create policy "anyone can send a help request"
  on public.help_requests for insert to anon, authenticated with check (true);
drop policy if exists "editors can read help requests" on public.help_requests;
create policy "editors can read help requests"
  on public.help_requests for select to authenticated
  using (public.is_spillt_editor());
drop policy if exists "editors can update help requests" on public.help_requests;
create policy "editors can update help requests"
  on public.help_requests for update to authenticated
  using (public.is_spillt_editor()) with check (public.is_spillt_editor());
drop policy if exists "editors can delete help requests" on public.help_requests;
create policy "editors can delete help requests"
  on public.help_requests for delete to authenticated
  using (public.is_spillt_editor());

-- ---------------------------------------------------------------------------
-- Moderation + signed-in parity for existing team tables
-- (team anon access from supabase-setup.sql stays as it was)
-- ---------------------------------------------------------------------------
grant select, insert on public.team_comments to authenticated;
grant delete on public.team_comments to authenticated;
drop policy if exists "signed-in can read team comments" on public.team_comments;
create policy "signed-in can read team comments"
  on public.team_comments for select to authenticated using (true);
drop policy if exists "signed-in can add team comments" on public.team_comments;
create policy "signed-in can add team comments"
  on public.team_comments for insert to authenticated with check (true);
drop policy if exists "editors can delete team comments" on public.team_comments;
create policy "editors can delete team comments"
  on public.team_comments for delete to authenticated
  using (public.is_spillt_editor());

grant select, insert on public.approval_votes to authenticated;
grant delete on public.approval_votes to authenticated;
drop policy if exists "signed-in can read approval votes" on public.approval_votes;
create policy "signed-in can read approval votes"
  on public.approval_votes for select to authenticated using (true);
drop policy if exists "signed-in can add approval votes" on public.approval_votes;
create policy "signed-in can add approval votes"
  on public.approval_votes for insert to authenticated with check (true);
drop policy if exists "editors can delete approval votes" on public.approval_votes;
create policy "editors can delete approval votes"
  on public.approval_votes for delete to authenticated
  using (public.is_spillt_editor());

-- Undo my approval: a signed-in team member may delete their OWN vote rows
-- (author_name matched to their sign-in email), nobody else's. Until this
-- runs in Supabase, the page falls back to an undo-marker vote that counts
-- as no vote, so undo still works for Kera/guests.
create or replace function public.is_own_approval_vote(vote_author text)
returns boolean
language sql
stable
as $$
  select case lower(coalesce(auth.jwt() ->> 'email', ''))
    when 'liftea.co@gmail.com' then lower(btrim(vote_author)) in ('alison', 'alison heng')
    when 'alisonhengzl@gmail.com' then lower(btrim(vote_author)) in ('alison', 'alison heng')
    when 'lchiayee8@gmail.com' then lower(btrim(vote_author)) in ('kera', 'cy', 'kera cy')
    when 'l.puayboon@gmail.com' then lower(btrim(vote_author)) in ('phoebe', 'phoebe loh', 'phoebe loh puay boon')
    else false
  end;
$$;
grant execute on function public.is_own_approval_vote(text) to authenticated;
drop policy if exists "team can undo own approval votes" on public.approval_votes;
create policy "team can undo own approval votes"
  on public.approval_votes for delete to authenticated
  using (public.is_own_approval_vote(author_name));

grant select, insert on public.telegram_postings to authenticated;
grant update, delete on public.telegram_postings to authenticated;
drop policy if exists "signed-in can read telegram postings" on public.telegram_postings;
create policy "signed-in can read telegram postings"
  on public.telegram_postings for select to authenticated using (true);
drop policy if exists "signed-in can add telegram postings" on public.telegram_postings;
create policy "signed-in can add telegram postings"
  on public.telegram_postings for insert to authenticated with check (true);
-- Telegram editors (Alison + Phoebe + Kera) can edit every field/delete postings;
-- team (not signed in) keep status/pinned updates through the earlier anon
-- column grant + policy. Kera gets no other editing rights.
drop policy if exists "editors can update telegram postings" on public.telegram_postings;
drop policy if exists "telegram editors can update telegram postings" on public.telegram_postings;
create policy "telegram editors can update telegram postings"
  on public.telegram_postings for update to authenticated
  using (public.is_spillt_telegram_editor()) with check (public.is_spillt_telegram_editor());
drop policy if exists "editors can delete telegram postings" on public.telegram_postings;
drop policy if exists "telegram editors can delete telegram postings" on public.telegram_postings;
create policy "telegram editors can delete telegram postings"
  on public.telegram_postings for delete to authenticated
  using (public.is_spillt_telegram_editor());

-- ---------------------------------------------------------------------------
-- Storage: signed-in upload parity + editor delete
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'team-uploads', 'team-uploads', true, 52428800,
  array['image/jpeg','image/png','image/webp','image/gif',
        'video/mp4','video/quicktime','video/webm','application/pdf']
)
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "signed-in can read team uploads" on storage.objects;
create policy "signed-in can read team uploads"
  on storage.objects for select to authenticated
  using (bucket_id = 'team-uploads');
drop policy if exists "signed-in can upload team uploads" on storage.objects;
create policy "signed-in can upload team uploads"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'team-uploads');
drop policy if exists "editors can delete team uploads" on storage.objects;
create policy "editors can delete team uploads"
  on storage.objects for delete to authenticated
  using (bucket_id = 'team-uploads' and public.is_spillt_editor());
-- Telegram-only editors (Kera) can delete Telegram upload files so Undo
-- upload can clean up after itself; card/site media stays full-editor only.
drop policy if exists "telegram editors can delete telegram uploads" on storage.objects;
create policy "telegram editors can delete telegram uploads"
  on storage.objects for delete to authenticated
  using (bucket_id = 'team-uploads' and public.is_spillt_telegram_editor()
    and (name like 'alfie-inbox/%' or name like 'telegram/%'));

-- Done. Full editors sign in on the page with an email link, then can change
-- everything in-site: cards, Home/Create/Ideas/Results/Brand, Telegram
-- postings, comment/vote moderation, media, and Ask Alfie helpline inbox.
-- Kera signs in the same way and can edit Telegram postings only.

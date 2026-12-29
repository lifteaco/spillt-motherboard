-- SpillT Motherboard Telegram fix, 29 Dec 2026.
-- Root cause of "permission denied for table telegram_postings":
-- setup SQL granted anon/authenticated but never service_role.
-- Secret/service-role keys bypass RLS, not table GRANTs.
-- Run once in Supabase SQL editor (project spillt-motherboard).
-- The Edge Function now uses the verified editor's token first;
-- these grants make its admin fallback work too.
grant select, insert, update, delete on public.telegram_postings to service_role;
grant select on public.content_items to service_role;
grant select on public.approval_votes to service_role;
grant select on public.team_comments to service_role;

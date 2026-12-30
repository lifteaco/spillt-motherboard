# SpillT Motherboard — Team Page

A simple, shareable team page for SpillT, hosted on GitHub Pages and backed
by Supabase (free project `spillt-motherboard`, Singapore `ap-southeast-1`).

**Channels:** Instagram [@spill.t.co](https://instagram.com/spill.t.co) ·
TikTok @spillt.co · Telegram [t.me/spillt_thetea](https://t.me/spillt_thetea)
(main announcements first, email after).

## What the team can do here

- **Latest updates** — new comments, votes, and Telegram postings since your
  last visit, shown when you open the page.
- **Comments** — topic + comment, latest first.
- **Approval votes** — vote Approve / Needs changes on a post or idea, with
  counts. Nothing actually posts without Alison + Phoebe approval (2/2) or a liftea.co@gmail.com override. Kera's approval is not needed.
- **Telegram postings tracker** — Kera tracks announcements (title, exact
  text, date, draft / ready / posted, pinned) with an optional photo, video,
  or PDF upload, a copy-text button, status buttons, and filters.

Full editing of the Motherboard stays with Alison and Phoebe in Muse.
This page is deliberately narrower: comment, vote, and Telegram tracking
only. There is no login and no delete button, so only share the link with
the team.

## Files

- `index.html` — the whole page in one file (Supabase JS via CDN).
- `supabase-setup.sql` — run once in the Supabase SQL editor to create the
  tables, Row Level Security policies, and the public `team-uploads`
  storage bucket. It is idempotent and creates no delete policies.

## Keys — please read

- The page uses the Supabase **publishable key**. That key is browser-safe:
  it only identifies the project, and Row Level Security decides what it can
  do (here: read, add comments/votes/postings, change a posting's
  status/pinned flag, and upload attachments — nothing else).
- **Never** put a secret key or a `service_role` key in this repo, in
  `index.html`, or in chat. Those bypass Row Level Security. If one ever
  leaks, rotate it in the Supabase dashboard straight away.
- In `index.html` the key lives in one config line near the top of the
  script. Until the real publishable key is pasted in, the page shows a
  friendly "not connected yet" message instead of breaking.

## Known limits

- Anyone with the link can post as any name (there is no real admin auth on
  this page), so spam or impersonation is possible if the link spreads.
  Cleanup is done by Alison/Alfie in the Supabase dashboard.
- Uploads are public once added and capped at 25 MB, images/video/PDF only.
- Updates appear when the page is opened or refreshed — no push
  notifications.

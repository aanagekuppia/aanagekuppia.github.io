-- ============================================================
--  Visitor tracker (anonymous). Run ONCE in Supabase > SQL Editor.
--  The website sends small events (page opened, file downloaded, video played ...) to the Worker,
--  the Worker saves them here. Nobody on the public site can read this table; only you, in the admin "Visitors" tab.
--  No names, no IP addresses. Each browser gets a random id, and the country comes from Cloudflare.
-- ============================================================
create table public.analytics_events (
  id          bigint generated always as identity primary key,
  created_at  timestamptz not null default now(),
  sid         text not null check (char_length(sid) between 6 and 40),     -- random id of the browser
  event       text not null check (event in ('page','leave','subject_open','file_open','download','video','watch_all','song','memory','slide','tile','cat','siren','theme','whatsapp','ai_open','ai_topic','ai_files','ai_key','notif','click')),
  page        text check (char_length(page) <= 80),                         -- /notes, /recordings ...
  target      text check (char_length(target) <= 160),                      -- what was opened or played
  meta        jsonb,                                                         -- small extras (seconds spent, referrer ...)
  device      text check (device in ('m','t','d')),                         -- phone, tablet, desktop
  country     text check (char_length(country) <= 3),
  region      text check (char_length(region) <= 60),
  tz          text check (char_length(tz) <= 40),
  lang        text check (char_length(lang) <= 12)
);
create index on public.analytics_events (created_at desc);
create index on public.analytics_events (sid, created_at desc);
create index on public.analytics_events (event, target);

alter table public.analytics_events enable row level security;
create policy "admin read"   on public.analytics_events for select to authenticated using (public.is_admin());
create policy "admin delete" on public.analytics_events for delete to authenticated using (public.is_admin());
grant select, delete on public.analytics_events to authenticated;
grant all on public.analytics_events to service_role;                       -- the Worker
grant usage, select on sequence public.analytics_events_id_seq to service_role;

-- Summaries the admin tab reads (Sri Lanka time).
create view public.analytics_daily with (security_invoker = true) as
  select (created_at at time zone 'Asia/Colombo')::date as day,
         count(*) filter (where event = 'page')                                   as views,
         count(distinct sid)                                                      as visitors,
         count(*) filter (where event = 'download')                               as downloads,
         count(*) filter (where event in ('video','watch_all'))                   as videos,
         count(*) filter (where event = 'song')                                   as songs
  from public.analytics_events group by 1;

create view public.analytics_top with (security_invoker = true) as
  select event, target, count(*) as hits, count(distinct sid) as visitors, max(created_at) as last_at
  from public.analytics_events
  where created_at > now() - interval '30 days' and target is not null and target <> '' and event <> 'leave'
  group by event, target;

create view public.analytics_visitors with (security_invoker = true) as
  select sid,
         min(created_at) as first_seen, max(created_at) as last_seen,
         count(*) filter (where event = 'page') as views, count(*) as events,
         max(device) as device, max(country) as country, max(region) as region, max(tz) as tz
  from public.analytics_events
  where created_at > now() - interval '30 days'
  group by sid;
grant select on public.analytics_daily, public.analytics_top, public.analytics_visitors to authenticated;

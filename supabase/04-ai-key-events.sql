-- ============================================================
--  ආනා Study Buddy: what happened to each AI key
--  Run ONCE in Supabase > SQL Editor (after 01, 02, 03).
--  The Worker writes one row every time it tries a key. The admin "AI Keys" tab reads them.
--  It stores the key's NAME (the Cloudflare secret, e.g. GROQ_KEY_2) and its LAST 4 characters, never the key.
-- ============================================================
create table public.ai_key_events (
  id          bigint generated always as identity primary key,
  created_at  timestamptz not null default now(),
  key_name    text not null,                       -- GROQ_KEY_2, GEMINI_KEY, "Workers AI" ...
  key_hint    text,                                -- last 4 characters of that key
  provider    text not null,                       -- groq, gemini ...
  model       text not null,
  kind        text not null check (kind in ('ok','rate_limit','too_large','auth','not_found','bad_request','server','timeout','empty','fake_quote','error')),
  status      int,                                 -- HTTP status the provider returned
  ms          int,                                 -- how long the call took
  req_tokens  int,                                 -- how big our request was (estimated tokens)
  detail      text,                                -- the provider's own message
  rest_min    int,                                 -- how long the Worker rests this key afterwards
  log_id      uuid                                 -- the saved answer this try belonged to
);
create index on public.ai_key_events (created_at desc);
create index on public.ai_key_events (key_name, created_at desc);

alter table public.ai_key_events enable row level security;
create policy "admin read"   on public.ai_key_events for select to authenticated using (public.is_admin());
create policy "admin delete" on public.ai_key_events for delete to authenticated using (public.is_admin());
grant select, delete on public.ai_key_events to authenticated;
grant all on public.ai_key_events to service_role;                         -- the Worker
grant usage, select on sequence public.ai_key_events_id_seq to service_role;

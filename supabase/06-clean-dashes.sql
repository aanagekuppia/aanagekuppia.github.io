-- ============================================================
--  Replace every long dash with a plain hyphen, everywhere in the database, and keep it that way.
--  Run ONCE in Supabase > SQL Editor. Safe to run again.
--  Part 1 cleans what is already saved. Part 2 adds a small rule so anything you type in the admin later is cleaned too.
-- ============================================================

-- Part 2 first: the cleaning rule (works on any table)
create or replace function public.nodash() returns trigger language plpgsql as $$
declare j jsonb;
begin
  j := replace(replace(to_jsonb(new)::text, E'\u2014', '-'), E'\u2013', '-')::jsonb;
  new := jsonb_populate_record(new, j);
  return new;
end $$;

do $$
declare t text; c text;
begin
  foreach t in array array['subjects','notes','recordings','assignments','assignment_files','songs','memories','carousel_items','notification_categories','notifications','site_settings'] loop
    execute format('drop trigger if exists nodash on public.%I', t);
    execute format('create trigger nodash before insert or update on public.%I for each row execute function public.nodash()', t);
    -- Part 1: touch every row that still has a long dash (the rule above rewrites it as the row is saved)
    select column_name into c from information_schema.columns
      where table_schema = 'public' and table_name = t and is_generated = 'NEVER' and identity_generation is null
      order by ordinal_position limit 1;
    execute format($f$update public.%I set %I = %I where to_jsonb(%I)::text ~ E'[\u2014\u2013]'$f$, t, c, c, t);
  end loop;
end $$;

-- Check: every number below should be 0
select 'subjects' as tbl, count(*) as long_dashes_left from public.subjects where to_jsonb(subjects)::text ~ E'[\u2014\u2013]'
union all select 'notes', count(*) from public.notes where to_jsonb(notes)::text ~ E'[\u2014\u2013]'
union all select 'recordings', count(*) from public.recordings where to_jsonb(recordings)::text ~ E'[\u2014\u2013]'
union all select 'assignments', count(*) from public.assignments where to_jsonb(assignments)::text ~ E'[\u2014\u2013]'
union all select 'assignment_files', count(*) from public.assignment_files where to_jsonb(assignment_files)::text ~ E'[\u2014\u2013]'
union all select 'songs', count(*) from public.songs where to_jsonb(songs)::text ~ E'[\u2014\u2013]'
union all select 'memories', count(*) from public.memories where to_jsonb(memories)::text ~ E'[\u2014\u2013]'
union all select 'carousel_items', count(*) from public.carousel_items where to_jsonb(carousel_items)::text ~ E'[\u2014\u2013]'
union all select 'notification_categories', count(*) from public.notification_categories where to_jsonb(notification_categories)::text ~ E'[\u2014\u2013]'
union all select 'notifications', count(*) from public.notifications where to_jsonb(notifications)::text ~ E'[\u2014\u2013]'
union all select 'site_settings', count(*) from public.site_settings where to_jsonb(site_settings)::text ~ E'[\u2014\u2013]';

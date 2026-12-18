-- AMA OS (Christmas roster, Replacements, check-in tablet) changes shifts in Deputy and logs each change in ama_os.hub_outbox
-- ('Shift changes'). Matside reads that log (read only) every minute and, when there is a new change, pulls the shifts from
-- Deputy straight away instead of waiting for the 5-minute sync. Skipped on the minutes the 5-minute sync runs.
create table if not exists rs_deputy_kick (id int primary key default 1, last_seen timestamptz not null default now(), kicked_at timestamptz);
alter table rs_deputy_kick enable row level security;
insert into rs_deputy_kick (id, last_seen) values (1, now()) on conflict (id) do nothing;

create or replace function rs_deputy_kick() returns void
language plpgsql security definer set search_path to 'public' as $$
declare newest timestamptz; seen timestamptz;
begin
  if extract(minute from now())::int % 5 = 0 then return; end if;
  select last_seen into seen from rs_deputy_kick where id = 1;
  select max(created_at) into newest from ama_os.hub_outbox where tab = 'Shift changes' and created_at > seen;
  if newest is null then return; end if;
  update rs_deputy_kick set last_seen = newest, kicked_at = now() where id = 1;
  perform rs_deputy_call('{"action":"import","business":"259e2b46-6249-4ebf-b0e5-2182791d7b48","weeks_back":1,"light":true}'::jsonb);
end $$;
revoke all on function rs_deputy_kick() from public, anon, authenticated;

select cron.schedule('rs-deputy-kick', '* * * * *', 'select public.rs_deputy_kick()');

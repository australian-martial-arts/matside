-- 18 Dec 2026 (Tate): availability per location, e.g. "available at Marrickville Tuesdays and Thursdays, not available at Concord".
-- location_id null = every location (as before). A row with no weekday and no date applies every day.
alter table rs_availability add column if not exists location_id uuid references rs_locations(id) on delete cascade;
alter table rs_availability drop constraint if exists rs_availability_check;
alter table rs_availability add constraint rs_availability_check check (not (weekday is not null and on_date is not null));

-- Unavailable for a shift at a location (location-specific rows only count at that location)
create or replace function public.rs_unavailable(mid uuid, s timestamptz, e timestamptz, tz text, loc uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from rs_availability a
     where a.member_id = mid and a.kind = 'unavailable'
       and (a.location_id is null or a.location_id = loc)
       and (a.on_date = (s at time zone tz)::date or a.weekday = extract(dow from (s at time zone tz))::int or (a.weekday is null and a.on_date is null))
       and (a.start_time is null or ((s at time zone tz)::time < a.end_time and (e at time zone tz)::time > a.start_time)));
$$;
create or replace function public.rs_unavailable(mid uuid, s timestamptz, e timestamptz, tz text) returns boolean
language sql stable security definer set search_path = public as $$ select rs_unavailable(mid, s, e, tz, null::uuid); $$;
revoke execute on function public.rs_unavailable(uuid,timestamptz,timestamptz,text,uuid) from public, anon;
grant execute on function public.rs_unavailable(uuid,timestamptz,timestamptz,text,uuid) to authenticated;

create or replace function public.rs_autofill(p_business uuid, p_from timestamptz, p_to timestamptz, p_location uuid default null)
returns integer language plpgsql security definer set search_path = public as $$
declare s record; best uuid; n integer := 0; tz text; wk_start timestamptz;
begin
  if not rs_is_manager(p_business) then raise exception 'Not allowed'; end if;
  select timezone into tz from rs_businesses where id = p_business;
  for s in
    select * from rs_shifts where business_id = p_business and member_id is null and start_at >= p_from and start_at < p_to
       and (p_location is null or location_id = p_location) and rs_manages_area(area_id)
     order by start_at
  loop
    wk_start := date_trunc('week', s.start_at at time zone tz) at time zone tz;
    select m.id into best
      from rs_members m
      left join rs_member_pay p on p.member_id = m.id
     where m.business_id = p_business and m.status = 'active' and m.role not in ('advisor')
       and rs_ineligible(m.id, s.id) is null
       and not rs_unavailable(m.id, s.start_at, s.end_at, tz, s.location_id)
       and coalesce((select sum(extract(epoch from (x.end_at - x.start_at)) / 3600 - x.break_minutes / 60.0) from rs_shifts x
                      where x.member_id = m.id and x.start_at >= wk_start and x.start_at < wk_start + interval '7 days'), 0)
           + extract(epoch from (s.end_at - s.start_at)) / 3600 <= 38
     order by
       -- people who said they're available then (at this location, or anywhere) come first
       exists (select 1 from rs_availability a where a.member_id = m.id and a.kind = 'preferred'
               and (a.location_id is null or a.location_id = s.location_id)
               and (a.on_date = (s.start_at at time zone tz)::date or a.weekday = extract(dow from (s.start_at at time zone tz))::int or (a.weekday is null and a.on_date is null))) desc,
       coalesce((select sum(extract(epoch from (x.end_at - x.start_at))) from rs_shifts x
                  where x.member_id = m.id and x.start_at >= wk_start and x.start_at < wk_start + interval '7 days'), 0) asc,
       coalesce(p.base_rate, 0) asc
     limit 1;
    if best is not null then
      update rs_shifts set member_id = best where id = s.id;
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;

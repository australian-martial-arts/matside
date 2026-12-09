-- Phase 4: attendance controls (kiosk, PINs, photos, late alerts, auto-approve, break rules)

alter table public.rs_timesheets
  add column if not exists break_answer text check (break_answer in ('took_unrecorded','no_break','not_needed')),
  add column if not exists auto_approved boolean not null default false;
alter table public.rs_shifts add column if not exists late_alerted_at timestamptz;

create table public.rs_member_pins (
  member_id uuid primary key references public.rs_members(id) on delete cascade,
  business_id uuid not null references public.rs_businesses(id) on delete cascade,
  pin_hash text not null,
  updated_at timestamptz not null default now()
);
alter table public.rs_member_pins enable row level security;
-- no direct access; PINs are only set and checked through functions

create table public.rs_kiosk_devices (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.rs_businesses(id) on delete cascade,
  location_id uuid not null references public.rs_locations(id) on delete cascade,
  name text not null,
  token_hash text not null unique,
  take_photos boolean not null default true,
  fail_count integer not null default 0,
  fail_window timestamptz,
  last_seen timestamptz,
  revoked boolean not null default false,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
alter table public.rs_kiosk_devices enable row level security;
create policy rs_kd_select on public.rs_kiosk_devices for select using (rs_manages_location(location_id));
create policy rs_kd_update on public.rs_kiosk_devices for update using (rs_manages_location(location_id)) with check (rs_manages_location(location_id));
create policy rs_kd_delete on public.rs_kiosk_devices for delete using (rs_manages_location(location_id));

create table public.rs_kiosk_photos (
  id uuid primary key default gen_random_uuid(),
  timesheet_id uuid not null references public.rs_timesheets(id) on delete cascade,
  kind text not null check (kind in ('in','out')),
  image text not null check (length(image) < 200000), -- small JPEG data URL
  created_at timestamptz not null default now()
);
alter table public.rs_kiosk_photos enable row level security;
create policy rs_kp_select on public.rs_kiosk_photos for select using (
  exists (select 1 from rs_timesheets t where t.id = timesheet_id and ((t.area_id is not null and rs_manages_area(t.area_id)) or rs_manages_location(t.location_id))));

-- ---------- Shared clock logic ----------
create or replace function public.rs_do_clock_in(mid uuid, p_shift uuid, p_location uuid, p_lat double precision, p_lng double precision, p_source text, p_geofence boolean)
returns public.rs_timesheets language plpgsql security definer set search_path = public as $$
declare me rs_members; s rs_shifts; loc uuid; ar uuid; t rs_timesheets;
begin
  select * into me from rs_members where id = mid and status <> 'archived';
  if me.id is null then raise exception 'Unknown staff member'; end if;
  if exists (select 1 from rs_timesheets where member_id = me.id and clock_out is null) then raise exception 'Already clocked in'; end if;
  if p_shift is not null then
    select * into s from rs_shifts where id = p_shift and member_id = me.id and published_at is not null;
    if s.id is null then raise exception 'Shift not found'; end if;
  else
    select * into s from rs_shifts sh
     where sh.member_id = me.id and sh.published_at is not null
       and sh.start_at between now() - interval '12 hours' and now() + interval '2 hours'
       and sh.end_at > now() - interval '1 hour'
       and (p_location is null or p_source <> 'kiosk' or sh.location_id = p_location)
       and not exists (select 1 from rs_timesheets x where x.shift_id = sh.id)
     order by abs(extract(epoch from sh.start_at - now())) limit 1;
  end if;
  if s.id is not null then loc := s.location_id; ar := s.area_id;
  else
    loc := p_location;
    if loc is null then raise exception 'No rostered shift found now. Choose a location to clock in for unscheduled work.'; end if;
    if not exists (select 1 from rs_locations where id = loc and business_id = me.business_id) then raise exception 'Unknown location'; end if;
  end if;
  if p_geofence then perform rs_check_geofence(loc, p_lat, p_lng); end if;
  insert into rs_timesheets (business_id, member_id, shift_id, location_id, area_id, clock_in, in_lat, in_lng, source, status)
    values (me.business_id, me.id, s.id, loc, ar, now(), p_lat, p_lng, p_source, 'open') returning * into t;
  return t;
end $$;

create or replace function public.rs_do_break(mid uuid, p_start boolean)
returns void language plpgsql security definer set search_path = public as $$
declare t rs_timesheets;
begin
  select * into t from rs_timesheets where member_id = mid and clock_out is null;
  if t.id is null then raise exception 'Not clocked in'; end if;
  if p_start then
    if exists (select 1 from rs_timesheet_breaks where timesheet_id = t.id and end_at is null) then raise exception 'Already on a break'; end if;
    insert into rs_timesheet_breaks (timesheet_id, start_at) values (t.id, now());
  else
    update rs_timesheet_breaks set end_at = now() where timesheet_id = t.id and end_at is null;
    if not found then raise exception 'Not on a break'; end if;
    update rs_timesheets set break_minutes = (
      select coalesce(round(sum(extract(epoch from (end_at - start_at))) / 60), 0) from rs_timesheet_breaks where timesheet_id = t.id and end_at is not null)
     where id = t.id;
  end if;
end $$;

-- Break rule check: returns a problem description or null
create or replace function public.rs_break_problem(b uuid, worked_hours numeric, break_min integer, answer text)
returns text language plpgsql stable security definer set search_path = public as $$
declare after_h numeric := coalesce(rs_setting(b, 'break_after_hours', '5'), '5')::numeric;
        min_b integer := coalesce(rs_setting(b, 'break_min_minutes', '30'), '30')::integer;
begin
  if after_h <= 0 or worked_hours <= after_h or break_min >= min_b or answer = 'not_needed' then return null; end if;
  return format('Worked %s h with %s min break (rule: %s min after %s h)', round(worked_hours, 1), break_min, min_b, after_h);
end $$;

create or replace function public.rs_do_clock_out(mid uuid, p_lat double precision, p_lng double precision, p_notes text, p_break_answer text, p_geofence boolean)
returns public.rs_timesheets language plpgsql security definer set search_path = public as $$
declare t rs_timesheets; s rs_shifts; tol integer; worked numeric; ok boolean;
begin
  select * into t from rs_timesheets where member_id = mid and clock_out is null;
  if t.id is null then raise exception 'Not clocked in'; end if;
  if p_geofence then perform rs_check_geofence(t.location_id, p_lat, p_lng); end if;
  update rs_timesheet_breaks set end_at = now() where timesheet_id = t.id and end_at is null;
  update rs_timesheets set clock_out = greatest(now(), clock_in + interval '1 minute'), out_lat = p_lat, out_lng = p_lng,
         notes = coalesce(nullif(btrim(p_notes),''), notes), break_answer = p_break_answer,
         break_minutes = (select coalesce(round(sum(extract(epoch from (end_at - start_at))) / 60), 0) from rs_timesheet_breaks where timesheet_id = t.id),
         status = 'pending'
   where id = t.id returning * into t;
  update rs_shifts set end_at = t.clock_out where id = t.shift_id and until_required and t.clock_out > start_at;

  -- Auto-approve timesheets that match the roster
  if rs_setting(t.business_id, 'auto_approve_timesheets', 'false') = 'true' and t.shift_id is not null then
    select * into s from rs_shifts where id = t.shift_id;
    tol := coalesce(rs_setting(t.business_id, 'auto_approve_tolerance', '10'), '10')::integer;
    worked := extract(epoch from (t.clock_out - t.clock_in)) / 3600 - t.break_minutes / 60.0;
    ok := abs(extract(epoch from (t.clock_in - s.start_at))) / 60 <= tol
      and (s.until_required or abs(extract(epoch from (t.clock_out - s.end_at))) / 60 <= tol)
      and rs_break_problem(t.business_id, worked, t.break_minutes, t.break_answer) is null
      and coalesce(t.break_answer, '') <> 'took_unrecorded';
    if ok then
      update rs_timesheets set status = 'approved', auto_approved = true where id = t.id returning * into t;
    end if;
  end if;
  return t;
end $$;

-- App wrappers (signed-in staff)
drop function if exists public.rs_clock_in(uuid,double precision,double precision,uuid,uuid);
drop function if exists public.rs_clock_out(uuid,double precision,double precision,text);
drop function if exists public.rs_break(uuid,boolean);

create function public.rs_clock_in(p_business uuid, p_lat double precision default null, p_lng double precision default null,
  p_shift uuid default null, p_location uuid default null)
returns public.rs_timesheets language plpgsql security definer set search_path = public as $$
declare me rs_members;
begin
  me := rs_my_member(p_business);
  if me.id is null then raise exception 'You are not a member of this business'; end if;
  return rs_do_clock_in(me.id, p_shift, p_location, p_lat, p_lng, 'app', true);
end $$;

create function public.rs_break(p_business uuid, p_start boolean)
returns void language plpgsql security definer set search_path = public as $$
declare me rs_members;
begin
  me := rs_my_member(p_business);
  if me.id is null then raise exception 'You are not a member of this business'; end if;
  perform rs_do_break(me.id, p_start);
end $$;

create function public.rs_clock_out(p_business uuid, p_lat double precision default null, p_lng double precision default null,
  p_notes text default null, p_break_answer text default null)
returns public.rs_timesheets language plpgsql security definer set search_path = public as $$
declare me rs_members;
begin
  me := rs_my_member(p_business);
  if me.id is null then raise exception 'You are not a member of this business'; end if;
  return rs_do_clock_out(me.id, p_lat, p_lng, p_notes, p_break_answer, true);
end $$;

-- ---------- PINs ----------
create or replace function public.rs_set_pin(p_member uuid, p_pin text)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare m rs_members; other record;
begin
  select * into m from rs_members where id = p_member;
  if m.id is null or not (m.user_id = auth.uid() or rs_manages_member(m.id)) then raise exception 'Not allowed'; end if;
  if p_pin !~ '^[0-9]{4,6}$' then raise exception 'PIN must be 4 to 6 digits'; end if;
  for other in select pin_hash from rs_member_pins where business_id = m.business_id and member_id <> m.id loop
    if crypt(p_pin, other.pin_hash) = other.pin_hash then raise exception 'That PIN is already used by someone else. Choose another.'; end if;
  end loop;
  insert into rs_member_pins (member_id, business_id, pin_hash) values (m.id, m.business_id, crypt(p_pin, gen_salt('bf', 8)))
    on conflict (member_id) do update set pin_hash = excluded.pin_hash, updated_at = now();
end $$;

create or replace function public.rs_has_pins(b uuid) returns setof uuid
language sql stable security definer set search_path = public as $$
  select member_id from rs_member_pins where business_id = b and rs_is_manager(b);
$$;

-- ---------- Kiosk devices ----------
create or replace function public.rs_create_kiosk(p_location uuid, p_name text)
returns text language plpgsql security definer set search_path = public, extensions as $$
declare l rs_locations; tok text;
begin
  select * into l from rs_locations where id = p_location;
  if l.id is null or not rs_manages_location(l.id) then raise exception 'Not allowed'; end if;
  tok := encode(gen_random_bytes(24), 'hex');
  insert into rs_kiosk_devices (business_id, location_id, name, token_hash)
    values (l.business_id, l.id, coalesce(nullif(btrim(p_name),''), l.name || ' kiosk'), encode(digest(tok, 'sha256'), 'hex'));
  return tok;
end $$;

create or replace function public.rs_kiosk_device(p_token text) returns public.rs_kiosk_devices
language plpgsql security definer set search_path = public, extensions as $$
declare d rs_kiosk_devices;
begin
  select * into d from rs_kiosk_devices where token_hash = encode(digest(coalesce(p_token,''), 'sha256'), 'hex') and not revoked;
  if d.id is null then raise exception 'This kiosk is not set up or has been switched off'; end if;
  update rs_kiosk_devices set last_seen = now() where id = d.id;
  return d;
end $$;

create or replace function public.rs_kiosk_info(p_token text) returns json
language plpgsql security definer set search_path = public as $$
declare d rs_kiosk_devices;
begin
  d := rs_kiosk_device(p_token);
  return json_build_object('device', d.name, 'take_photos', d.take_photos,
    'location', (select name from rs_locations where id = d.location_id),
    'business', (select name from rs_businesses where id = d.business_id),
    'timezone', (select coalesce(l.timezone, b.timezone) from rs_locations l join rs_businesses b on b.id = l.business_id where l.id = d.location_id));
end $$;

create or replace function public.rs_kiosk_find(d rs_kiosk_devices, p_pin text) returns public.rs_members
language plpgsql security definer set search_path = public, extensions as $$
declare r record; m rs_members;
begin
  if d.fail_window is not null and d.fail_window > now() - interval '5 minutes' and d.fail_count >= 8 then
    raise exception 'Too many wrong PINs. Wait a few minutes and try again.';
  end if;
  for r in select p.member_id, p.pin_hash from rs_member_pins p join rs_members mm on mm.id = p.member_id
            where p.business_id = d.business_id and mm.status <> 'archived' loop
    if crypt(coalesce(p_pin,''), r.pin_hash) = r.pin_hash then
      select * into m from rs_members where id = r.member_id;
      update rs_kiosk_devices set fail_count = 0, fail_window = null where id = d.id;
      return m;
    end if;
  end loop;
  update rs_kiosk_devices set
    fail_count = case when fail_window is null or fail_window < now() - interval '5 minutes' then 1 else fail_count + 1 end,
    fail_window = case when fail_window is null or fail_window < now() - interval '5 minutes' then now() else fail_window end
   where id = d.id;
  return null; -- caller reports the failure without rolling back the counter
end $$;

create or replace function public.rs_kiosk_identify(p_token text, p_pin text) returns json
language plpgsql security definer set search_path = public as $$
declare d rs_kiosk_devices; m rs_members; t rs_timesheets; onbreak boolean; nxt rs_shifts;
begin
  d := rs_kiosk_device(p_token);
  m := rs_kiosk_find(d, p_pin);
  if m.id is null then return json_build_object('error', 'PIN not recognised'); end if;
  select * into t from rs_timesheets where member_id = m.id and clock_out is null;
  onbreak := t.id is not null and exists (select 1 from rs_timesheet_breaks where timesheet_id = t.id and end_at is null);
  select * into nxt from rs_shifts where member_id = m.id and published_at is not null and end_at > now() order by start_at limit 1;
  return json_build_object('name', m.display_name,
    'state', case when t.id is null then 'out' when onbreak then 'break' else 'in' end,
    'since', t.clock_in, 'next_start', nxt.start_at, 'next_end', nxt.end_at, 'next_until_required', nxt.until_required);
end $$;

create or replace function public.rs_kiosk_punch(p_token text, p_pin text, p_action text, p_photo text default null)
returns json language plpgsql security definer set search_path = public as $$
declare d rs_kiosk_devices; m rs_members; t rs_timesheets;
begin
  d := rs_kiosk_device(p_token);
  m := rs_kiosk_find(d, p_pin);
  if m.id is null then return json_build_object('error', 'PIN not recognised'); end if;
  if p_action = 'in' then
    t := rs_do_clock_in(m.id, null, d.location_id, null, null, 'kiosk', false);
    if p_photo is not null and length(p_photo) < 200000 then insert into rs_kiosk_photos (timesheet_id, kind, image) values (t.id, 'in', p_photo); end if;
  elsif p_action = 'out' then
    t := rs_do_clock_out(m.id, null, null, null, null, false);
    if p_photo is not null and length(p_photo) < 200000 then insert into rs_kiosk_photos (timesheet_id, kind, image) values (t.id, 'out', p_photo); end if;
  elsif p_action = 'break_start' then perform rs_do_break(m.id, true);
  elsif p_action = 'break_end' then perform rs_do_break(m.id, false);
  else raise exception 'Unknown action';
  end if;
  return json_build_object('name', m.display_name, 'action', p_action, 'at', now());
end $$;

-- ---------- Late alerts (run every few minutes by pg_cron) ----------
create or replace function public.rs_late_alerts() returns integer
language plpgsql security definer set search_path = public as $$
declare s record; n integer := 0;
begin
  for s in
    select sh.*, m.display_name, b.timezone from rs_shifts sh
      join rs_businesses b on b.id = sh.business_id
      join rs_members m on m.id = sh.member_id
     where sh.published_at is not null and sh.late_alerted_at is null
       and coalesce(b.settings->>'late_alerts', 'true') = 'true'
       and sh.start_at < now() - make_interval(mins => coalesce((b.settings->>'late_alert_min')::int, 10))
       and sh.start_at > now() - interval '6 hours' and sh.end_at > now()
       and not exists (select 1 from rs_timesheets t where t.shift_id = sh.id or (t.member_id = sh.member_id and t.clock_out is null))
       and not exists (select 1 from rs_leave_requests l where l.member_id = sh.member_id and l.status = 'approved'
                        and (sh.start_at at time zone b.timezone)::date between l.start_date and l.end_date)
  loop
    perform rs_notify_managers(s.business_id, s.location_id, 'Late: ' || s.display_name,
      'Due at ' || to_char(s.start_at at time zone s.timezone, 'HH12:MIam') || ' and not clocked in', '/today');
    perform rs_notify(s.business_id, s.member_id, 'late', 'You haven''t clocked in',
      'Your shift started at ' || to_char(s.start_at at time zone s.timezone, 'HH12:MIam'), '/me');
    update rs_shifts set late_alerted_at = now() where id = s.id;
    n := n + 1;
  end loop;
  return n;
end $$;

-- ---------- Grants ----------
revoke execute on function public.rs_do_clock_in(uuid,uuid,uuid,double precision,double precision,text,boolean),
  public.rs_do_break(uuid,boolean), public.rs_do_clock_out(uuid,double precision,double precision,text,text,boolean),
  public.rs_kiosk_device(text), public.rs_kiosk_find(rs_kiosk_devices,text), public.rs_late_alerts()
  from public, anon, authenticated;
revoke execute on function public.rs_break_problem(uuid,numeric,integer,text), public.rs_set_pin(uuid,text), public.rs_has_pins(uuid),
  public.rs_create_kiosk(uuid,text), public.rs_clock_in(uuid,double precision,double precision,uuid,uuid),
  public.rs_break(uuid,boolean), public.rs_clock_out(uuid,double precision,double precision,text,text) from public, anon;
grant execute on function public.rs_break_problem(uuid,numeric,integer,text), public.rs_set_pin(uuid,text), public.rs_has_pins(uuid),
  public.rs_create_kiosk(uuid,text), public.rs_clock_in(uuid,double precision,double precision,uuid,uuid),
  public.rs_break(uuid,boolean), public.rs_clock_out(uuid,double precision,double precision,text,text) to authenticated;
-- The kiosk runs without a signed-in user and authenticates with its device token
revoke execute on function public.rs_kiosk_info(text), public.rs_kiosk_identify(text,text), public.rs_kiosk_punch(text,text,text,text) from public;
grant execute on function public.rs_kiosk_info(text), public.rs_kiosk_identify(text,text), public.rs_kiosk_punch(text,text,text,text) to anon, authenticated;
revoke all on public.rs_member_pins, public.rs_kiosk_devices, public.rs_kiosk_photos from anon;

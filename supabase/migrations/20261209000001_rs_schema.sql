-- Matside (rostering app) - Phase 1 schema
-- All objects are prefixed rs_ so they sit safely beside other apps in this project.

create extension if not exists pgcrypto;

-- ---------- Tables ----------

create table public.rs_platform_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table public.rs_businesses (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  abn text,
  timezone text not null default 'Australia/Sydney',
  week_start smallint not null default 1 check (week_start between 0 and 6), -- 0 Sun, 1 Mon
  pay_period text not null default 'weekly' check (pay_period in ('weekly','fortnightly','monthly')),
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);

create table public.rs_locations (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.rs_businesses(id) on delete cascade,
  name text not null,
  address text,
  timezone text,
  lat double precision,
  lng double precision,
  geofence_m integer check (geofence_m is null or geofence_m between 20 and 5000),
  archived boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.rs_areas (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.rs_businesses(id) on delete cascade,
  location_id uuid not null references public.rs_locations(id) on delete cascade,
  name text not null,
  colour text not null default '#2563eb',
  cost_centre text,
  sort_order integer not null default 0,
  archived boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.rs_members (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.rs_businesses(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  display_name text not null,
  role text not null default 'employee'
    check (role in ('system_admin','location_manager','supervisor','employee','advisor')),
  employment_type text not null default 'casual'
    check (employment_type in ('full_time','part_time','casual','contractor','volunteer')),
  job_title text,
  can_see_pay boolean not null default false,
  status text not null default 'active' check (status in ('invited','active','archived')),
  created_at timestamptz not null default now(),
  unique (business_id, user_id)
);

-- Contact details: visible to self and managers only
create table public.rs_member_private (
  member_id uuid primary key references public.rs_members(id) on delete cascade,
  business_id uuid not null references public.rs_businesses(id) on delete cascade,
  email text,
  phone text,
  dob date,
  emergency_name text,
  emergency_phone text
);
create unique index rs_member_private_email on public.rs_member_private (business_id, lower(email)) where email is not null;

-- Pay: visible to self and people with the sensitive-data permission
create table public.rs_member_pay (
  member_id uuid primary key references public.rs_members(id) on delete cascade,
  business_id uuid not null references public.rs_businesses(id) on delete cascade,
  base_rate numeric(10,2) not null default 0 check (base_rate >= 0),
  updated_at timestamptz not null default now()
);

create table public.rs_member_locations (
  member_id uuid not null references public.rs_members(id) on delete cascade,
  location_id uuid not null references public.rs_locations(id) on delete cascade,
  primary key (member_id, location_id)
);

create table public.rs_member_areas (
  member_id uuid not null references public.rs_members(id) on delete cascade,
  area_id uuid not null references public.rs_areas(id) on delete cascade,
  primary key (member_id, area_id)
);

create table public.rs_shifts (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.rs_businesses(id) on delete cascade,
  location_id uuid not null references public.rs_locations(id) on delete cascade,
  area_id uuid not null references public.rs_areas(id) on delete cascade,
  member_id uuid references public.rs_members(id) on delete set null, -- null = open shift
  start_at timestamptz not null,
  end_at timestamptz not null,          -- for "until required" this is the estimated finish
  until_required boolean not null default false,
  break_minutes integer not null default 0 check (break_minutes between 0 and 600),
  notes text,
  published_at timestamptz,             -- null = never published (draft)
  has_unpublished_changes boolean not null default true,
  confirmed_at timestamptz,             -- staff confirmed they have seen it
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_at > start_at)
);
create index rs_shifts_range on public.rs_shifts (business_id, start_at);
create index rs_shifts_member on public.rs_shifts (member_id, start_at);

create table public.rs_timesheets (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.rs_businesses(id) on delete cascade,
  member_id uuid not null references public.rs_members(id) on delete cascade,
  shift_id uuid references public.rs_shifts(id) on delete set null,
  location_id uuid not null references public.rs_locations(id),
  area_id uuid references public.rs_areas(id),
  clock_in timestamptz not null,
  clock_out timestamptz,
  break_minutes integer not null default 0 check (break_minutes >= 0),
  in_lat double precision, in_lng double precision,
  out_lat double precision, out_lng double precision,
  source text not null default 'app' check (source in ('app','manual','kiosk')),
  status text not null default 'open' check (status in ('open','pending','approved','rejected')),
  notes text,
  edit_reason text,
  approved_by uuid references auth.users(id),
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (clock_out is null or clock_out > clock_in)
);
create index rs_timesheets_range on public.rs_timesheets (business_id, clock_in);
create unique index rs_timesheets_one_open on public.rs_timesheets (member_id) where clock_out is null;

create table public.rs_timesheet_breaks (
  id uuid primary key default gen_random_uuid(),
  timesheet_id uuid not null references public.rs_timesheets(id) on delete cascade,
  start_at timestamptz not null,
  end_at timestamptz,
  check (end_at is null or end_at > start_at)
);

create table public.rs_notifications (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.rs_businesses(id) on delete cascade,
  member_id uuid not null references public.rs_members(id) on delete cascade,
  kind text not null,
  title text not null,
  body text,
  link text,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index rs_notifications_member on public.rs_notifications (member_id, created_at desc);

create table public.rs_audit (
  id bigint generated always as identity primary key,
  business_id uuid,
  actor uuid,
  table_name text not null,
  record_id uuid,
  action text not null,
  before jsonb,
  after jsonb,
  reason text,
  at timestamptz not null default now()
);
create index rs_audit_business on public.rs_audit (business_id, at desc);

-- ---------- Helper functions (security definer, used by RLS) ----------

create or replace function public.rs_is_super() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from rs_platform_admins where user_id = auth.uid());
$$;

create or replace function public.rs_my_member(b uuid) returns public.rs_members
language sql stable security definer set search_path = public as $$
  select * from rs_members where business_id = b and user_id = auth.uid() and status <> 'archived' limit 1;
$$;

create or replace function public.rs_role(b uuid) returns text
language sql stable security definer set search_path = public as $$
  select case when rs_is_super() then 'super_admin'
    else (select role from rs_members where business_id = b and user_id = auth.uid() and status <> 'archived' limit 1) end;
$$;

create or replace function public.rs_in_business(b uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select rs_role(b) is not null;
$$;

create or replace function public.rs_is_admin(b uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(rs_role(b) in ('super_admin','system_admin'), false);
$$;

create or replace function public.rs_can_see_pay(b uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select rs_is_admin(b) or exists (
    select 1 from rs_members where business_id = b and user_id = auth.uid()
      and status <> 'archived' and (role = 'advisor' or can_see_pay));
$$;

create or replace function public.rs_manages_location(loc uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from rs_locations l where l.id = loc and (
      rs_is_admin(l.business_id) or exists (
        select 1 from rs_members m join rs_member_locations ml on ml.member_id = m.id
        where m.business_id = l.business_id and m.user_id = auth.uid() and m.status <> 'archived'
          and m.role = 'location_manager' and ml.location_id = loc)));
$$;

create or replace function public.rs_manages_area(a uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from rs_areas ar where ar.id = a and (
      rs_manages_location(ar.location_id) or exists (
        select 1 from rs_members m join rs_member_areas ma on ma.member_id = m.id
        where m.business_id = ar.business_id and m.user_id = auth.uid() and m.status <> 'archived'
          and m.role = 'supervisor' and ma.area_id = a)));
$$;

-- Can manage this member (for HR edits): admins; location managers for staff at their locations
create or replace function public.rs_manages_member(mid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from rs_members t where t.id = mid and (
      rs_is_admin(t.business_id) or (
        rs_role(t.business_id) = 'location_manager'
        and t.role in ('employee','supervisor')
        and (not exists (select 1 from rs_member_locations where member_id = t.id)
             or exists (select 1 from rs_member_locations ml where ml.member_id = t.id and rs_manages_location(ml.location_id))))));
$$;

create or replace function public.rs_is_manager(b uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(rs_role(b) in ('super_admin','system_admin','location_manager','supervisor'), false);
$$;

-- ---------- Row-level security ----------

alter table public.rs_platform_admins enable row level security;
alter table public.rs_businesses enable row level security;
alter table public.rs_locations enable row level security;
alter table public.rs_areas enable row level security;
alter table public.rs_members enable row level security;
alter table public.rs_member_private enable row level security;
alter table public.rs_member_pay enable row level security;
alter table public.rs_member_locations enable row level security;
alter table public.rs_member_areas enable row level security;
alter table public.rs_shifts enable row level security;
alter table public.rs_timesheets enable row level security;
alter table public.rs_timesheet_breaks enable row level security;
alter table public.rs_notifications enable row level security;
alter table public.rs_audit enable row level security;

create policy rs_pa_self on public.rs_platform_admins for select using (user_id = auth.uid());

create policy rs_biz_select on public.rs_businesses for select using (rs_in_business(id));
create policy rs_biz_update on public.rs_businesses for update using (rs_is_admin(id)) with check (rs_is_admin(id));
create policy rs_biz_delete on public.rs_businesses for delete using (rs_is_super());

create policy rs_loc_select on public.rs_locations for select using (rs_in_business(business_id));
create policy rs_loc_insert on public.rs_locations for insert with check (rs_is_admin(business_id));
create policy rs_loc_update on public.rs_locations for update using (rs_manages_location(id)) with check (rs_manages_location(id));
create policy rs_loc_delete on public.rs_locations for delete using (rs_is_admin(business_id));

create policy rs_area_select on public.rs_areas for select using (rs_in_business(business_id));
create policy rs_area_insert on public.rs_areas for insert with check (rs_manages_location(location_id));
create policy rs_area_update on public.rs_areas for update using (rs_manages_location(location_id)) with check (rs_manages_location(location_id));
create policy rs_area_delete on public.rs_areas for delete using (rs_manages_location(location_id));

create policy rs_mem_select on public.rs_members for select using (rs_in_business(business_id));
create policy rs_mem_insert on public.rs_members for insert with check (
  rs_is_admin(business_id) or (rs_role(business_id) = 'location_manager' and role in ('employee','supervisor') and not can_see_pay));
create policy rs_mem_update on public.rs_members for update using (rs_manages_member(id)) with check (
  rs_is_admin(business_id) or (rs_role(business_id) = 'location_manager' and role in ('employee','supervisor') and not can_see_pay));
create policy rs_mem_delete on public.rs_members for delete using (rs_is_admin(business_id));

create policy rs_priv_select on public.rs_member_private for select using (
  exists (select 1 from rs_members m where m.id = member_id and m.user_id = auth.uid())
  or rs_is_manager(business_id) or rs_role(business_id) = 'advisor');
create policy rs_priv_insert on public.rs_member_private for insert with check (rs_manages_member(member_id));
create policy rs_priv_update on public.rs_member_private for update using (
  rs_manages_member(member_id) or exists (select 1 from rs_members m where m.id = member_id and m.user_id = auth.uid()));

create policy rs_pay_select on public.rs_member_pay for select using (
  rs_can_see_pay(business_id) or exists (select 1 from rs_members m where m.id = member_id and m.user_id = auth.uid()));
create policy rs_pay_write on public.rs_member_pay for all using (rs_is_admin(business_id) or (rs_can_see_pay(business_id) and rs_manages_member(member_id)))
  with check (rs_is_admin(business_id) or (rs_can_see_pay(business_id) and rs_manages_member(member_id)));

create policy rs_ml_select on public.rs_member_locations for select using (
  exists (select 1 from rs_members m where m.id = member_id and rs_in_business(m.business_id)));
create policy rs_ml_write on public.rs_member_locations for all using (rs_manages_member(member_id) and rs_manages_location(location_id))
  with check (rs_manages_member(member_id) and rs_manages_location(location_id));

create policy rs_ma_select on public.rs_member_areas for select using (
  exists (select 1 from rs_members m where m.id = member_id and rs_in_business(m.business_id)));
create policy rs_ma_write on public.rs_member_areas for all using (rs_manages_member(member_id) and rs_manages_area(area_id))
  with check (rs_manages_member(member_id) and rs_manages_area(area_id));

-- Shifts: managers see everything in their scope; advisors see all; staff see their own published shifts
-- and published open shifts at their locations.
create policy rs_shift_select on public.rs_shifts for select using (
  rs_manages_area(area_id)
  or rs_role(business_id) = 'advisor'
  or (published_at is not null and member_id = (rs_my_member(business_id)).id)
  or (published_at is not null and member_id is null and exists (
        select 1 from rs_member_locations ml where ml.member_id = (rs_my_member(business_id)).id and ml.location_id = rs_shifts.location_id)));
create policy rs_shift_insert on public.rs_shifts for insert with check (rs_manages_area(area_id));
create policy rs_shift_update on public.rs_shifts for update using (rs_manages_area(area_id)) with check (rs_manages_area(area_id));
create policy rs_shift_delete on public.rs_shifts for delete using (rs_manages_area(area_id));

create policy rs_ts_select on public.rs_timesheets for select using (
  member_id = (rs_my_member(business_id)).id
  or rs_role(business_id) = 'advisor'
  or (area_id is not null and rs_manages_area(area_id))
  or rs_manages_location(location_id));
create policy rs_ts_insert on public.rs_timesheets for insert with check (
  (area_id is not null and rs_manages_area(area_id)) or rs_manages_location(location_id));
create policy rs_ts_update on public.rs_timesheets for update using (
  (area_id is not null and rs_manages_area(area_id)) or rs_manages_location(location_id))
  with check ((area_id is not null and rs_manages_area(area_id)) or rs_manages_location(location_id));
create policy rs_ts_delete on public.rs_timesheets for delete using (rs_is_admin(business_id));

create policy rs_tb_select on public.rs_timesheet_breaks for select using (
  exists (select 1 from rs_timesheets t where t.id = timesheet_id));
create policy rs_tb_write on public.rs_timesheet_breaks for all using (
  exists (select 1 from rs_timesheets t where t.id = timesheet_id and ((t.area_id is not null and rs_manages_area(t.area_id)) or rs_manages_location(t.location_id))))
  with check (exists (select 1 from rs_timesheets t where t.id = timesheet_id and ((t.area_id is not null and rs_manages_area(t.area_id)) or rs_manages_location(t.location_id))));

create policy rs_notif_select on public.rs_notifications for select using (
  exists (select 1 from rs_members m where m.id = member_id and m.user_id = auth.uid()));
create policy rs_notif_update on public.rs_notifications for update using (
  exists (select 1 from rs_members m where m.id = member_id and m.user_id = auth.uid()));

create policy rs_audit_select on public.rs_audit for select using (
  rs_is_admin(business_id) or rs_role(business_id) = 'advisor');

-- ---------- Triggers ----------

create or replace function public.rs_touch() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;

create trigger rs_shifts_touch before update on public.rs_shifts for each row execute function public.rs_touch();
create trigger rs_timesheets_touch before update on public.rs_timesheets for each row execute function public.rs_touch();

-- Any edit to a published shift marks it as changed and clears the staff confirmation
create or replace function public.rs_shift_changed() returns trigger language plpgsql as $$
begin
  if (new.start_at, new.end_at, new.member_id, new.area_id, new.break_minutes, new.until_required, coalesce(new.notes,''))
     is distinct from (old.start_at, old.end_at, old.member_id, old.area_id, old.break_minutes, old.until_required, coalesce(old.notes,''))
     and new.published_at is not distinct from old.published_at then
    new.has_unpublished_changes := true;
    new.confirmed_at := null;
  end if;
  return new;
end $$;
create trigger rs_shifts_changed before update on public.rs_shifts for each row execute function public.rs_shift_changed();

-- Keep area/location consistent on shifts
create or replace function public.rs_shift_area_check() returns trigger language plpgsql as $$
declare a rs_areas;
begin
  select * into a from rs_areas where id = new.area_id;
  if a.id is null or a.business_id <> new.business_id then raise exception 'Area does not belong to this business'; end if;
  new.location_id := a.location_id;
  if new.member_id is not null and not exists (select 1 from rs_members where id = new.member_id and business_id = new.business_id) then
    raise exception 'Staff member does not belong to this business';
  end if;
  return new;
end $$;
create trigger rs_shifts_area before insert or update on public.rs_shifts for each row execute function public.rs_shift_area_check();

-- Timesheet edits by managers need a reason once the timesheet is complete; approved timesheets are locked
create or replace function public.rs_timesheet_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' then
    if old.status = 'approved' and new.status = 'approved'
       and (new.clock_in, new.clock_out, new.break_minutes) is distinct from (old.clock_in, old.clock_out, old.break_minutes) then
      raise exception 'Unapprove this timesheet before editing it';
    end if;
    if old.clock_out is not null
       and (new.clock_in, new.clock_out, new.break_minutes) is distinct from (old.clock_in, old.clock_out, old.break_minutes)
       and coalesce(btrim(new.edit_reason),'') = '' then
      raise exception 'A reason is required when editing a timesheet';
    end if;
    if new.status = 'approved' and old.status <> 'approved' then
      if new.clock_out is null then raise exception 'Cannot approve a timesheet that is still open'; end if;
      new.approved_by := auth.uid(); new.approved_at := now();
    elsif new.status <> 'approved' then
      new.approved_by := null; new.approved_at := null;
    end if;
  else
    if new.source = 'manual' and coalesce(btrim(new.edit_reason),'') = '' then
      raise exception 'A reason is required for manual timesheets';
    end if;
  end if;
  if new.clock_out is not null and new.status = 'open' then new.status := 'pending'; end if;
  return new;
end $$;
create trigger rs_timesheets_guard before insert or update on public.rs_timesheets for each row execute function public.rs_timesheet_guard();

-- Audit log
create or replace function public.rs_audit_row() returns trigger
language plpgsql security definer set search_path = public as $$
declare biz uuid; rid uuid; rsn text;
begin
  if tg_op = 'DELETE' then
    biz := (to_jsonb(old)->>'business_id')::uuid; rid := coalesce((to_jsonb(old)->>'id')::uuid, (to_jsonb(old)->>'member_id')::uuid);
  else
    biz := (to_jsonb(new)->>'business_id')::uuid; rid := coalesce((to_jsonb(new)->>'id')::uuid, (to_jsonb(new)->>'member_id')::uuid);
    rsn := to_jsonb(new)->>'edit_reason';
  end if;
  insert into rs_audit (business_id, actor, table_name, record_id, action, before, after, reason)
  values (biz, auth.uid(), tg_table_name, rid, lower(tg_op),
          case when tg_op <> 'INSERT' then to_jsonb(old) end,
          case when tg_op <> 'DELETE' then to_jsonb(new) end, rsn);
  return null;
end $$;

create trigger rs_audit_shifts after insert or update or delete on public.rs_shifts for each row execute function public.rs_audit_row();
create trigger rs_audit_timesheets after insert or update or delete on public.rs_timesheets for each row execute function public.rs_audit_row();
create trigger rs_audit_members after insert or update or delete on public.rs_members for each row execute function public.rs_audit_row();
create trigger rs_audit_pay after insert or update or delete on public.rs_member_pay for each row execute function public.rs_audit_row();
create trigger rs_audit_locations after insert or update or delete on public.rs_locations for each row execute function public.rs_audit_row();
create trigger rs_audit_areas after insert or update or delete on public.rs_areas for each row execute function public.rs_audit_row();

-- ---------- RPCs ----------

-- Create a business; the caller becomes its System Administrator
create or replace function public.rs_create_business(p_name text, p_timezone text default 'Australia/Sydney', p_display_name text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare b uuid; m uuid; em text;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  if coalesce(btrim(p_name),'') = '' then raise exception 'Business name is required'; end if;
  select email into em from auth.users where id = auth.uid();
  insert into rs_businesses (name, timezone, created_by) values (btrim(p_name), coalesce(p_timezone,'Australia/Sydney'), auth.uid()) returning id into b;
  insert into rs_members (business_id, user_id, display_name, role, employment_type, can_see_pay, status)
    values (b, auth.uid(), coalesce(nullif(btrim(p_display_name),''), split_part(em,'@',1)), 'system_admin', 'full_time', true, 'active') returning id into m;
  insert into rs_member_private (member_id, business_id, email) values (m, b, em);
  insert into rs_member_pay (member_id, business_id) values (m, b);
  return b;
end $$;

-- Link any pending invites that match the signed-in user's email
create or replace function public.rs_claim_invites() returns integer
language plpgsql security definer set search_path = public as $$
declare em text; n integer;
begin
  if auth.uid() is null then return 0; end if;
  select lower(email) into em from auth.users where id = auth.uid();
  update rs_members m set user_id = auth.uid(), status = 'active'
    from rs_member_private p
   where p.member_id = m.id and lower(p.email) = em and m.user_id is null and m.status = 'invited'
     and not exists (select 1 from rs_members x where x.business_id = m.business_id and x.user_id = auth.uid());
  get diagnostics n = row_count;
  return n;
end $$;

-- Distance in metres between two points
create or replace function public.rs_distance_m(lat1 double precision, lng1 double precision, lat2 double precision, lng2 double precision)
returns double precision language sql immutable as $$
  select 2 * 6371000 * asin(sqrt(
    power(sin(radians(lat2 - lat1) / 2), 2) +
    cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2)));
$$;

create or replace function public.rs_check_geofence(loc uuid, p_lat double precision, p_lng double precision)
returns void language plpgsql stable security definer set search_path = public as $$
declare l rs_locations;
begin
  select * into l from rs_locations where id = loc;
  if l.lat is null or l.lng is null or l.geofence_m is null then return; end if;
  if p_lat is null or p_lng is null then raise exception 'Location access is needed to clock in at %', l.name; end if;
  if rs_distance_m(l.lat, l.lng, p_lat, p_lng) > l.geofence_m then
    raise exception 'You need to be at % to clock in or out (you are about % m away)', l.name, round(rs_distance_m(l.lat, l.lng, p_lat, p_lng));
  end if;
end $$;

-- Clock in. Matches the nearest published shift for today; otherwise needs a location (unscheduled work).
create or replace function public.rs_clock_in(p_business uuid, p_lat double precision default null, p_lng double precision default null,
  p_shift uuid default null, p_location uuid default null)
returns public.rs_timesheets language plpgsql security definer set search_path = public as $$
declare me rs_members; s rs_shifts; loc uuid; ar uuid; t rs_timesheets;
begin
  me := rs_my_member(p_business);
  if me.id is null then raise exception 'You are not a member of this business'; end if;
  if exists (select 1 from rs_timesheets where member_id = me.id and clock_out is null) then
    raise exception 'You are already clocked in';
  end if;
  if p_shift is not null then
    select * into s from rs_shifts where id = p_shift and member_id = me.id and published_at is not null;
    if s.id is null then raise exception 'Shift not found'; end if;
  else
    select * into s from rs_shifts sh
     where sh.member_id = me.id and sh.published_at is not null
       and sh.start_at between now() - interval '12 hours' and now() + interval '2 hours'
       and sh.end_at > now() - interval '1 hour'
       and not exists (select 1 from rs_timesheets x where x.shift_id = sh.id)
     order by abs(extract(epoch from sh.start_at - now())) limit 1;
  end if;
  if s.id is not null then loc := s.location_id; ar := s.area_id;
  else
    loc := p_location;
    if loc is null then raise exception 'No rostered shift found now. Choose a location to clock in for unscheduled work.'; end if;
    if not exists (select 1 from rs_locations where id = loc and business_id = p_business) then raise exception 'Unknown location'; end if;
  end if;
  perform rs_check_geofence(loc, p_lat, p_lng);
  insert into rs_timesheets (business_id, member_id, shift_id, location_id, area_id, clock_in, in_lat, in_lng, source, status)
    values (p_business, me.id, s.id, loc, ar, now(), p_lat, p_lng, 'app', 'open') returning * into t;
  return t;
end $$;

create or replace function public.rs_break(p_business uuid, p_start boolean)
returns void language plpgsql security definer set search_path = public as $$
declare me rs_members; t rs_timesheets;
begin
  me := rs_my_member(p_business);
  select * into t from rs_timesheets where member_id = me.id and clock_out is null;
  if t.id is null then raise exception 'You are not clocked in'; end if;
  if p_start then
    if exists (select 1 from rs_timesheet_breaks where timesheet_id = t.id and end_at is null) then raise exception 'You are already on a break'; end if;
    insert into rs_timesheet_breaks (timesheet_id, start_at) values (t.id, now());
  else
    update rs_timesheet_breaks set end_at = now() where timesheet_id = t.id and end_at is null;
    if not found then raise exception 'You are not on a break'; end if;
    update rs_timesheets set break_minutes = (
      select coalesce(round(sum(extract(epoch from (end_at - start_at))) / 60), 0) from rs_timesheet_breaks where timesheet_id = t.id and end_at is not null)
     where id = t.id;
  end if;
end $$;

create or replace function public.rs_clock_out(p_business uuid, p_lat double precision default null, p_lng double precision default null, p_notes text default null)
returns public.rs_timesheets language plpgsql security definer set search_path = public as $$
declare me rs_members; t rs_timesheets;
begin
  me := rs_my_member(p_business);
  select * into t from rs_timesheets where member_id = me.id and clock_out is null;
  if t.id is null then raise exception 'You are not clocked in'; end if;
  perform rs_check_geofence(t.location_id, p_lat, p_lng);
  update rs_timesheet_breaks set end_at = now() where timesheet_id = t.id and end_at is null;
  update rs_timesheets set clock_out = greatest(now(), clock_in + interval '1 minute'), out_lat = p_lat, out_lng = p_lng,
         notes = coalesce(nullif(btrim(p_notes),''), notes),
         break_minutes = (select coalesce(round(sum(extract(epoch from (end_at - start_at))) / 60), 0) from rs_timesheet_breaks where timesheet_id = t.id),
         status = 'pending'
   where id = t.id returning * into t;
  -- "Until required" shifts take their real finish from the clock-out
  update rs_shifts set end_at = t.clock_out where id = t.shift_id and until_required and t.clock_out > start_at;
  return t;
end $$;

-- Manager ends an "until required" shift early (and the open timesheet with it)
create or replace function public.rs_end_shift_now(p_shift uuid)
returns void language plpgsql security definer set search_path = public as $$
declare s rs_shifts;
begin
  select * into s from rs_shifts where id = p_shift;
  if s.id is null or not rs_manages_area(s.area_id) then raise exception 'Not allowed'; end if;
  update rs_shifts set end_at = greatest(now(), start_at + interval '1 minute') where id = s.id;
  update rs_timesheets set clock_out = greatest(now(), clock_in + interval '1 minute'), status = 'pending',
         notes = coalesce(notes || ' ', '') || '(ended by manager)'
   where shift_id = s.id and clock_out is null;
end $$;

-- Publish draft or changed shifts in a range and notify staff
create or replace function public.rs_publish(p_business uuid, p_from timestamptz, p_to timestamptz, p_location uuid default null)
returns integer language plpgsql security definer set search_path = public as $$
declare n integer; r record;
begin
  if not rs_is_manager(p_business) then raise exception 'Not allowed'; end if;
  drop table if exists _pub;
  create temp table _pub on commit drop as
    select s.id, s.member_id, (s.published_at is null) as is_new
      from rs_shifts s
     where s.business_id = p_business and s.start_at >= p_from and s.start_at < p_to
       and s.has_unpublished_changes and (p_location is null or s.location_id = p_location)
       and rs_manages_area(s.area_id);
  update rs_shifts s set published_at = coalesce(s.published_at, now()), has_unpublished_changes = false
    from _pub where _pub.id = s.id;
  get diagnostics n = row_count;
  for r in select member_id, count(*) c, bool_and(is_new) all_new from _pub where member_id is not null group by member_id loop
    insert into rs_notifications (business_id, member_id, kind, title, body, link)
    values (p_business, r.member_id, 'roster',
            case when r.all_new then 'New shifts published' else 'Your roster has changed' end,
            r.c || case when r.c = 1 then ' shift' else ' shifts' end || ' from ' || to_char(p_from at time zone (select timezone from rs_businesses where id = p_business), 'DD Mon'),
            '/me');
  end loop;
  return n;
end $$;

-- Staff confirm they have seen their shifts
create or replace function public.rs_confirm_shifts(p_ids uuid[])
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  update rs_shifts s set confirmed_at = now()
   where s.id = any(p_ids) and s.published_at is not null
     and s.member_id in (select id from rs_members where user_id = auth.uid());
  get diagnostics n = row_count;
  return n;
end $$;

-- RPCs are for signed-in users only (only rs_ functions are touched)
revoke execute on function public.rs_create_business(text,text,text), public.rs_claim_invites(),
  public.rs_clock_in(uuid,double precision,double precision,uuid,uuid), public.rs_clock_out(uuid,double precision,double precision,text),
  public.rs_break(uuid,boolean), public.rs_end_shift_now(uuid), public.rs_publish(uuid,timestamptz,timestamptz,uuid),
  public.rs_confirm_shifts(uuid[]) from public, anon;
grant execute on function public.rs_create_business(text,text,text), public.rs_claim_invites(),
  public.rs_clock_in(uuid,double precision,double precision,uuid,uuid), public.rs_clock_out(uuid,double precision,double precision,text),
  public.rs_break(uuid,boolean), public.rs_end_shift_now(uuid), public.rs_publish(uuid,timestamptz,timestamptz,uuid),
  public.rs_confirm_shifts(uuid[]) to authenticated;

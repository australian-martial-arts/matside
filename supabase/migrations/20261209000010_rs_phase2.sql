-- Phase 2: staff self-service (availability, leave, shift requests, newsfeed)

alter table public.rs_businesses add column if not exists settings jsonb not null default '{}'::jsonb;

create or replace function public.rs_setting(b uuid, k text, dflt text) returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select settings->>k from rs_businesses where id = b), dflt);
$$;

-- Notify admins and the location managers of a location
create or replace function public.rs_notify_managers(b uuid, loc uuid, p_title text, p_body text, p_link text)
returns void language sql security definer set search_path = public as $$
  insert into rs_notifications (business_id, member_id, kind, title, body, link)
  select b, m.id, 'request', p_title, p_body, p_link from rs_members m
   where m.business_id = b and m.user_id is not null and m.status = 'active'
     and (m.role = 'system_admin' or (m.role = 'location_manager' and (loc is null or exists (
          select 1 from rs_member_locations ml where ml.member_id = m.id and ml.location_id = loc))));
$$;

create or replace function public.rs_notify(b uuid, mid uuid, p_kind text, p_title text, p_body text, p_link text)
returns void language sql security definer set search_path = public as $$
  insert into rs_notifications (business_id, member_id, kind, title, body, link) values (b, mid, p_kind, p_title, p_body, p_link);
$$;

-- ---------- Availability ----------
create table public.rs_availability (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.rs_businesses(id) on delete cascade,
  member_id uuid not null references public.rs_members(id) on delete cascade,
  kind text not null default 'unavailable' check (kind in ('unavailable','preferred')),
  weekday smallint check (weekday between 0 and 6),   -- recurring weekly
  on_date date,                                        -- one-off
  start_time time, end_time time,                      -- null = all day
  note text,
  created_at timestamptz not null default now(),
  check ((weekday is null) <> (on_date is null)),
  check ((start_time is null) = (end_time is null))
);
create index rs_availability_member on public.rs_availability (member_id);
alter table public.rs_availability enable row level security;
create policy rs_av_select on public.rs_availability for select using (
  exists (select 1 from rs_members m where m.id = member_id and m.user_id = auth.uid()) or rs_is_manager(business_id));
create policy rs_av_write on public.rs_availability for all using (
  exists (select 1 from rs_members m where m.id = member_id and m.user_id = auth.uid()) or rs_manages_member(member_id))
  with check (exists (select 1 from rs_members m where m.id = member_id and m.user_id = auth.uid() and m.business_id = rs_availability.business_id) or rs_manages_member(member_id));

-- ---------- Leave ----------
create table public.rs_leave_types (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.rs_businesses(id) on delete cascade,
  name text not null,
  paid boolean not null default true,
  accrues_per_hour numeric(8,5) not null default 0,     -- e.g. annual leave 0.07692 (4 weeks a year)
  applies_to text[] not null default '{full_time,part_time}',
  requires_document boolean not null default false,
  allow_negative boolean not null default false,
  archived boolean not null default false,
  sort_order integer not null default 0
);
create table public.rs_leave_balances (
  member_id uuid not null references public.rs_members(id) on delete cascade,
  leave_type_id uuid not null references public.rs_leave_types(id) on delete cascade,
  business_id uuid not null references public.rs_businesses(id) on delete cascade,
  hours numeric(10,4) not null default 0,
  updated_at timestamptz not null default now(),
  primary key (member_id, leave_type_id)
);
create table public.rs_leave_requests (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.rs_businesses(id) on delete cascade,
  member_id uuid not null references public.rs_members(id) on delete cascade,
  leave_type_id uuid not null references public.rs_leave_types(id),
  start_date date not null,
  end_date date not null,
  hours numeric(8,2) not null check (hours >= 0),
  reason text,
  document_path text,
  status text not null default 'pending' check (status in ('pending','approved','declined','cancelled')),
  decided_by uuid references auth.users(id),
  decided_at timestamptz,
  decision_note text,
  created_at timestamptz not null default now(),
  check (end_date >= start_date)
);
create index rs_leave_requests_range on public.rs_leave_requests (business_id, start_date);

alter table public.rs_leave_types enable row level security;
alter table public.rs_leave_balances enable row level security;
alter table public.rs_leave_requests enable row level security;
create policy rs_lt_select on public.rs_leave_types for select using (rs_in_business(business_id));
create policy rs_lt_write on public.rs_leave_types for all using (rs_is_admin(business_id)) with check (rs_is_admin(business_id));
create policy rs_lb_select on public.rs_leave_balances for select using (
  exists (select 1 from rs_members m where m.id = member_id and m.user_id = auth.uid()) or rs_manages_member(member_id) or rs_role(business_id) = 'advisor');
create policy rs_lb_write on public.rs_leave_balances for all using (rs_manages_member(member_id)) with check (rs_manages_member(member_id));
-- Managers see leave for staff they manage; supervisors see approved leave (so they can roster around it)
create policy rs_lr_select on public.rs_leave_requests for select using (
  exists (select 1 from rs_members m where m.id = member_id and m.user_id = auth.uid())
  or rs_manages_member(member_id) or rs_role(business_id) = 'advisor'
  or (status = 'approved' and rs_is_manager(business_id)));

create or replace function public.rs_request_leave(p_type uuid, p_start date, p_end date, p_hours numeric, p_reason text default null, p_document text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare t rs_leave_types; me rs_members; id uuid; loc uuid;
begin
  select * into t from rs_leave_types where rs_leave_types.id = p_type and not archived;
  if t.id is null then raise exception 'Unknown leave type'; end if;
  me := rs_my_member(t.business_id);
  if me.id is null then raise exception 'Not a member of this business'; end if;
  if t.requires_document and coalesce(p_document,'') = '' then raise exception '% needs a supporting document', t.name; end if;
  if p_end < p_start then raise exception 'End date is before start date'; end if;
  insert into rs_leave_requests (business_id, member_id, leave_type_id, start_date, end_date, hours, reason, document_path)
    values (t.business_id, me.id, t.id, p_start, p_end, coalesce(p_hours,0), nullif(btrim(p_reason),''), p_document) returning rs_leave_requests.id into id;
  select location_id into loc from rs_member_locations where member_id = me.id limit 1;
  perform rs_notify_managers(t.business_id, loc, 'Leave request', me.display_name || ': ' || t.name || ', ' || to_char(p_start,'DD Mon') ||
    case when p_end <> p_start then ' to ' || to_char(p_end,'DD Mon') else '' end, '/requests');
  return id;
end $$;

create or replace function public.rs_decide_leave(p_id uuid, p_approve boolean, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare r rs_leave_requests; t rs_leave_types; bal numeric;
begin
  select * into r from rs_leave_requests where id = p_id for update;
  if r.id is null or not rs_manages_member(r.member_id) then raise exception 'Not allowed'; end if;
  if r.status <> 'pending' then raise exception 'This request has already been decided'; end if;
  select * into t from rs_leave_types where id = r.leave_type_id;
  if p_approve and t.paid then
    select hours into bal from rs_leave_balances where member_id = r.member_id and leave_type_id = t.id;
    if not t.allow_negative and coalesce(bal,0) < r.hours then
      raise exception 'Not enough % balance (% hours available)', t.name, round(coalesce(bal,0),2);
    end if;
    insert into rs_leave_balances (member_id, leave_type_id, business_id, hours) values (r.member_id, t.id, r.business_id, -r.hours)
      on conflict (member_id, leave_type_id) do update set hours = rs_leave_balances.hours - r.hours, updated_at = now();
  end if;
  update rs_leave_requests set status = case when p_approve then 'approved' else 'declined' end,
    decided_by = auth.uid(), decided_at = now(), decision_note = nullif(btrim(p_note),'') where id = r.id;
  perform rs_notify(r.business_id, r.member_id, 'leave', 'Leave ' || case when p_approve then 'approved' else 'declined' end,
    t.name || ', ' || to_char(r.start_date,'DD Mon') || coalesce(': ' || nullif(btrim(p_note),''), ''), '/leave');
end $$;

create or replace function public.rs_cancel_leave(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare r rs_leave_requests; t rs_leave_types; mine boolean;
begin
  select * into r from rs_leave_requests where id = p_id for update;
  if r.id is null then raise exception 'Not found'; end if;
  mine := exists (select 1 from rs_members where id = r.member_id and user_id = auth.uid());
  if not (mine or rs_manages_member(r.member_id)) then raise exception 'Not allowed'; end if;
  if r.status not in ('pending','approved') then raise exception 'This request is already closed'; end if;
  if r.status = 'approved' and mine and not rs_manages_member(r.member_id) and r.start_date <= current_date then
    raise exception 'Leave that has started can only be cancelled by a manager';
  end if;
  select * into t from rs_leave_types where id = r.leave_type_id;
  if r.status = 'approved' and t.paid then
    update rs_leave_balances set hours = hours + r.hours, updated_at = now() where member_id = r.member_id and leave_type_id = t.id;
  end if;
  update rs_leave_requests set status = 'cancelled', decided_by = auth.uid(), decided_at = now() where id = r.id;
end $$;

-- Accrue leave when timesheets are approved (and reverse on unapprove)
create or replace function public.rs_leave_accrual() returns trigger
language plpgsql security definer set search_path = public as $$
declare hrs numeric; sign int; et text;
begin
  if new.status = 'approved' and old.status <> 'approved' then sign := 1;
  elsif old.status = 'approved' and new.status <> 'approved' then sign := -1;
  else return new; end if;
  hrs := greatest(0, extract(epoch from (coalesce(new.clock_out, old.clock_out) - new.clock_in)) / 3600 - new.break_minutes / 60.0);
  select employment_type into et from rs_members where id = new.member_id;
  insert into rs_leave_balances (member_id, leave_type_id, business_id, hours)
  select new.member_id, t.id, new.business_id, sign * hrs * t.accrues_per_hour
    from rs_leave_types t where t.business_id = new.business_id and t.accrues_per_hour > 0 and not t.archived and et = any(t.applies_to)
  on conflict (member_id, leave_type_id) do update set hours = rs_leave_balances.hours + excluded.hours, updated_at = now();
  return new;
end $$;
create trigger rs_timesheets_accrual after update of status on public.rs_timesheets for each row execute function public.rs_leave_accrual();

-- Default leave types for every new business
create or replace function public.rs_default_leave_types() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into rs_leave_types (business_id, name, paid, accrues_per_hour, requires_document, sort_order) values
    (new.id, 'Annual leave', true, 0.07692, false, 0),
    (new.id, 'Personal/carer''s leave', true, 0.03846, false, 1),
    (new.id, 'Long service leave', true, 0, false, 2),
    (new.id, 'Unpaid leave', false, 0, false, 3);
  update rs_leave_types set applies_to = '{full_time,part_time,casual,contractor,volunteer}' where business_id = new.id and name = 'Unpaid leave';
  return new;
end $$;
create trigger rs_business_leave_types after insert on public.rs_businesses for each row execute function public.rs_default_leave_types();
insert into public.rs_leave_types (business_id, name, paid, accrues_per_hour, sort_order, applies_to)
select b.id, x.name, x.paid, x.acc, x.ord, x.applies::text[] from public.rs_businesses b,
  (values ('Annual leave', true, 0.07692, 0, '{full_time,part_time}'), ('Personal/carer''s leave', true, 0.03846, 1, '{full_time,part_time}'),
          ('Long service leave', true, 0, 2, '{full_time,part_time}'), ('Unpaid leave', false, 0, 3, '{full_time,part_time,casual,contractor,volunteer}')) x(name, paid, acc, ord, applies)
where not exists (select 1 from public.rs_leave_types t where t.business_id = b.id);

-- ---------- Team roster visibility for staff ----------
drop policy rs_shift_select on public.rs_shifts;
create policy rs_shift_select on public.rs_shifts for select using (
  rs_manages_area(area_id)
  or rs_role(business_id) = 'advisor'
  or (published_at is not null and member_id = (rs_my_member(business_id)).id)
  or (published_at is not null and rs_in_business(business_id)
      and (member_id is null or rs_setting(business_id, 'staff_see_team', 'true') = 'true')
      and (not exists (select 1 from rs_member_locations ml where ml.member_id = (rs_my_member(business_id)).id)
           or exists (select 1 from rs_member_locations ml where ml.member_id = (rs_my_member(business_id)).id and ml.location_id = rs_shifts.location_id))));

-- ---------- Shift requests: claims, offers, giveaways, swaps ----------
create table public.rs_shift_requests (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.rs_businesses(id) on delete cascade,
  shift_id uuid not null references public.rs_shifts(id) on delete cascade,
  kind text not null check (kind in ('claim','offer','giveaway','swap')),
  from_member uuid references public.rs_members(id) on delete cascade,
  to_member uuid references public.rs_members(id) on delete cascade,
  swap_shift_id uuid references public.rs_shifts(id) on delete cascade,
  status text not null check (status in ('awaiting_colleague','awaiting_manager','approved','declined','cancelled','expired')),
  note text,
  decided_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index rs_shift_requests_shift on public.rs_shift_requests (shift_id);
alter table public.rs_shift_requests enable row level security;
create policy rs_sr_select on public.rs_shift_requests for select using (
  from_member = (rs_my_member(business_id)).id or to_member = (rs_my_member(business_id)).id
  or exists (select 1 from rs_shifts s where s.id = shift_id and rs_manages_area(s.area_id))
  or (kind = 'giveaway' and to_member is null and status = 'awaiting_colleague'
      and exists (select 1 from rs_shifts s where s.id = shift_id and s.published_at is not null)
      and rs_in_business(business_id)));

-- Why a member can't take a shift (null = eligible)
create or replace function public.rs_ineligible(mid uuid, sid uuid) returns text
language plpgsql stable security definer set search_path = public as $$
declare s rs_shifts; m rs_members; d date; tz text;
begin
  select * into s from rs_shifts where id = sid;
  select * into m from rs_members where id = mid;
  if m.id is null or m.business_id <> s.business_id or m.status = 'archived' then return 'Not in this business'; end if;
  if exists (select 1 from rs_member_locations where member_id = mid)
     and not exists (select 1 from rs_member_locations where member_id = mid and location_id = s.location_id) then
    return 'Not assigned to this location';
  end if;
  if exists (select 1 from rs_shifts o where o.member_id = mid and o.id <> s.id and o.start_at < s.end_at and o.end_at > s.start_at) then
    return 'Already working at that time';
  end if;
  select timezone into tz from rs_businesses where id = s.business_id;
  d := (s.start_at at time zone tz)::date;
  if exists (select 1 from rs_leave_requests l where l.member_id = mid and l.status = 'approved' and d between l.start_date and l.end_date) then
    return 'On leave that day';
  end if;
  return null;
end $$;

-- Move a shift to a member (or swap two shifts) and tell people, keeping the roster published
create or replace function public.rs_apply_request(r rs_shift_requests)
returns void language plpgsql security definer set search_path = public as $$
declare s rs_shifts; s2 rs_shifts; newm uuid;
begin
  select * into s from rs_shifts where id = r.shift_id for update;
  if r.kind = 'swap' then
    select * into s2 from rs_shifts where id = r.swap_shift_id for update;
    update rs_shifts set member_id = s2.member_id where id = s.id;
    update rs_shifts set member_id = s.member_id where id = s2.id;
    update rs_shifts set has_unpublished_changes = false where id in (s.id, s2.id) and published_at is not null;
    perform rs_notify(r.business_id, s.member_id, 'roster', 'Shift swap approved', 'Your roster has been updated', '/me');
    perform rs_notify(r.business_id, s2.member_id, 'roster', 'Shift swap approved', 'Your roster has been updated', '/me');
  else
    newm := case when r.kind in ('claim','offer') then coalesce(r.to_member, r.from_member) else r.to_member end;
    if newm is null then raise exception 'Nobody has accepted this shift yet'; end if;
    update rs_shifts set member_id = newm where id = s.id;
    update rs_shifts set has_unpublished_changes = false where id = s.id and published_at is not null;
    perform rs_notify(r.business_id, newm, 'roster', 'Shift confirmed', to_char(s.start_at at time zone (select timezone from rs_businesses where id = s.business_id), 'Dy DD Mon HH12:MIam') || ' is now yours', '/me');
    if r.kind = 'giveaway' and r.from_member is not null then
      perform rs_notify(r.business_id, r.from_member, 'roster', 'Shift handed over', 'Your shift has been taken', '/me');
    end if;
  end if;
  update rs_shift_requests set status = 'approved', decided_by = auth.uid(), updated_at = now() where id = r.id;
  update rs_shift_requests set status = 'expired', updated_at = now()
   where shift_id in (s.id, coalesce(s2.id, s.id)) and id <> r.id and status in ('awaiting_colleague','awaiting_manager');
end $$;

-- Staff claim an open shift
create or replace function public.rs_claim_shift(p_shift uuid)
returns text language plpgsql security definer set search_path = public as $$
declare s rs_shifts; me rs_members; why text; r rs_shift_requests;
begin
  select * into s from rs_shifts where id = p_shift;
  if s.id is null or s.published_at is null or s.member_id is not null then raise exception 'This shift is no longer open'; end if;
  me := rs_my_member(s.business_id);
  why := rs_ineligible(me.id, s.id);
  if why is not null then raise exception '%', why; end if;
  if exists (select 1 from rs_shift_requests where shift_id = s.id and from_member = me.id and status in ('awaiting_manager','awaiting_colleague')) then
    raise exception 'You have already asked for this shift';
  end if;
  insert into rs_shift_requests (business_id, shift_id, kind, from_member, status)
    values (s.business_id, s.id, 'claim', me.id, 'awaiting_manager') returning * into r;
  if rs_setting(s.business_id, 'auto_approve_claims', 'false') = 'true' then
    perform rs_apply_request(r); return 'approved';
  end if;
  perform rs_notify_managers(s.business_id, s.location_id, 'Open shift claimed', me.display_name || ' wants a shift on ' ||
    to_char(s.start_at at time zone (select timezone from rs_businesses where id = s.business_id), 'Dy DD Mon'), '/requests');
  return 'requested';
end $$;

-- Manager offers an open shift to people; first to accept gets it
create or replace function public.rs_offer_shift(p_shift uuid, p_members uuid[])
returns integer language plpgsql security definer set search_path = public as $$
declare s rs_shifts; m uuid; n int := 0;
begin
  select * into s from rs_shifts where id = p_shift;
  if s.id is null or not rs_manages_area(s.area_id) then raise exception 'Not allowed'; end if;
  if s.member_id is not null then raise exception 'Only open shifts can be offered'; end if;
  if s.published_at is null then update rs_shifts set published_at = now(), has_unpublished_changes = false where id = s.id; end if;
  foreach m in array p_members loop
    if rs_ineligible(m, s.id) is null and not exists (select 1 from rs_shift_requests where shift_id = s.id and to_member = m and status = 'awaiting_colleague') then
      insert into rs_shift_requests (business_id, shift_id, kind, to_member, status) values (s.business_id, s.id, 'offer', m, 'awaiting_colleague');
      perform rs_notify(s.business_id, m, 'offer', 'Shift offered to you', to_char(s.start_at at time zone (select timezone from rs_businesses where id = s.business_id), 'Dy DD Mon HH12:MIam') || '. First to accept gets it.', '/me');
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;

-- Staff give away their own shift (to someone, or to anyone eligible)
create or replace function public.rs_giveaway_shift(p_shift uuid, p_to uuid default null, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare s rs_shifts; me rs_members;
begin
  select * into s from rs_shifts where id = p_shift;
  me := rs_my_member(s.business_id);
  if s.id is null or s.member_id is distinct from me.id or s.published_at is null then raise exception 'You can only give away your own published shifts'; end if;
  if s.start_at < now() then raise exception 'This shift has already started'; end if;
  if p_to is not null and rs_ineligible(p_to, s.id) is not null then raise exception '%', rs_ineligible(p_to, s.id); end if;
  update rs_shift_requests set status = 'cancelled', updated_at = now() where shift_id = s.id and from_member = me.id and status in ('awaiting_colleague','awaiting_manager');
  insert into rs_shift_requests (business_id, shift_id, kind, from_member, to_member, status, note)
    values (s.business_id, s.id, 'giveaway', me.id, p_to, 'awaiting_colleague', nullif(btrim(p_note),''));
  if p_to is not null then
    perform rs_notify(s.business_id, p_to, 'offer', me.display_name || ' asked you to take a shift',
      to_char(s.start_at at time zone (select timezone from rs_businesses where id = s.business_id), 'Dy DD Mon HH12:MIam'), '/me');
  end if;
end $$;

-- Staff propose swapping their shift for a colleague's
create or replace function public.rs_swap_shift(p_mine uuid, p_theirs uuid, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare a rs_shifts; b rs_shifts; me rs_members;
begin
  select * into a from rs_shifts where id = p_mine;
  select * into b from rs_shifts where id = p_theirs;
  me := rs_my_member(a.business_id);
  if a.id is null or b.id is null or a.member_id is distinct from me.id or b.member_id is null or b.member_id = me.id
     or a.business_id <> b.business_id or a.published_at is null or b.published_at is null then
    raise exception 'Choose one of your shifts and one of a colleague''s';
  end if;
  if a.start_at < now() or b.start_at < now() then raise exception 'Both shifts must be in the future'; end if;
  insert into rs_shift_requests (business_id, shift_id, kind, from_member, to_member, swap_shift_id, status, note)
    values (a.business_id, a.id, 'swap', me.id, b.member_id, b.id, 'awaiting_colleague', nullif(btrim(p_note),''));
  perform rs_notify(a.business_id, b.member_id, 'offer', me.display_name || ' wants to swap shifts', 'Open the app to accept or decline', '/me');
end $$;

-- A colleague accepts or declines
create or replace function public.rs_respond_request(p_id uuid, p_accept boolean)
returns text language plpgsql security definer set search_path = public as $$
declare r rs_shift_requests; me rs_members; s rs_shifts; why text; auto boolean;
begin
  select * into r from rs_shift_requests where id = p_id for update;
  if r.id is null or r.status <> 'awaiting_colleague' then raise exception 'This request is no longer open'; end if;
  me := rs_my_member(r.business_id);
  if not (r.to_member = me.id or (r.to_member is null and r.kind = 'giveaway' and r.from_member <> me.id)) then raise exception 'Not allowed'; end if;
  if not p_accept then
    if r.to_member is null then return 'ignored'; end if;
    update rs_shift_requests set status = 'declined', updated_at = now() where id = r.id;
    if r.from_member is not null then perform rs_notify(r.business_id, r.from_member, 'roster', 'Request declined', me.display_name || ' declined', '/me'); end if;
    return 'declined';
  end if;
  select * into s from rs_shifts where id = r.shift_id;
  if r.kind = 'offer' and s.member_id is not null then
    update rs_shift_requests set status = 'expired', updated_at = now() where id = r.id;
    raise exception 'Sorry, someone else already took this shift';
  end if;
  if r.kind = 'swap' then why := coalesce(rs_ineligible(me.id, r.shift_id), rs_ineligible(r.from_member, r.swap_shift_id));
  else why := rs_ineligible(me.id, r.shift_id); end if;
  -- an ineligibility caused by the swapped shifts overlapping each other is fine
  if why is not null and not (r.kind = 'swap' and why = 'Already working at that time') then raise exception '%', why; end if;
  update rs_shift_requests set to_member = me.id, status = 'awaiting_manager', updated_at = now() where id = r.id returning * into r;
  auto := case r.kind when 'offer' then true
                      when 'swap' then rs_setting(r.business_id, 'auto_approve_swaps', 'false') = 'true'
                      else rs_setting(r.business_id, 'auto_approve_swaps', 'false') = 'true' end;
  if auto then perform rs_apply_request(r); return 'approved'; end if;
  perform rs_notify_managers(r.business_id, s.location_id, 'Shift change needs approval',
    initcap(r.kind) || ' for ' || to_char(s.start_at at time zone (select timezone from rs_businesses where id = s.business_id), 'Dy DD Mon'), '/requests');
  return 'awaiting_manager';
end $$;

create or replace function public.rs_decide_request(p_id uuid, p_approve boolean)
returns void language plpgsql security definer set search_path = public as $$
declare r rs_shift_requests; s rs_shifts; why text;
begin
  select * into r from rs_shift_requests where id = p_id for update;
  select * into s from rs_shifts where id = r.shift_id;
  if r.id is null or not rs_manages_area(s.area_id) then raise exception 'Not allowed'; end if;
  if r.status not in ('awaiting_manager','awaiting_colleague') then raise exception 'This request is already closed'; end if;
  if not p_approve then
    update rs_shift_requests set status = 'declined', decided_by = auth.uid(), updated_at = now() where id = r.id;
    perform rs_notify(r.business_id, coalesce(r.from_member, r.to_member), 'roster', 'Shift request declined', 'Your manager declined the change', '/me');
    if r.from_member is not null and r.to_member is not null then
      perform rs_notify(r.business_id, r.to_member, 'roster', 'Shift request declined', 'Your manager declined the change', '/me');
    end if;
    return;
  end if;
  if r.kind = 'claim' and s.member_id is not null then raise exception 'This shift has already been filled'; end if;
  perform rs_apply_request(r);
end $$;

create or replace function public.rs_cancel_request(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  update rs_shift_requests set status = 'cancelled', updated_at = now()
   where id = p_id and status in ('awaiting_colleague','awaiting_manager')
     and from_member in (select id from rs_members where user_id = auth.uid());
  if not found then raise exception 'Not allowed'; end if;
end $$;

-- ---------- Newsfeed ----------
create table public.rs_posts (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.rs_businesses(id) on delete cascade,
  author_id uuid references public.rs_members(id) on delete set null,
  body text not null check (length(btrim(body)) > 0),
  location_id uuid references public.rs_locations(id) on delete cascade,
  area_id uuid references public.rs_areas(id) on delete cascade,
  audience_role text check (audience_role in ('managers','staff')),
  requires_ack boolean not null default false,
  pinned boolean not null default false,
  created_at timestamptz not null default now()
);
create index rs_posts_business on public.rs_posts (business_id, created_at desc);
create table public.rs_post_reads (
  post_id uuid not null references public.rs_posts(id) on delete cascade,
  member_id uuid not null references public.rs_members(id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (post_id, member_id)
);
alter table public.rs_posts enable row level security;
alter table public.rs_post_reads enable row level security;

create or replace function public.rs_post_visible(p rs_posts) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare me rs_members;
begin
  if rs_is_manager(p.business_id) then return true; end if;
  me := rs_my_member(p.business_id);
  if me.id is null then return false; end if;
  if p.audience_role = 'managers' then return false; end if;
  if p.location_id is not null and exists (select 1 from rs_member_locations where member_id = me.id)
     and not exists (select 1 from rs_member_locations where member_id = me.id and location_id = p.location_id) then return false; end if;
  if p.area_id is not null and not exists (select 1 from rs_member_areas where member_id = me.id and area_id = p.area_id)
     and not exists (select 1 from rs_shifts s where s.member_id = me.id and s.area_id = p.area_id and s.start_at > now() - interval '60 days') then return false; end if;
  return true;
end $$;

create policy rs_post_select on public.rs_posts for select using (rs_post_visible(rs_posts));
create policy rs_post_insert on public.rs_posts for insert with check (rs_is_manager(business_id) and author_id = (rs_my_member(business_id)).id);
create policy rs_post_update on public.rs_posts for update using (rs_is_admin(business_id) or author_id = (rs_my_member(business_id)).id);
create policy rs_post_delete on public.rs_posts for delete using (rs_is_admin(business_id) or author_id = (rs_my_member(business_id)).id);
create policy rs_pr_select on public.rs_post_reads for select using (
  exists (select 1 from rs_members m where m.id = member_id and m.user_id = auth.uid())
  or exists (select 1 from rs_posts p where p.id = post_id and rs_is_manager(p.business_id)));
create policy rs_pr_insert on public.rs_post_reads for insert with check (
  exists (select 1 from rs_members m where m.id = member_id and m.user_id = auth.uid()));

create or replace function public.rs_post_notify() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.requires_ack then
    insert into rs_notifications (business_id, member_id, kind, title, body, link)
    select new.business_id, m.id, 'post', 'Please read: new announcement', left(new.body, 120), '/feed'
      from rs_members m where m.business_id = new.business_id and m.status = 'active' and m.user_id is not null and m.id <> new.author_id
       and (new.location_id is null or not exists (select 1 from rs_member_locations where member_id = m.id)
            or exists (select 1 from rs_member_locations where member_id = m.id and location_id = new.location_id))
       and (new.audience_role is null or (new.audience_role = 'managers' and m.role in ('system_admin','location_manager','supervisor'))
            or (new.audience_role = 'staff'));
  end if;
  return new;
end $$;
create trigger rs_posts_notify after insert on public.rs_posts for each row execute function public.rs_post_notify();

-- ---------- Grants ----------
revoke execute on function public.rs_notify_managers(uuid,uuid,text,text,text), public.rs_notify(uuid,uuid,text,text,text,text),
  public.rs_apply_request(rs_shift_requests), public.rs_leave_accrual(), public.rs_default_leave_types(), public.rs_post_notify()
  from public, anon, authenticated;
revoke execute on function public.rs_setting(uuid,text,text), public.rs_ineligible(uuid,uuid), public.rs_post_visible(rs_posts),
  public.rs_request_leave(uuid,date,date,numeric,text,text), public.rs_decide_leave(uuid,boolean,text), public.rs_cancel_leave(uuid),
  public.rs_claim_shift(uuid), public.rs_offer_shift(uuid,uuid[]), public.rs_giveaway_shift(uuid,uuid,text), public.rs_swap_shift(uuid,uuid,text),
  public.rs_respond_request(uuid,boolean), public.rs_decide_request(uuid,boolean), public.rs_cancel_request(uuid) from public, anon;
grant execute on function public.rs_setting(uuid,text,text), public.rs_ineligible(uuid,uuid), public.rs_post_visible(rs_posts),
  public.rs_request_leave(uuid,date,date,numeric,text,text), public.rs_decide_leave(uuid,boolean,text), public.rs_cancel_leave(uuid),
  public.rs_claim_shift(uuid), public.rs_offer_shift(uuid,uuid[]), public.rs_giveaway_shift(uuid,uuid,text), public.rs_swap_shift(uuid,uuid,text),
  public.rs_respond_request(uuid,boolean), public.rs_decide_request(uuid,boolean), public.rs_cancel_request(uuid) to authenticated;
revoke all on public.rs_availability, public.rs_leave_types, public.rs_leave_balances, public.rs_leave_requests,
  public.rs_shift_requests, public.rs_posts, public.rs_post_reads from anon;

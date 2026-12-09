-- Phase 5: team tools (messaging, task checklists, qualifications, document library)

-- ---------- Messaging ----------
create table public.rs_channels (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.rs_businesses(id) on delete cascade,
  kind text not null check (kind in ('group','direct','location','today')),
  name text,
  location_id uuid references public.rs_locations(id) on delete cascade,
  created_by uuid references public.rs_members(id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index rs_channels_location on public.rs_channels (location_id) where kind = 'location';
create unique index rs_channels_today on public.rs_channels (business_id) where kind = 'today';
create table public.rs_channel_members (
  channel_id uuid not null references public.rs_channels(id) on delete cascade,
  member_id uuid not null references public.rs_members(id) on delete cascade,
  last_read_at timestamptz not null default now(),
  primary key (channel_id, member_id)
);
create table public.rs_messages (
  id uuid primary key default gen_random_uuid(),
  channel_id uuid not null references public.rs_channels(id) on delete cascade,
  business_id uuid not null references public.rs_businesses(id) on delete cascade,
  author_id uuid references public.rs_members(id) on delete set null,
  body text not null check (length(btrim(body)) between 1 and 4000),
  created_at timestamptz not null default now()
);
create index rs_messages_channel on public.rs_messages (channel_id, created_at desc);

create or replace function public.rs_in_channel(cid uuid) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare c rs_channels; me rs_members; tz text;
begin
  select * into c from rs_channels where id = cid;
  if c.id is null then return false; end if;
  me := rs_my_member(c.business_id);
  if me.id is null then return false; end if;
  if c.kind in ('group','direct') then
    return exists (select 1 from rs_channel_members where channel_id = cid and member_id = me.id);
  elsif c.kind = 'location' then
    return rs_is_manager(c.business_id) or not exists (select 1 from rs_member_locations where member_id = me.id)
        or exists (select 1 from rs_member_locations where member_id = me.id and location_id = c.location_id);
  else -- today: managers and anyone rostered today
    select timezone into tz from rs_businesses where id = c.business_id;
    return rs_is_manager(c.business_id) or exists (select 1 from rs_shifts s where s.member_id = me.id and s.published_at is not null
      and (s.start_at at time zone tz)::date = (now() at time zone tz)::date);
  end if;
end $$;

alter table public.rs_channels enable row level security;
alter table public.rs_channel_members enable row level security;
alter table public.rs_messages enable row level security;
create policy rs_ch_select on public.rs_channels for select using (rs_in_channel(id));
create policy rs_ch_update on public.rs_channels for update using (kind = 'group' and (rs_is_manager(business_id) or created_by = (rs_my_member(business_id)).id));
create policy rs_ch_delete on public.rs_channels for delete using (kind = 'group' and (rs_is_admin(business_id) or created_by = (rs_my_member(business_id)).id));
create policy rs_cm_select on public.rs_channel_members for select using (rs_in_channel(channel_id));
create policy rs_cm_update on public.rs_channel_members for update using (exists (select 1 from rs_members m where m.id = member_id and m.user_id = auth.uid()));
create policy rs_msg_select on public.rs_messages for select using (rs_in_channel(channel_id));
create policy rs_msg_insert on public.rs_messages for insert with check (rs_in_channel(channel_id) and author_id = (rs_my_member(business_id)).id);
create policy rs_msg_delete on public.rs_messages for delete using (author_id = (rs_my_member(business_id)).id or rs_is_admin(business_id));

-- Make sure the automatic channels exist, and return the channels I can see
create or replace function public.rs_ensure_channels(p_business uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not rs_in_business(p_business) then raise exception 'Not allowed'; end if;
  insert into rs_channels (business_id, kind, name) values (p_business, 'today', 'Everyone on today') on conflict do nothing;
  insert into rs_channels (business_id, kind, name, location_id)
    select p_business, 'location', l.name || ' team', l.id from rs_locations l where l.business_id = p_business and not l.archived
    on conflict do nothing;
end $$;

create or replace function public.rs_start_direct(p_other uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare o rs_members; me rs_members; cid uuid;
begin
  select * into o from rs_members where id = p_other;
  me := rs_my_member(o.business_id);
  if me.id is null or o.id = me.id then raise exception 'Not allowed'; end if;
  select c.id into cid from rs_channels c where c.kind = 'direct' and c.business_id = o.business_id
    and exists (select 1 from rs_channel_members where channel_id = c.id and member_id = me.id)
    and exists (select 1 from rs_channel_members where channel_id = c.id and member_id = o.id) limit 1;
  if cid is null then
    insert into rs_channels (business_id, kind, created_by) values (o.business_id, 'direct', me.id) returning id into cid;
    insert into rs_channel_members (channel_id, member_id) values (cid, me.id), (cid, o.id);
  end if;
  return cid;
end $$;

create or replace function public.rs_create_group(p_business uuid, p_name text, p_members uuid[]) returns uuid
language plpgsql security definer set search_path = public as $$
declare me rs_members; cid uuid;
begin
  me := rs_my_member(p_business);
  if me.id is null then raise exception 'Not allowed'; end if;
  if coalesce(btrim(p_name),'') = '' then raise exception 'Name the group'; end if;
  insert into rs_channels (business_id, kind, name, created_by) values (p_business, 'group', btrim(p_name), me.id) returning id into cid;
  insert into rs_channel_members (channel_id, member_id)
    select cid, m.id from rs_members m where m.business_id = p_business and (m.id = me.id or m.id = any(p_members)) and m.status <> 'archived'
    on conflict do nothing;
  return cid;
end $$;

create or replace function public.rs_mark_read(p_channel uuid) returns void
language plpgsql security definer set search_path = public as $$
declare c rs_channels; me rs_members;
begin
  select * into c from rs_channels where id = p_channel;
  if not rs_in_channel(p_channel) then return; end if;
  me := rs_my_member(c.business_id);
  insert into rs_channel_members (channel_id, member_id, last_read_at) values (c.id, me.id, now())
    on conflict (channel_id, member_id) do update set last_read_at = now();
end $$;

-- ---------- Tasks and checklists ----------
create table public.rs_task_lists (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.rs_businesses(id) on delete cascade,
  location_id uuid not null references public.rs_locations(id) on delete cascade,
  area_id uuid references public.rs_areas(id) on delete cascade,
  name text not null,
  recurrence text not null default 'daily' check (recurrence in ('daily','weekly','once')),
  weekdays smallint[] not null default '{0,1,2,3,4,5,6}',
  on_date date,
  archived boolean not null default false,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);
create table public.rs_task_items (
  id uuid primary key default gen_random_uuid(),
  list_id uuid not null references public.rs_task_lists(id) on delete cascade,
  title text not null,
  sort_order integer not null default 0
);
create table public.rs_task_done (
  item_id uuid not null references public.rs_task_items(id) on delete cascade,
  on_date date not null,
  business_id uuid not null references public.rs_businesses(id) on delete cascade,
  member_id uuid references public.rs_members(id) on delete set null,
  done_at timestamptz not null default now(),
  primary key (item_id, on_date)
);
alter table public.rs_task_lists enable row level security;
alter table public.rs_task_items enable row level security;
alter table public.rs_task_done enable row level security;
create policy rs_tl_select on public.rs_task_lists for select using (rs_in_business(business_id));
create policy rs_tl_write on public.rs_task_lists for all using (rs_manages_location(location_id)) with check (rs_manages_location(location_id));
create policy rs_ti_select on public.rs_task_items for select using (exists (select 1 from rs_task_lists l where l.id = list_id and rs_in_business(l.business_id)));
create policy rs_ti_write on public.rs_task_items for all using (exists (select 1 from rs_task_lists l where l.id = list_id and rs_manages_location(l.location_id)))
  with check (exists (select 1 from rs_task_lists l where l.id = list_id and rs_manages_location(l.location_id)));
create policy rs_td_select on public.rs_task_done for select using (rs_in_business(business_id));
create policy rs_td_insert on public.rs_task_done for insert with check (rs_in_business(business_id) and member_id = (rs_my_member(business_id)).id);
create policy rs_td_delete on public.rs_task_done for delete using (member_id = (rs_my_member(business_id)).id or rs_is_manager(business_id));

-- ---------- Qualifications ----------
create table public.rs_qual_types (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.rs_businesses(id) on delete cascade,
  name text not null,
  expires boolean not null default true,
  required_area_ids uuid[] not null default '{}',
  remind_days integer not null default 30,
  archived boolean not null default false
);
create table public.rs_member_quals (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.rs_businesses(id) on delete cascade,
  member_id uuid not null references public.rs_members(id) on delete cascade,
  type_id uuid not null references public.rs_qual_types(id) on delete cascade,
  number text,
  issued_on date,
  expires_on date,
  file_path text,
  verified_by uuid references public.rs_members(id) on delete set null,
  verified_at timestamptz,
  alerted text,
  created_at timestamptz not null default now()
);
create index rs_member_quals_member on public.rs_member_quals (member_id);
alter table public.rs_qual_types enable row level security;
alter table public.rs_member_quals enable row level security;
create policy rs_qt_select on public.rs_qual_types for select using (rs_in_business(business_id));
create policy rs_qt_write on public.rs_qual_types for all using (rs_is_admin(business_id)) with check (rs_is_admin(business_id));
create policy rs_mq_select on public.rs_member_quals for select using (
  exists (select 1 from rs_members m where m.id = member_id and m.user_id = auth.uid()) or rs_is_manager(business_id) or rs_role(business_id) = 'advisor');
create policy rs_mq_insert on public.rs_member_quals for insert with check (
  (exists (select 1 from rs_members m where m.id = member_id and m.user_id = auth.uid() and m.business_id = rs_member_quals.business_id) and verified_by is null)
  or rs_manages_member(member_id));
create policy rs_mq_update on public.rs_member_quals for update using (
  rs_manages_member(member_id) or (verified_by is null and exists (select 1 from rs_members m where m.id = member_id and m.user_id = auth.uid())))
  with check (rs_manages_member(member_id) or verified_by is null);
create policy rs_mq_delete on public.rs_member_quals for delete using (
  rs_manages_member(member_id) or (verified_by is null and exists (select 1 from rs_members m where m.id = member_id and m.user_id = auth.uid())));

-- Missing or expired qualifications for working in an area on a date (null = fine)
create or replace function public.rs_missing_quals(mid uuid, aid uuid, d date) returns text
language sql stable security definer set search_path = public as $$
  select string_agg(t.name, ', ' order by t.name) from rs_qual_types t
   where not t.archived and aid = any(t.required_area_ids)
     and not exists (select 1 from rs_member_quals q where q.member_id = mid and q.type_id = t.id
                      and (not t.expires or q.expires_on is null or q.expires_on >= d));
$$;

-- Eligibility now also checks qualifications
create or replace function public.rs_ineligible(mid uuid, sid uuid) returns text
language plpgsql stable security definer set search_path = public as $$
declare s rs_shifts; m rs_members; d date; tz text; miss text;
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
  miss := rs_missing_quals(mid, s.area_id, d);
  if miss is not null then return 'Missing or expired: ' || miss; end if;
  return null;
end $$;

-- Daily reminders for qualifications about to expire
create or replace function public.rs_qual_alerts() returns integer
language plpgsql security definer set search_path = public as $$
declare q record; n integer := 0; stage text;
begin
  for q in
    select mq.*, t.name tname, t.remind_days, m.display_name, b.timezone,
           (select location_id from rs_member_locations where member_id = mq.member_id limit 1) loc
      from rs_member_quals mq join rs_qual_types t on t.id = mq.type_id join rs_members m on m.id = mq.member_id
      join rs_businesses b on b.id = mq.business_id
     where t.expires and mq.expires_on is not null and m.status = 'active'
       and mq.expires_on <= (now() at time zone b.timezone)::date + t.remind_days
  loop
    stage := case when q.expires_on < (now() at time zone q.timezone)::date then 'expired' else 'soon' end;
    if q.alerted is distinct from stage then
      perform rs_notify(q.business_id, q.member_id, 'qual', q.tname || case when stage = 'expired' then ' has expired' else ' expires soon' end,
        'Expiry date ' || to_char(q.expires_on, 'DD Mon YYYY') || '. Upload your renewed certificate in the app.', '/account');
      perform rs_notify_managers(q.business_id, q.loc, q.display_name || ': ' || q.tname || case when stage = 'expired' then ' expired' else ' expiring' end,
        to_char(q.expires_on, 'DD Mon YYYY'), '/qualifications');
      update rs_member_quals set alerted = stage where id = q.id;
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;

-- ---------- Document library ----------
create table public.rs_documents (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.rs_businesses(id) on delete cascade,
  title text not null,
  file_path text not null,
  file_name text,
  location_id uuid references public.rs_locations(id) on delete cascade,
  managers_only boolean not null default false,
  share_new_hires boolean not null default false,
  requires_ack boolean not null default false,
  created_by uuid references public.rs_members(id) on delete set null,
  created_at timestamptz not null default now()
);
create table public.rs_document_acks (
  document_id uuid not null references public.rs_documents(id) on delete cascade,
  member_id uuid not null references public.rs_members(id) on delete cascade,
  acked_at timestamptz not null default now(),
  primary key (document_id, member_id)
);
alter table public.rs_documents enable row level security;
alter table public.rs_document_acks enable row level security;
create policy rs_doc_select on public.rs_documents for select using (
  rs_is_manager(business_id) or rs_role(business_id) = 'advisor' or (rs_in_business(business_id) and not managers_only and (
    location_id is null or not exists (select 1 from rs_member_locations where member_id = (rs_my_member(business_id)).id)
    or exists (select 1 from rs_member_locations where member_id = (rs_my_member(business_id)).id and location_id = rs_documents.location_id))));
create policy rs_doc_write on public.rs_documents for all using (rs_is_manager(business_id)) with check (rs_is_manager(business_id));
create policy rs_dack_select on public.rs_document_acks for select using (
  exists (select 1 from rs_members m where m.id = member_id and m.user_id = auth.uid())
  or exists (select 1 from rs_documents d where d.id = document_id and rs_is_manager(d.business_id)));
create policy rs_dack_insert on public.rs_document_acks for insert with check (exists (select 1 from rs_members m where m.id = member_id and m.user_id = auth.uid()));

-- ---------- Grants and realtime ----------
revoke execute on function public.rs_qual_alerts() from public, anon, authenticated;
revoke execute on function public.rs_in_channel(uuid), public.rs_ensure_channels(uuid), public.rs_start_direct(uuid),
  public.rs_create_group(uuid,text,uuid[]), public.rs_mark_read(uuid), public.rs_missing_quals(uuid,uuid,date) from public, anon;
grant execute on function public.rs_in_channel(uuid), public.rs_ensure_channels(uuid), public.rs_start_direct(uuid),
  public.rs_create_group(uuid,text,uuid[]), public.rs_mark_read(uuid), public.rs_missing_quals(uuid,uuid,date) to authenticated;
revoke all on public.rs_channels, public.rs_channel_members, public.rs_messages, public.rs_task_lists, public.rs_task_items,
  public.rs_task_done, public.rs_qual_types, public.rs_member_quals, public.rs_documents, public.rs_document_acks from anon;
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.rs_messages;
  end if;
end $$;

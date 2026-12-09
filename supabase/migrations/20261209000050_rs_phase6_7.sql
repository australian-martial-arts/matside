-- Phase 6 (sales, forecasting, auto-fill) and Phase 7 (webhooks, calendar feed, daily summary)

-- ---------- Sales and staffing targets ----------
alter table public.rs_areas
  add column if not exists sales_per_staff numeric(10,2),   -- e.g. 200 = one person per $200 of sales in a half hour
  add column if not exists min_staff integer not null default 0;

create table public.rs_sales (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.rs_businesses(id) on delete cascade,
  location_id uuid not null references public.rs_locations(id) on delete cascade,
  area_id uuid references public.rs_areas(id) on delete cascade,
  slot_start timestamptz not null,       -- start of a 30 minute slot
  value numeric(12,2) not null,
  created_at timestamptz not null default now()
);
create unique index rs_sales_slot on public.rs_sales (location_id, coalesce(area_id, '00000000-0000-0000-0000-000000000000'::uuid), slot_start);
alter table public.rs_sales enable row level security;
create policy rs_sales_select on public.rs_sales for select using (rs_is_manager(business_id) or rs_role(business_id) = 'advisor');
create policy rs_sales_write on public.rs_sales for all using (rs_manages_location(location_id)) with check (rs_manages_location(location_id));

-- ---------- Auto-fill open shifts ----------
create or replace function public.rs_unavailable(mid uuid, s timestamptz, e timestamptz, tz text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from rs_availability a
     where a.member_id = mid and a.kind = 'unavailable'
       and (a.on_date = (s at time zone tz)::date or a.weekday = extract(dow from (s at time zone tz))::int)
       and (a.start_time is null or ((s at time zone tz)::time < a.end_time and (e at time zone tz)::time > a.start_time)));
$$;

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
       and not rs_unavailable(m.id, s.start_at, s.end_at, tz)
       and coalesce((select sum(extract(epoch from (x.end_at - x.start_at)) / 3600 - x.break_minutes / 60.0) from rs_shifts x
                      where x.member_id = m.id and x.start_at >= wk_start and x.start_at < wk_start + interval '7 days'), 0)
           + extract(epoch from (s.end_at - s.start_at)) / 3600 <= case when m.employment_type = 'full_time' then 38 else 38 end
     order by
       -- people who said they prefer to work then come first
       exists (select 1 from rs_availability a where a.member_id = m.id and a.kind = 'preferred'
               and (a.on_date = (s.start_at at time zone tz)::date or a.weekday = extract(dow from (s.start_at at time zone tz))::int)) desc,
       -- then spread hours fairly
       coalesce((select sum(extract(epoch from (x.end_at - x.start_at))) from rs_shifts x
                  where x.member_id = m.id and x.start_at >= wk_start and x.start_at < wk_start + interval '7 days'), 0) asc,
       -- then the lower cost
       coalesce(p.base_rate, 0) asc
     limit 1;
    if best is not null then
      update rs_shifts set member_id = best where id = s.id;
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;

-- ---------- Webhooks ----------
create table public.rs_webhooks (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.rs_businesses(id) on delete cascade,
  url text not null check (url ~ '^https://'),
  events text[] not null default '{shift.published,timesheet.approved,leave.approved}',
  secret text not null default encode(extensions.gen_random_bytes(16), 'hex'),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.rs_webhooks enable row level security;
create policy rs_wh_all on public.rs_webhooks for all using (rs_is_admin(business_id)) with check (rs_is_admin(business_id));

create or replace function public.rs_fire_webhooks(b uuid, ev text, payload jsonb) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare w record; body text;
begin
  for w in select * from rs_webhooks where business_id = b and active and ev = any(events) loop
    body := jsonb_build_object('event', ev, 'business_id', b, 'sent_at', now(), 'data', payload)::text;
    perform net.http_post(
      url := w.url,
      body := body::jsonb,
      headers := jsonb_build_object('Content-Type', 'application/json',
                                    'X-Matside-Event', ev,
                                    'X-Matside-Signature', encode(hmac(body, w.secret, 'sha256'), 'hex')));
  end loop;
exception when others then
  -- never let a webhook problem block the roster or payroll
  raise warning 'rs webhook failed: %', sqlerrm;
end $$;

create or replace function public.rs_webhook_trigger() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_table_name = 'rs_shifts' then
    if old.has_unpublished_changes and not new.has_unpublished_changes and new.published_at is not null then
      perform rs_fire_webhooks(new.business_id, 'shift.published', to_jsonb(new));
    end if;
  elsif tg_table_name = 'rs_timesheets' then
    if new.status = 'approved' and old.status <> 'approved' then
      perform rs_fire_webhooks(new.business_id, 'timesheet.approved', to_jsonb(new) - 'in_lat' - 'in_lng' - 'out_lat' - 'out_lng');
    end if;
  elsif tg_table_name = 'rs_leave_requests' then
    if new.status = 'approved' and old.status <> 'approved' then
      perform rs_fire_webhooks(new.business_id, 'leave.approved', to_jsonb(new) - 'reason' - 'document_path');
    end if;
  end if;
  return new;
end $$;
create trigger rs_shifts_webhook after update on public.rs_shifts for each row execute function public.rs_webhook_trigger();
create trigger rs_timesheets_webhook after update on public.rs_timesheets for each row execute function public.rs_webhook_trigger();
create trigger rs_leave_webhook after update on public.rs_leave_requests for each row execute function public.rs_webhook_trigger();

-- ---------- Calendar feed tokens ----------
create table public.rs_calendar_tokens (
  member_id uuid primary key references public.rs_members(id) on delete cascade,
  token text not null unique,
  created_at timestamptz not null default now()
);
alter table public.rs_calendar_tokens enable row level security; -- read only through functions
create or replace function public.rs_calendar_token(p_business uuid, p_reset boolean default false) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare me rs_members; tok text;
begin
  me := rs_my_member(p_business);
  if me.id is null then raise exception 'Not allowed'; end if;
  select token into tok from rs_calendar_tokens where member_id = me.id;
  if tok is null or p_reset then
    tok := encode(gen_random_bytes(18), 'hex');
    insert into rs_calendar_tokens (member_id, token) values (me.id, tok)
      on conflict (member_id) do update set token = excluded.token, created_at = now();
  end if;
  return tok;
end $$;

-- ---------- Daily summary for owners (feature idea 13) ----------
create or replace function public.rs_daily_summary() returns integer
language plpgsql security definer set search_path = public as $$
declare b record; n integer := 0; d date; hrs numeric; late int; noshow int; pend int; lv int;
begin
  for b in select * from rs_businesses where coalesce(settings->>'daily_summary', 'true') = 'true' loop
    d := (now() at time zone b.timezone)::date;
    select coalesce(sum(extract(epoch from (coalesce(clock_out, now()) - clock_in)) / 3600 - break_minutes / 60.0), 0) into hrs
      from rs_timesheets where business_id = b.id and (clock_in at time zone b.timezone)::date = d;
    select count(*) into late from rs_shifts s where s.business_id = b.id and s.late_alerted_at is not null and (s.start_at at time zone b.timezone)::date = d;
    select count(*) into noshow from rs_shifts s where s.business_id = b.id and s.member_id is not null and s.published_at is not null
      and (s.start_at at time zone b.timezone)::date = d and s.end_at < now()
      and not exists (select 1 from rs_timesheets t where t.shift_id = s.id);
    select count(*) into pend from rs_timesheets where business_id = b.id and status = 'pending';
    select count(*) into lv from rs_leave_requests where business_id = b.id and status = 'pending';
    if hrs > 0 or late > 0 or noshow > 0 then
      insert into rs_notifications (business_id, member_id, kind, title, body, link)
      select b.id, m.id, 'summary', 'Today at ' || b.name,
        round(hrs, 1) || ' hours worked · ' || late || ' late · ' || noshow || ' no-shows · ' || pend || ' timesheets and ' || lv || ' leave requests waiting',
        '/reports'
      from rs_members m where m.business_id = b.id and m.role = 'system_admin' and m.status = 'active' and m.user_id is not null;
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;

-- ---------- Grants ----------
revoke execute on function public.rs_fire_webhooks(uuid,text,jsonb), public.rs_webhook_trigger(), public.rs_daily_summary() from public, anon, authenticated;
revoke execute on function public.rs_unavailable(uuid,timestamptz,timestamptz,text), public.rs_autofill(uuid,timestamptz,timestamptz,uuid),
  public.rs_calendar_token(uuid,boolean) from public, anon;
grant execute on function public.rs_unavailable(uuid,timestamptz,timestamptz,text), public.rs_autofill(uuid,timestamptz,timestamptz,uuid),
  public.rs_calendar_token(uuid,boolean) to authenticated;
revoke all on public.rs_sales, public.rs_webhooks, public.rs_calendar_tokens from anon, authenticated;
grant select, insert, update, delete on public.rs_sales, public.rs_webhooks to authenticated;

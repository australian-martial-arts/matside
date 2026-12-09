-- Calendar feed tokens (private table, read only by security-definer functions and the rs-calendar edge function)
create table if not exists public.rs_cal_tokens (
  member_id uuid primary key references public.rs_members(id) on delete cascade,
  token uuid not null unique default gen_random_uuid(),
  created_at timestamptz not null default now());
alter table public.rs_cal_tokens enable row level security;
revoke all on public.rs_cal_tokens from anon, authenticated;

create or replace function public.rs_my_calendar_token(p_business uuid, p_reset boolean default false)
returns uuid language plpgsql security definer set search_path = public as $$
declare mid uuid; t uuid;
begin
  select id into mid from rs_members where business_id = p_business and user_id = auth.uid() and status <> 'archived';
  if mid is null then raise exception 'You are not a member of this business'; end if;
  if p_reset then delete from rs_cal_tokens where member_id = mid; end if;
  insert into rs_cal_tokens (member_id) values (mid) on conflict (member_id) do nothing;
  select token into t from rs_cal_tokens where member_id = mid;
  return t;
end $$;
revoke all on function public.rs_my_calendar_token(uuid, boolean) from public, anon;
grant execute on function public.rs_my_calendar_token(uuid, boolean) to authenticated;

-- Shift reminders (push only; settings.shift_reminders, settings.shift_reminder_min default 60)
alter table public.rs_shifts add column if not exists reminded_at timestamptz;

create or replace function public.rs_shift_time_reset() returns trigger language plpgsql as $$
begin
  if new.start_at is distinct from old.start_at or new.member_id is distinct from old.member_id then
    new.reminded_at := null; new.late_alerted_at := null;
  end if;
  return new;
end $$;
drop trigger if exists rs_shift_time_reset on public.rs_shifts;
create trigger rs_shift_time_reset before update on public.rs_shifts for each row execute function public.rs_shift_time_reset();

create or replace function public.rs_shift_reminders() returns integer
language plpgsql security definer set search_path = public as $$
declare s record; n integer := 0;
begin
  for s in
    select sh.*, b.timezone, coalesce(a.name, 'Shift') area_name, coalesce(l.name, '') loc_name from rs_shifts sh
      join rs_businesses b on b.id = sh.business_id
      join rs_members m on m.id = sh.member_id and m.status <> 'archived'
      left join rs_areas a on a.id = sh.area_id
      left join rs_locations l on l.id = sh.location_id
     where sh.published_at is not null and sh.reminded_at is null and sh.member_id is not null
       and coalesce(b.settings->>'shift_reminders', 'true') = 'true'
       and sh.start_at > now()
       and sh.start_at <= now() + make_interval(mins => coalesce((b.settings->>'shift_reminder_min')::int, 60))
       and not exists (select 1 from rs_leave_requests lr where lr.member_id = sh.member_id and lr.status = 'approved'
                        and (sh.start_at at time zone b.timezone)::date between lr.start_date and lr.end_date)
  loop
    perform rs_notify(s.business_id, s.member_id, 'reminder',
      'Shift at ' || trim(to_char(s.start_at at time zone s.timezone, 'FMHH12:MIam')),
      s.area_name || ' at ' || s.loc_name || ', ' || trim(to_char(s.start_at at time zone s.timezone, 'FMHH12:MIam'))
        || case when s.until_required then ' until required' else ' – ' || trim(to_char(s.end_at at time zone s.timezone, 'FMHH12:MIam')) end,
      '/shift/?id=' || s.id);
    update rs_shifts set reminded_at = now() where id = s.id;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.rs_shift_reminders() from public, anon, authenticated;
-- cron: select cron.schedule('rs-shift-reminders', '*/5 * * * *', 'select public.rs_shift_reminders()');

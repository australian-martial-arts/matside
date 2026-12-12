-- Matside clock-ins/outs are sent to Deputy (rs-deputy push_ts).
-- Switched on per business with settings.deputy_push: 'on' for everyone, or a list of member ids to test with.
create table if not exists rs_deputy_push (
  timesheet_id uuid primary key references rs_timesheets(id) on delete cascade,
  business_id uuid not null,
  deputy_ts_id bigint,
  state text,          -- started | ended | failed | from_deputy
  error text,
  updated_at timestamptz default now()
);
alter table rs_deputy_push enable row level security;
drop policy if exists rs_dp_select on rs_deputy_push;
create policy rs_dp_select on rs_deputy_push for select using (rs_is_manager(business_id));

create or replace function rs_deputy_push_trg() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare mode text;
begin
  -- Rows the Deputy sync adds are already in Deputy; a clock-out of one is checked against Deputy by push_ts
  if tg_op = 'INSERT' and coalesce(new.edit_reason, '') = 'Imported from Deputy' then return null; end if;
  if tg_op = 'UPDATE' and not (old.clock_out is null and new.clock_out is not null) then return null; end if;
  mode := coalesce(rs_setting(new.business_id, 'deputy_push', 'off'), 'off');
  if mode <> 'on' and position(new.member_id::text in mode) = 0 then return null; end if;
  perform rs_deputy_call(jsonb_build_object('action', 'push_ts', 'business', new.business_id, 'timesheet_id', new.id));
  return null;
end $$;

drop trigger if exists rs_ts_deputy_push on rs_timesheets;
create trigger rs_ts_deputy_push after insert or update of clock_out on rs_timesheets
  for each row execute function rs_deputy_push_trg();

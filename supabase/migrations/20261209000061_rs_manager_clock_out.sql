-- Managers can clock someone out (for example after a kiosk clock-in)
create or replace function public.rs_manager_clock_out(p_timesheet uuid) returns public.rs_timesheets
language plpgsql security definer set search_path = public as $$
declare t rs_timesheets;
begin
  select * into t from rs_timesheets where id = p_timesheet;
  if t.id is null or not ((t.area_id is not null and rs_manages_area(t.area_id)) or rs_manages_location(t.location_id)) then raise exception 'Not allowed'; end if;
  if t.clock_out is not null then raise exception 'Already clocked out'; end if;
  t := rs_do_clock_out(t.member_id, null, null, null, null, false);
  update rs_timesheets set notes = coalesce(notes || ' ', '') || '(clocked out by a manager)' where id = t.id returning * into t;
  return t;
end $$;
revoke execute on function public.rs_manager_clock_out(uuid) from public, anon;
grant execute on function public.rs_manager_clock_out(uuid) to authenticated;

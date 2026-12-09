-- Keep internal helpers away from anonymous callers
revoke execute on function public.rs_audit_row(), public.rs_check_geofence(uuid,double precision,double precision) from public, anon, authenticated;
revoke execute on function public.rs_is_super(), public.rs_my_member(uuid), public.rs_role(uuid), public.rs_in_business(uuid),
  public.rs_is_admin(uuid), public.rs_can_see_pay(uuid), public.rs_manages_location(uuid), public.rs_manages_area(uuid),
  public.rs_manages_member(uuid), public.rs_is_manager(uuid) from public, anon;
grant execute on function public.rs_is_super(), public.rs_my_member(uuid), public.rs_role(uuid), public.rs_in_business(uuid),
  public.rs_is_admin(uuid), public.rs_can_see_pay(uuid), public.rs_manages_location(uuid), public.rs_manages_area(uuid),
  public.rs_manages_member(uuid), public.rs_is_manager(uuid) to authenticated;
revoke all on public.rs_platform_admins, public.rs_businesses, public.rs_locations, public.rs_areas, public.rs_members,
  public.rs_member_private, public.rs_member_pay, public.rs_member_locations, public.rs_member_areas, public.rs_shifts,
  public.rs_timesheets, public.rs_timesheet_breaks, public.rs_notifications, public.rs_audit from anon;

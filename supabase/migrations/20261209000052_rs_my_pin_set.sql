create or replace function public.rs_my_pin_set(b uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from rs_member_pins where member_id = (rs_my_member(b)).id);
$$;
revoke execute on function public.rs_my_pin_set(uuid) from public, anon;
grant execute on function public.rs_my_pin_set(uuid) to authenticated;

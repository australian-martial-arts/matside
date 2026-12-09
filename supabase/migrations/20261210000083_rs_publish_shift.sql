-- Publish one shift (confirmed automatically for the person on it) and tell them
create or replace function public.rs_publish_shift(p_shift uuid) returns rs_shifts
language plpgsql security definer set search_path = public as $$
declare s rs_shifts; was_new boolean; tz text;
begin
  select * into s from rs_shifts where id = p_shift;
  if s.id is null then raise exception 'Shift not found'; end if;
  if not (rs_is_manager(s.business_id) and rs_manages_area(s.area_id)) then raise exception 'Not allowed'; end if;
  was_new := s.published_at is null;
  if not s.has_unpublished_changes and not was_new then return s; end if;
  update rs_shifts set published_at = coalesce(published_at, now()), has_unpublished_changes = false,
         confirmed_at = case when member_id is not null then coalesce(confirmed_at, now()) end
   where id = p_shift returning * into s;
  if s.member_id is not null then
    select timezone into tz from rs_businesses where id = s.business_id;
    insert into rs_notifications (business_id, member_id, kind, title, body, link)
    values (s.business_id, s.member_id, 'roster', case when was_new then 'New shift' else 'Your shift has changed' end,
            to_char(s.start_at at time zone tz, 'Dy DD Mon, HH12:MIam') || ' – ' || to_char(s.end_at at time zone tz, 'HH12:MIam'), '/me');
  end if;
  return s;
end $$;
revoke execute on function public.rs_publish_shift(uuid) from public, anon;
grant execute on function public.rs_publish_shift(uuid) to authenticated;

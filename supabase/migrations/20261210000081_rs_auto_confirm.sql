-- Shifts given to someone are confirmed automatically when published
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
  update rs_shifts s set published_at = coalesce(s.published_at, now()), has_unpublished_changes = false,
         confirmed_at = case when s.member_id is not null then coalesce(s.confirmed_at, now()) end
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

update rs_shifts set confirmed_at = coalesce(published_at, now())
 where member_id is not null and published_at is not null and not has_unpublished_changes and confirmed_at is null;

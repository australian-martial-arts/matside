-- Start a shift with an optional area (for "Start in another area") and a comment
create or replace function public.rs_start_shift(p_business uuid, p_lat double precision default null, p_lng double precision default null,
  p_shift uuid default null, p_area uuid default null, p_comment text default null)
returns public.rs_timesheets language plpgsql security definer set search_path = public as $$
declare me rs_members; a rs_areas; t rs_timesheets;
begin
  me := rs_my_member(p_business);
  if me.id is null then raise exception 'You are not a member of this business'; end if;
  if p_area is not null then
    select * into a from rs_areas where id = p_area and business_id = p_business and not archived;
    if a.id is null then raise exception 'Unknown area'; end if;
    t := rs_do_clock_in(me.id, null, a.location_id, p_lat, p_lng, 'app', true);
    update rs_timesheets set area_id = a.id, location_id = a.location_id,
      shift_id = case when shift_id is not null and (select area_id from rs_shifts where id = shift_id) = a.id then shift_id else null end
     where id = t.id returning * into t;
  else
    t := rs_do_clock_in(me.id, p_shift, null, p_lat, p_lng, 'app', true);
  end if;
  if nullif(btrim(p_comment), '') is not null then
    update rs_timesheets set notes = btrim(p_comment) where id = t.id returning * into t;
  end if;
  return t;
end $$;
revoke execute on function public.rs_start_shift(uuid,double precision,double precision,uuid,uuid,text) from public, anon;
grant execute on function public.rs_start_shift(uuid,double precision,double precision,uuid,uuid,text) to authenticated;

-- Live updates for notifications and the roster
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin alter publication supabase_realtime add table public.rs_notifications; exception when duplicate_object then null; end;
    begin alter publication supabase_realtime add table public.rs_shifts; exception when duplicate_object then null; end;
  end if;
end $$;

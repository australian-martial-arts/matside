-- Live "who's on" board
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.rs_timesheets;
  end if;
end $$;

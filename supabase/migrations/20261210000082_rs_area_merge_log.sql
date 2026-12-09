-- Record of area merges (for undoing them if needed)
create table if not exists public.rs_area_merge_log (
  at timestamptz not null default now(), kind text not null, row_id uuid not null, from_area uuid, to_area uuid, note text);
alter table public.rs_area_merge_log enable row level security;
revoke all on public.rs_area_merge_log from anon, authenticated;

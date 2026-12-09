-- Clock-in photos that must show the AMA logo
alter table public.rs_locations add column if not exists photo_logo boolean not null default false;
alter table public.rs_kiosk_photos add column if not exists logo_check text; -- 'pass', 'unchecked', 'review'
create table if not exists public.rs_photo_checks (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.rs_members(id) on delete cascade,
  photo_sha text not null, result text not null, reason text,
  created_at timestamptz not null default now(), used_at timestamptz);
alter table public.rs_photo_checks enable row level security;
revoke all on public.rs_photo_checks from anon, authenticated;
-- rs_save_photo (applied live): for logo locations, uses a server check for the exact photo if one exists;
-- otherwise saves it as 'review' for a manager (or refuses when settings.photo_logo_auto = 'true').

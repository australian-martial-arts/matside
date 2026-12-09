-- Per-location phone clock in/out and clock-in/out photos
alter table public.rs_locations add column if not exists phone_clock_in boolean not null default true;
alter table public.rs_locations add column if not exists phone_clock_out boolean not null default true;
alter table public.rs_locations add column if not exists photo_clock_in boolean not null default false;
alter table public.rs_locations add column if not exists photo_clock_out boolean not null default false;
-- Functions (applied live): rs_save_photo, rs_start_shift_v2(…, p_photo), rs_clock_out_v2(…, p_photo),
-- rs_location_phone_check, rs_clock_out (location check), trigger rs_app_location_guard on rs_timesheets
-- (older app calls refuse where phones are blocked or a photo is needed; v2 sets rs.v2 to pass).

alter table public.rs_timesheet_breaks drop constraint rs_timesheet_breaks_check;
alter table public.rs_timesheet_breaks add constraint rs_timesheet_breaks_check check (end_at is null or end_at >= start_at);

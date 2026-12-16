-- Two-way shifts with Deputy (16 Dec 2026, Tate: "both"). A shift changed in Matside by a person is sent to Deputy once it is
-- published (saved and published there with the same calls AMA OS uses); a shift deleted in Matside is discarded in Deputy.
-- The Deputy sync no longer writes over, or removes, a shift someone changed in Matside after Deputy last changed it: the latest
-- change wins. Changes made by the sync itself (no signed-in person) are never sent back.
-- Switched on per business with settings.deputy_shift_push: 'on' (or 'off').
create table if not exists rs_deputy_shift_push (
  shift_id uuid primary key,
  business_id uuid not null,
  deputy_id bigint,
  state text,            -- draft | queued | pushed | failed | deleting | deleted | failed_delete
  error text,
  changed_at timestamptz not null default now(),   -- when a person last changed it in Matside
  pushed_at timestamptz
);
alter table rs_deputy_shift_push enable row level security;
drop policy if exists rs_dsp_select on rs_deputy_shift_push;
create policy rs_dsp_select on rs_deputy_shift_push for select using (rs_is_manager(business_id));

create or replace function rs_deputy_shift_trg() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare r record; did bigint; mode text; live boolean;
begin
  if auth.uid() is null then return null; end if;            -- the Deputy sync (service role): never sent back
  r := coalesce(new, old);
  mode := coalesce(rs_setting(r.business_id, 'deputy_shift_push', 'off'), 'off');
  if mode <> 'on' then return null; end if;
  if tg_op = 'UPDATE' and (new.start_at, new.end_at, new.member_id, new.area_id, new.location_id, new.break_minutes, coalesce(new.notes, ''), new.published_at, new.has_unpublished_changes)
     is not distinct from (old.start_at, old.end_at, old.member_id, old.area_id, old.location_id, old.break_minutes, coalesce(old.notes, ''), old.published_at, old.has_unpublished_changes)
  then return null; end if;                                    -- reminders, confirmations, alerts: nothing for Deputy
  select deputy_id into did from rs_deputy_map where business_id = r.business_id and kind = 'roster' and local_id = r.id limit 1;
  if tg_op = 'DELETE' then
    if did is null then delete from rs_deputy_shift_push where shift_id = old.id; return null; end if;
    insert into rs_deputy_shift_push (shift_id, business_id, deputy_id, state, changed_at) values (old.id, old.business_id, did, 'deleting', now())
      on conflict (shift_id) do update set state = 'deleting', deputy_id = excluded.deputy_id, error = null, changed_at = now();
    perform rs_deputy_call(jsonb_build_object('action', 'push_shift', 'business', old.business_id, 'shift_id', old.id, 'op', 'delete', 'deputy_id', did));
    return null;
  end if;
  live := new.published_at is not null and not coalesce(new.has_unpublished_changes, false);
  insert into rs_deputy_shift_push (shift_id, business_id, deputy_id, state, changed_at) values (new.id, new.business_id, did, case when live then 'queued' else 'draft' end, now())
    on conflict (shift_id) do update set state = case when live then 'queued' else 'draft' end, deputy_id = coalesce(excluded.deputy_id, rs_deputy_shift_push.deputy_id), error = null, changed_at = now();
  if live then perform rs_deputy_call(jsonb_build_object('action', 'push_shift', 'business', new.business_id, 'shift_id', new.id, 'op', 'save')); end if;
  return null;
end $$;

drop trigger if exists rs_shift_deputy_push on rs_shifts;
create trigger rs_shift_deputy_push after insert or update or delete on rs_shifts
  for each row execute function rs_deputy_shift_trg();

update rs_businesses set settings = coalesce(settings, '{}'::jsonb) || '{"deputy_shift_push":"on"}'::jsonb where id = '259e2b46-6249-4ebf-b0e5-2182791d7b48';

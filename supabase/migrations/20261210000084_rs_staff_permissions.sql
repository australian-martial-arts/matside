-- What each staff member can do. Per-person choices override the business default (settings.perms); unset means allowed.
alter table public.rs_members add column if not exists perms jsonb not null default '{}'::jsonb;

create or replace function public.rs_can(p_member uuid, p_key text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((m.perms ->> p_key)::boolean, (b.settings -> 'perms' ->> p_key)::boolean, true)
    from rs_members m join rs_businesses b on b.id = m.business_id where m.id = p_member;
$$;
grant execute on function public.rs_can(uuid, text) to authenticated;

-- rs_clock_in, rs_start_shift and rs_clock_out check clock_in_phone / clock_out_phone (applied live; see project history).
-- rs_perm_guard trigger on rs_shift_requests, rs_leave_requests and rs_availability checks
-- claim_shifts, swap_shifts, request_leave and set_availability when staff act for themselves.
-- Wording: "give away" is now "offer" in rs_giveaway_shift and rs_perm_guard messages.

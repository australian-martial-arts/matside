import type { Member } from './types';

/** What staff can do for themselves. Unset means allowed. */
export const PERMS = [
  { key: 'clock_in_phone', label: 'Start shifts from their phone', off: 'Tablet only' },
  { key: 'clock_out_phone', label: 'End shifts from their phone', off: 'Tablet only' },
  { key: 'require_on_site', label: 'Must be at the location to clock in or out', off: 'Can be anywhere' },
  { key: 'unscheduled_shifts', label: 'Start shifts they aren\'t rostered for', off: 'Rostered shifts only' },
  { key: 'edit_timesheets', label: 'Edit their timesheets' },
  { key: 'claim_shifts', label: 'Pick up open shifts' },
  { key: 'swap_shifts', label: 'Offer or swap shifts' },
  { key: 'request_leave', label: 'Request leave' },
  { key: 'set_availability', label: 'Change their availability' },
] as const;
export type PermKey = (typeof PERMS)[number]['key'];
export type Perms = Partial<Record<PermKey, boolean>>;

export function can(member: (Member & { perms?: Perms }) | null | undefined, defaults: Perms | undefined, key: PermKey): boolean {
  if (!member) return true;
  const own = member.perms?.[key];
  if (typeof own === 'boolean') return own;
  const d = defaults?.[key];
  return typeof d === 'boolean' ? d : true;
}

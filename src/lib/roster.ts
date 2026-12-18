import type { Member, Shift } from './types';
import { paidHours } from './time';

export const MIN_REST_HOURS = 10;
export const LONG_SHIFT_HOURS = 12;
export const WEEKLY_OVERTIME_HOURS = 38;

export interface Block { start: string; end: string; label: string; kind: 'leave' | 'unavailable' }

export interface ShiftDraft {
  id?: string;
  member_id: string | null;
  area_id: string;
  location_id?: string;
  start_at: string;
  end_at: string;
  break_minutes: number;
  until_required: boolean;
}

/** Conflict warnings for one shift against the others currently loaded. */
export function shiftWarnings(
  s: ShiftDraft,
  all: Shift[],
  opts: { member?: Member | null; memberLocationIds?: string[]; weekStartIso?: string; weekEndIso?: string; locationId?: string; blocks?: Block[] },
): string[] {
  const w: string[] = [];
  const start = new Date(s.start_at).getTime();
  const end = new Date(s.end_at).getTime();
  const len = (end - start) / 3600000;
  if (len > LONG_SHIFT_HOURS) w.push(`Long shift (${len.toFixed(1)} hours)`);
  if (len > 5 && s.break_minutes === 0) w.push('No break planned for a shift over 5 hours');
  if (!s.member_id) return w;

  const mine = all.filter((x) => x.member_id === s.member_id && x.id !== s.id);
  for (const o of mine) {
    const os = new Date(o.start_at).getTime();
    const oe = new Date(o.end_at).getTime();
    if (os < end && oe > start) { w.push('Double-booked: overlaps another shift'); break; }
  }
  for (const o of mine) {
    const os = new Date(o.start_at).getTime();
    const oe = new Date(o.end_at).getTime();
    const gapAfter = (os - end) / 3600000;
    const gapBefore = (start - oe) / 3600000;
    if ((gapAfter >= 0 && gapAfter < MIN_REST_HOURS) || (gapBefore >= 0 && gapBefore < MIN_REST_HOURS)) {
      w.push(`Less than ${MIN_REST_HOURS} hours rest between shifts`);
      break;
    }
  }
  if (opts.weekStartIso && opts.weekEndIso) {
    const ws = new Date(opts.weekStartIso).getTime();
    const we = new Date(opts.weekEndIso).getTime();
    if (start >= ws && start < we) {
      const total = mine.filter((x) => { const t = new Date(x.start_at).getTime(); return t >= ws && t < we; })
        .reduce((h, x) => h + paidHours(x.start_at, x.end_at, x.break_minutes), 0)
        + paidHours(s.start_at, s.end_at, s.break_minutes);
      if (total > WEEKLY_OVERTIME_HOURS) w.push(`Over ${WEEKLY_OVERTIME_HOURS} hours this week (${total.toFixed(1)})`);
    }
  }
  if (opts.locationId && opts.memberLocationIds?.length && !opts.memberLocationIds.includes(opts.locationId)) {
    w.push("Not assigned to this location");
  }
  if (opts.member?.status === 'archived') w.push('Staff member is archived');
  for (const b of opts.blocks || []) {
    if (new Date(b.start).getTime() < end && new Date(b.end).getTime() > start) { w.push(b.label); break; }
  }
  return w;
}

export function shiftCost(s: { start_at: string; end_at: string; break_minutes: number; member_id: string | null }, pay: Record<string, number>) {
  if (!s.member_id) return 0;
  return paidHours(s.start_at, s.end_at, s.break_minutes) * (pay[s.member_id] || 0);
}

import type { Availability, LeaveRequest } from './types';
import { addDays, dayOfWeek, zoned } from './time';

/** Leave and unavailability for one member on one local date. */
/** Leave and unavailability for a person on a day. With a location, rows for other locations are ignored; without one, only
 *  rows that apply to every location count. */
export function blocksFor(memberId: string, date: string, tz: string, leave: LeaveRequest[], avail: Availability[], leaveNames: Record<string, string>, locationId?: string | null): Block[] {
  const out: Block[] = [];
  for (const l of leave) {
    if (l.member_id === memberId && l.status === 'approved' && date >= l.start_date && date <= l.end_date) {
      out.push({ start: zoned(date, '00:00', tz), end: zoned(addDays(date, 1), '00:00', tz), label: `On ${leaveNames[l.leave_type_id] || 'leave'}`, kind: 'leave' });
    }
  }
  const dow = dayOfWeek(date);
  for (const a of avail) {
    if (a.member_id !== memberId || a.kind !== 'unavailable') continue;
    if (a.location_id && a.location_id !== locationId) continue;
    if (!(a.weekday === dow || a.on_date === date || (a.weekday == null && !a.on_date))) continue;
    const s = a.start_time ? zoned(date, a.start_time.slice(0, 5), tz) : zoned(date, '00:00', tz);
    const e = a.end_time ? zoned(date, a.end_time.slice(0, 5), tz) : zoned(addDays(date, 1), '00:00', tz);
    out.push({ start: s, end: e, label: (a.start_time ? `Unavailable ${a.start_time.slice(0, 5)}–${a.end_time!.slice(0, 5)}` : 'Unavailable all day') + (a.location_id ? ' here' : ''), kind: 'unavailable' });
  }
  return out;
}

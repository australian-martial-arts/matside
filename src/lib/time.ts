import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';

/** 'yyyy-MM-dd' for an instant, in a time zone. */
export const localDate = (iso: string | Date, tz: string) => formatInTimeZone(iso, tz, 'yyyy-MM-dd');
/** 'HH:mm' for an instant, in a time zone. */
export const localTime = (iso: string | Date, tz: string) => formatInTimeZone(iso, tz, 'HH:mm');
export const today = (tz: string) => localDate(new Date(), tz);

/** ISO instant from a local date and time in a time zone. */
export function zoned(date: string, time: string, tz: string): string {
  return fromZonedTime(`${date}T${time}:00`, tz).toISOString();
}

/** '9:00am' style. */
export function fmtTime(iso: string, tz: string): string {
  return formatInTimeZone(iso, tz, 'h:mmaaa');
}
export function fmtDay(date: string, pattern = 'EEE d MMM'): string {
  return formatInTimeZone(fromZonedTime(`${date}T12:00:00`, 'UTC'), 'UTC', pattern);
}
export function fmtDateTime(iso: string, tz: string): string {
  return formatInTimeZone(iso, tz, 'EEE d MMM, h:mmaaa');
}

/** Date-string arithmetic without time zone surprises. */
export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}
export function dayOfWeek(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}
export function startOfWeek(date: string, weekStart: number): string {
  const diff = (dayOfWeek(date) - weekStart + 7) % 7;
  return addDays(date, -diff);
}
export function range(start: string, days: number): string[] {
  return Array.from({ length: days }, (_, i) => addDays(start, i));
}

/** Paid hours for a start/end and break. */
export function paidHours(start: string, end: string | null, breakMin: number): number {
  if (!end) return 0;
  const ms = new Date(end).getTime() - new Date(start).getTime();
  return Math.max(0, ms / 3600000 - breakMin / 60);
}
export const fmtHours = (h: number) => (Math.round(h * 100) / 100).toFixed(2).replace(/\.00$/, '');
export const fmtMoney = (n: number) =>
  n.toLocaleString('en-AU', { style: 'currency', currency: 'AUD', minimumFractionDigits: 2 });

export const TIMEZONES = [
  'Australia/Sydney', 'Australia/Melbourne', 'Australia/Brisbane', 'Australia/Adelaide',
  'Australia/Darwin', 'Australia/Perth', 'Australia/Hobart', 'Pacific/Auckland',
];

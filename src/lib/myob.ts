import type { PayResult } from './pay';
import { formatInTimeZone } from 'date-fns-tz';

/** Default MYOB payroll category for each kind of pay line. Businesses can rename these in Settings. */
export const MYOB_DEFAULTS: Record<string, string> = {
  ordinary: 'Base Hourly',
  min: 'Base Hourly',
  ph: 'Public Holiday',
  ot1: 'Overtime (1.5x)',
  ot2: 'Overtime (2x)',
};

export function myobCategory(key: string, label: string, map: Record<string, string>) {
  return map[key] || MYOB_DEFAULTS[key] || label;
}

/**
 * MYOB AccountRight / MYOB Business timesheet import file:
 * tab separated, "{}" in the first cell, then a header row. Dates are dd/mm/yyyy and units are hours.
 */
export function myobTimesheetFile(
  rows: { name: string; cardId: string | null; clockIn: string; pay: PayResult; notes?: string | null }[],
  tz: string, map: Record<string, string>,
): string {
  const agg = new Map<string, { last: string; first: string; cat: string; date: string; units: number; card: string; notes: string }>();
  for (const r of rows) {
    const parts = r.name.trim().split(/\s+/);
    const last = parts.length > 1 ? parts[parts.length - 1] : parts[0];
    const first = parts.length > 1 ? parts.slice(0, -1).join(' ') : '';
    const date = formatInTimeZone(r.clockIn, tz, 'dd/MM/yyyy');
    for (const l of r.pay.lines) {
      const isAllowance = l.key.startsWith('allow-');
      const cat = myobCategory(l.key, l.label, map);
      const units = isAllowance ? 1 : l.hours;
      if (!units) continue;
      const k = `${r.name}|${date}|${cat}`;
      const ex = agg.get(k);
      if (ex) ex.units += units;
      else agg.set(k, { last, first, cat, date, units, card: r.cardId || '', notes: r.notes || '' });
    }
  }
  const clean = (s: string) => s.replace(/[\t\r\n]+/g, ' ').slice(0, 250);
  const head = ['Emp. Co./Last Name', 'Emp. First Name', 'Payroll Category', 'Job', 'Cust. Co./Last Name', 'Cust. First Name', 'Notes', 'Date', 'Units', 'Emp. Card ID'];
  const lines = [...agg.values()].map((a) => [a.last, a.first, a.cat, '', '', '', clean(a.notes), a.date, a.units.toFixed(2), a.card].map(clean).join('\t'));
  return ['{}', head.join('\t'), ...lines].join('\r\n') + '\r\n';
}

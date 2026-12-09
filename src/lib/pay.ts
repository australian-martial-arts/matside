/**
 * Matside pay rules engine.
 *
 * Works out pay for a block of work from a pay template: penalty rates by day and time,
 * casual loading, public holidays, daily and weekly overtime, junior percentages,
 * minimum engagement and allowances. Every line carries a plain-English explanation.
 *
 * Templates are editable starting points, not certified award interpretation.
 */
import { formatInTimeZone } from 'date-fns-tz';

export type EmploymentType = 'full_time' | 'part_time' | 'casual' | 'contractor' | 'volunteer';

export interface PenaltyRule {
  id: string;
  name: string;
  /** 0 = Sunday … 6 = Saturday */
  days: number[];
  /** 'HH:mm', inclusive start */
  from: string;
  /** 'HH:mm', exclusive end; '24:00' for midnight */
  to: string;
  /** Multiplier of the base rate, e.g. 1.5 for 150% */
  multiplier: number;
  applies_to: EmploymentType[];
}

export interface PayRules {
  casual_loading_pct: number;
  /** Casual loading is added on top of penalty multipliers (e.g. 150% + 25% = 175%) */
  loading_stacks_on_penalties: boolean;
  penalties: PenaltyRule[];
  public_holiday_multiplier: number;
  public_holiday_applies_to: EmploymentType[];
  overtime: {
    enabled: boolean;
    daily_after_hours: number | null;
    weekly_after_hours: number | null;
    first_hours: number;
    first_multiplier: number;
    after_multiplier: number;
    applies_to: EmploymentType[];
  };
  /** Junior rates as a percentage of the adult rate; the first band whose max_age is >= age applies */
  junior: { max_age: number; pct: number }[];
  min_engagement_hours: { casual: number; part_time: number; full_time: number };
  allowances: { id: string; name: string; amount: number; per: 'shift' | 'hour' }[];
}

export const DEFAULT_RULES: PayRules = {
  casual_loading_pct: 25,
  loading_stacks_on_penalties: true,
  penalties: [
    { id: 'eve', name: 'Weekday evening', days: [1, 2, 3, 4, 5], from: '19:00', to: '24:00', multiplier: 1.1, applies_to: ['full_time', 'part_time', 'casual'] },
    { id: 'sat', name: 'Saturday', days: [6], from: '00:00', to: '24:00', multiplier: 1.25, applies_to: ['full_time', 'part_time', 'casual'] },
    { id: 'sun', name: 'Sunday', days: [0], from: '00:00', to: '24:00', multiplier: 1.5, applies_to: ['full_time', 'part_time', 'casual'] },
  ],
  public_holiday_multiplier: 2.25,
  public_holiday_applies_to: ['full_time', 'part_time', 'casual'],
  overtime: {
    enabled: true, daily_after_hours: 10, weekly_after_hours: 38, first_hours: 2, first_multiplier: 1.5, after_multiplier: 2,
    applies_to: ['full_time', 'part_time'],
  },
  junior: [
    { max_age: 15, pct: 40 }, { max_age: 16, pct: 50 }, { max_age: 17, pct: 60 }, { max_age: 18, pct: 70 }, { max_age: 19, pct: 80 }, { max_age: 20, pct: 90 },
  ],
  min_engagement_hours: { casual: 3, part_time: 3, full_time: 0 },
  allowances: [],
};

export function withDefaults(r: Partial<PayRules> | null | undefined): PayRules {
  const x = r || {};
  return {
    ...DEFAULT_RULES, ...x,
    overtime: { ...DEFAULT_RULES.overtime, ...(x.overtime || {}) },
    min_engagement_hours: { ...DEFAULT_RULES.min_engagement_hours, ...(x.min_engagement_hours || {}) },
    penalties: x.penalties ?? DEFAULT_RULES.penalties,
    junior: x.junior ?? DEFAULT_RULES.junior,
    allowances: x.allowances ?? [],
  };
}

export interface PayPerson {
  employment_type: string;
  base_rate: number;
  dob?: string | null;
  junior_override?: boolean;
}

export interface PayLine {
  key: string;        // grouping key for exports, e.g. 'ordinary', 'sun', 'ot1'
  label: string;      // 'Sunday'
  hours: number;
  rate: number;       // dollars per hour after multiplier
  multiplier: number; // total multiplier applied to the (junior-adjusted) base
  amount: number;
  explain: string;    // 'Sunday 150% + casual loading 25% = 175% of $30.00'
}

export interface PayResult {
  lines: PayLine[];
  hours: number;
  amount: number;
  baseRate: number;   // after junior adjustment
  juniorPct: number | null;
  notes: string[];
}

const pct = (m: number) => `${Math.round(m * 1000) / 10}%`;
const money = (n: number) => `$${n.toFixed(2)}`;
const toMin = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + (m || 0); };

export function ageOn(dob: string, date: string): number {
  const [by, bm, bd] = dob.split('-').map(Number);
  const [y, m, d] = date.split('-').map(Number);
  let age = y - by;
  if (m < bm || (m === bm && d < bd)) age--;
  return age;
}

export function juniorPct(rules: PayRules, person: PayPerson, date: string): number | null {
  if (!person.dob || person.junior_override) return null;
  const age = ageOn(person.dob, date);
  const band = [...rules.junior].sort((a, b) => a.max_age - b.max_age).find((b) => age <= b.max_age);
  return band ? band.pct : null;
}

interface Piece { start: number; end: number; date: string; dow: number; minuteOfDay: number }

/** Split [start, end) into pieces at local midnights and at every penalty boundary. */
function slice(startMs: number, endMs: number, tz: string, rules: PayRules): Piece[] {
  const cuts = new Set<number>([0, 1440]);
  for (const p of rules.penalties) { cuts.add(toMin(p.from)); cuts.add(toMin(p.to)); }
  const sortedCuts = [...cuts].sort((a, b) => a - b);
  const out: Piece[] = [];
  let t = startMs;
  while (t < endMs) {
    const date = formatInTimeZone(t, tz, 'yyyy-MM-dd');
    const dow = Number(formatInTimeZone(t, tz, 'i')) % 7; // ISO: 1=Mon..7=Sun
    const mod = Number(formatInTimeZone(t, tz, 'H')) * 60 + Number(formatInTimeZone(t, tz, 'm'));
    const nextCut = sortedCuts.find((c) => c > mod) ?? 1440;
    const step = Math.max(60000, (nextCut - mod) * 60000 - (t % 60000));
    const e = Math.min(endMs, t + step);
    out.push({ start: t, end: e, date, dow, minuteOfDay: mod });
    t = e;
  }
  return out;
}

export interface WorkBlock {
  start: string;          // ISO
  end: string;            // ISO
  break_minutes: number;
}

/**
 * Pay for one block of work. `priorWeekHours` is the paid hours already worked this week,
 * for weekly overtime.
 */
export function payFor(
  block: WorkBlock, person: PayPerson, rulesIn: Partial<PayRules> | null | undefined,
  opts: { tz: string; holidays: Set<string> | Map<string, string>; priorWeekHours?: number },
): PayResult {
  const rules = withDefaults(rulesIn);
  const et = (person.employment_type || 'casual') as EmploymentType;
  const notes: string[] = [];
  const startMs = new Date(block.start).getTime();
  const endMs = new Date(block.end).getTime();
  if (!(endMs > startMs) || !person.base_rate) {
    return { lines: [], hours: 0, amount: 0, baseRate: person.base_rate || 0, juniorPct: null, notes: person.base_rate ? [] : ['No base rate set'] };
  }

  const firstDate = formatInTimeZone(startMs, opts.tz, 'yyyy-MM-dd');
  const jp = juniorPct(rules, person, firstDate);
  const base = jp ? person.base_rate * jp / 100 : person.base_rate;
  if (jp) notes.push(`Junior rate: ${jp}% of the adult rate (${money(person.base_rate)})`);

  // Place the unpaid break in the middle of the shift
  const brk = Math.min(block.break_minutes || 0, (endMs - startMs) / 60000) * 60000;
  const mid = startMs + (endMs - startMs) / 2;
  const breakStart = mid - brk / 2, breakEnd = mid + brk / 2;
  const worked: [number, number][] = brk > 0 ? [[startMs, breakStart], [breakEnd, endMs]] : [[startMs, endMs]];

  const casual = et === 'casual';
  const loading = casual ? rules.casual_loading_pct / 100 : 0;
  const isHoliday = (d: string) => (opts.holidays instanceof Map ? opts.holidays.has(d) : opts.holidays.has(d));
  const holidayName = (d: string) => (opts.holidays instanceof Map ? opts.holidays.get(d) : undefined) || 'Public holiday';

  // 1. Classify every minute range with its ordinary (non-overtime) treatment
  type Seg = { ms: number; key: string; label: string; mult: number; explain: string };
  const segs: Seg[] = [];
  for (const [a, b] of worked) {
    for (const p of slice(a, b, opts.tz, rules)) {
      let key = 'ordinary', label = 'Ordinary hours', mult = 1, why = 'Ordinary rate 100%';
      if (isHoliday(p.date) && rules.public_holiday_applies_to.includes(et)) {
        key = 'ph'; label = holidayName(p.date); mult = rules.public_holiday_multiplier; why = `${label} ${pct(mult)}`;
      } else {
        for (const r of rules.penalties) {
          if (!r.applies_to.includes(et) || !r.days.includes(p.dow)) continue;
          if (p.minuteOfDay >= toMin(r.from) && p.minuteOfDay < toMin(r.to) && r.multiplier > mult) {
            key = r.id; label = r.name; mult = r.multiplier; why = `${r.name} ${pct(r.multiplier)}`;
          }
        }
      }
      if (casual && loading) {
        if (key === 'ordinary' || rules.loading_stacks_on_penalties) {
          mult += loading; why += ` + casual loading ${rules.casual_loading_pct}%`;
          if (key === 'ordinary') label = 'Ordinary hours (casual)';
        }
      }
      segs.push({ ms: p.end - p.start, key, label, mult, explain: why });
    }
  }

  // 2. Overtime: the last hours of the shift beyond the daily limit, or beyond the weekly limit
  const totalHours = segs.reduce((h, s) => h + s.ms, 0) / 3600000;
  let otHours = 0;
  const ot = rules.overtime;
  if (ot.enabled && ot.applies_to.includes(et)) {
    const daily = ot.daily_after_hours ? Math.max(0, totalHours - ot.daily_after_hours) : 0;
    const prior = opts.priorWeekHours || 0;
    const weekly = ot.weekly_after_hours ? Math.max(0, Math.min(totalHours, prior + totalHours - ot.weekly_after_hours)) : 0;
    otHours = Math.max(daily, weekly);
    if (daily > 0 && daily >= weekly) notes.push(`Overtime: more than ${ot.daily_after_hours} hours in a day`);
    else if (weekly > 0) notes.push(`Overtime: more than ${ot.weekly_after_hours} hours this week`);
  }
  // Earlier weekly overtime already used some of the "first hours" band
  const priorOt = ot.enabled && ot.weekly_after_hours ? Math.max(0, (opts.priorWeekHours || 0) - ot.weekly_after_hours) : 0;

  const lines = new Map<string, PayLine>();
  const add = (key: string, label: string, ms: number, mult: number, explain: string) => {
    const hours = ms / 3600000;
    if (hours <= 0) return;
    const k = `${key}|${mult}`;
    const ex = lines.get(k);
    const rate = base * mult;
    if (ex) { ex.hours += hours; ex.amount += hours * rate; }
    else lines.set(k, { key, label, hours, rate, multiplier: mult, amount: hours * rate, explain: `${explain} = ${pct(mult)} of ${money(base)}` });
  };
  // Walk forward in time. Minutes after the ordinary limit are overtime; the first band of
  // overtime (less any overtime already worked this week) is paid at the first multiplier.
  const totalMs = segs.reduce((t, s) => t + s.ms, 0);
  const ordLimit = totalMs - otHours * 3600000;
  const firstBandMs = Math.max(0, ot.first_hours * 3600000 - priorOt * 3600000);
  const otLoad = casual && rules.loading_stacks_on_penalties ? loading : 0;
  let pos = 0;
  for (const s of segs) {
    let segStart = pos;
    const segEnd = pos + s.ms;
    // ordinary part
    const ordEnd = Math.min(segEnd, Math.max(segStart, ordLimit));
    if (ordEnd > segStart) { add(s.key, s.label, ordEnd - segStart, s.mult, s.explain); segStart = ordEnd; }
    // overtime part, split at the first-band boundary
    if (segEnd > segStart) {
      const bandBoundary = ordLimit + firstBandMs;
      const firstEnd = Math.min(segEnd, Math.max(segStart, bandBoundary));
      if (firstEnd > segStart) {
        const m = ot.first_multiplier + otLoad;
        if (m > s.mult) add('ot1', `Overtime (${pct(ot.first_multiplier)})`, firstEnd - segStart, m, `Overtime, first ${ot.first_hours} hours ${pct(ot.first_multiplier)}${otLoad ? ` + casual loading ${rules.casual_loading_pct}%` : ''}`);
        else add(s.key, s.label, firstEnd - segStart, s.mult, `${s.explain} (higher than overtime)`);
        segStart = firstEnd;
      }
      if (segEnd > segStart) {
        const m = ot.after_multiplier + otLoad;
        if (m > s.mult) add('ot2', `Overtime (${pct(ot.after_multiplier)})`, segEnd - segStart, m, `Overtime after ${ot.first_hours} hours ${pct(ot.after_multiplier)}${otLoad ? ` + casual loading ${rules.casual_loading_pct}%` : ''}`);
        else add(s.key, s.label, segEnd - segStart, s.mult, `${s.explain} (higher than overtime)`);
      }
    }
    pos = segEnd;
  }

  // 3. Minimum engagement
  const minH = (rules.min_engagement_hours as Record<string, number>)[et] || 0;
  if (minH > 0 && totalHours < minH) {
    const top = minH - totalHours;
    const m = 1 + loading;
    add('min', 'Minimum engagement top-up', top * 3600000, m, `Paid minimum of ${minH} hours (${top.toFixed(2)} extra at ${pct(m)})`);
    notes.push(`Minimum engagement of ${minH} hours applied`);
  }

  const result: PayLine[] = [...lines.values()].sort((a, b) => a.multiplier - b.multiplier);
  // 4. Allowances
  for (const al of rules.allowances) {
    const amount = al.per === 'shift' ? al.amount : al.amount * totalHours;
    result.push({ key: `allow-${al.id}`, label: al.name, hours: al.per === 'hour' ? totalHours : 0, rate: al.amount, multiplier: 0, amount,
      explain: al.per === 'shift' ? `${money(al.amount)} per shift` : `${money(al.amount)} per hour` });
  }
  for (const l of result) { l.hours = Math.round(l.hours * 10000) / 10000; l.amount = Math.round(l.amount * 100) / 100; }
  return {
    lines: result,
    hours: Math.round(totalHours * 10000) / 10000,
    amount: Math.round(result.reduce((s, l) => s + l.amount, 0) * 100) / 100,
    baseRate: base, juniorPct: jp, notes,
  };
}

/** Pay for several blocks belonging to one person, in time order, tracking weekly overtime. */
export function payForWeek(
  blocks: (WorkBlock & { id: string })[], person: PayPerson, rules: Partial<PayRules> | null | undefined,
  opts: { tz: string; holidays: Set<string> | Map<string, string>; weekKey: (iso: string) => string },
): Map<string, PayResult> {
  const out = new Map<string, PayResult>();
  const hoursByWeek = new Map<string, number>();
  for (const b of [...blocks].sort((x, y) => x.start.localeCompare(y.start))) {
    const wk = opts.weekKey(b.start);
    const prior = hoursByWeek.get(wk) || 0;
    const r = payFor(b, person, rules, { tz: opts.tz, holidays: opts.holidays, priorWeekHours: prior });
    out.set(b.id, r);
    hoursByWeek.set(wk, prior + r.hours);
  }
  return out;
}

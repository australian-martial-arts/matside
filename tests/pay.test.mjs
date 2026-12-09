// Run with: npx tsx tests/pay.test.mjs
import assert from 'node:assert/strict';
import { payFor, payForWeek, DEFAULT_RULES } from '../src/lib/pay.ts';

const tz = 'Australia/Sydney';
const H = new Set(['2026-12-25']);
const at = (d, t) => new Date(`${d}T${t}:00+11:00`).toISOString();
let n = 0;
const t = (name, fn) => { fn(); n++; console.log('ok -', name); };
const casual = { employment_type: 'casual', base_rate: 30 };
const ft = { employment_type: 'full_time', base_rate: 30 };

t('weekday daytime casual = 125%', () => {
  const r = payFor({ start: at('2026-12-09', '09:00'), end: at('2026-12-09', '13:00'), break_minutes: 0 }, casual, DEFAULT_RULES, { tz, holidays: H });
  assert.equal(r.hours, 4); assert.equal(r.amount, 4 * 30 * 1.25);
  assert.match(r.lines[0].explain, /casual loading 25%/);
});
t('Sunday casual = 150% + 25%', () => {
  const r = payFor({ start: at('2026-12-13', '10:00'), end: at('2026-12-13', '14:00'), break_minutes: 0 }, casual, DEFAULT_RULES, { tz, holidays: H });
  assert.equal(r.amount, 4 * 30 * 1.75); assert.equal(r.lines[0].label, 'Sunday');
});
t('evening split at 7pm', () => {
  const r = payFor({ start: at('2026-12-09', '17:00'), end: at('2026-12-09', '21:00'), break_minutes: 0 }, ft, DEFAULT_RULES, { tz, holidays: H });
  assert.equal(r.lines.length, 2);
  assert.equal(r.amount, 2 * 30 + 2 * 30 * 1.1);
});
t('overnight Saturday into Sunday', () => {
  const r = payFor({ start: at('2026-12-12', '22:00'), end: at('2026-12-13', '02:00'), break_minutes: 0 }, ft, DEFAULT_RULES, { tz, holidays: H });
  assert.equal(r.amount, 2 * 30 * 1.25 + 2 * 30 * 1.5);
});
t('public holiday', () => {
  const r = payFor({ start: at('2026-12-25', '09:00'), end: at('2026-12-25', '13:00'), break_minutes: 0 }, ft, DEFAULT_RULES, { tz, holidays: H });
  assert.equal(r.amount, 4 * 30 * 2.25);
});
t('break is unpaid', () => {
  const r = payFor({ start: at('2026-12-09', '09:00'), end: at('2026-12-09', '15:00'), break_minutes: 30 }, ft, DEFAULT_RULES, { tz, holidays: H });
  assert.equal(r.hours, 5.5); assert.equal(r.amount, 5.5 * 30);
});
t('daily overtime after 10h: 2h at 150%, rest 200%', () => {
  const r = payFor({ start: at('2026-12-09', '06:00'), end: at('2026-12-09', '19:00'), break_minutes: 0 }, ft, DEFAULT_RULES, { tz, holidays: H });
  // 13h: 10 ordinary, 2 at 1.5, 1 at 2.0 (the 18:00-19:00 hour)
  assert.equal(r.hours, 13);
  assert.equal(r.amount, 10 * 30 + 2 * 45 + 1 * 60);
});
t('weekly overtime across shifts', () => {
  const days = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11'];
  const blocks = days.map((d, i) => ({ id: String(i), start: at(d, '08:00'), end: at(d, '16:00'), break_minutes: 0 }));
  const res = payForWeek(blocks, ft, DEFAULT_RULES, { tz, holidays: H, weekKey: () => 'w' });
  const last = res.get('4');
  // 40h total: last day has 2h overtime at 150%
  assert.equal(last.amount, 6 * 30 + 2 * 45);
});
t('junior 17yo = 60%', () => {
  const r = payFor({ start: at('2026-12-09', '09:00'), end: at('2026-12-09', '13:00'), break_minutes: 0 }, { ...casual, dob: '2009-06-01' }, DEFAULT_RULES, { tz, holidays: H });
  assert.equal(r.juniorPct, 60); assert.equal(r.amount, 4 * 18 * 1.25);
});
t('junior override pays adult', () => {
  const r = payFor({ start: at('2026-12-09', '09:00'), end: at('2026-12-09', '13:00'), break_minutes: 0 }, { ...casual, dob: '2009-06-01', junior_override: true }, DEFAULT_RULES, { tz, holidays: H });
  assert.equal(r.juniorPct, null);
});
t('casual minimum engagement 3h', () => {
  const r = payFor({ start: at('2026-12-09', '16:00'), end: at('2026-12-09', '17:00'), break_minutes: 0 }, casual, DEFAULT_RULES, { tz, holidays: H });
  assert.equal(r.amount, 3 * 30 * 1.25);
});
t('casuals get no overtime by default', () => {
  const r = payFor({ start: at('2026-12-09', '06:00'), end: at('2026-12-09', '18:00'), break_minutes: 0 }, casual, DEFAULT_RULES, { tz, holidays: H });
  assert.ok(!r.lines.some((l) => l.key.startsWith('ot')));
});
t('allowance per shift', () => {
  const r = payFor({ start: at('2026-12-09', '09:00'), end: at('2026-12-09', '13:00'), break_minutes: 0 }, ft, { ...DEFAULT_RULES, allowances: [{ id: 'a', name: 'First aid', amount: 15, per: 'shift' }] }, { tz, holidays: H });
  assert.equal(r.amount, 4 * 30 + 15);
});
console.log(`${n} tests passed`);

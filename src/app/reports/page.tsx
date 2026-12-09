'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Shell } from '@/components/Shell';
import { Empty, Stat } from '@/components/ui';
import { useApp } from '@/lib/app';
import { supabase } from '@/lib/supabase';
import { addDays, fmtDay, fmtHours, fmtMoney, localDate, paidHours, startOfWeek, today, zoned } from '@/lib/time';
import type { LeaveRequest, LeaveType, Shift, Timesheet } from '@/lib/types';

type Tab = 'labour' | 'staff' | 'attendance' | 'leave' | 'hr';

export default function ReportsPage() {
  return <Shell need="office"><Reports /></Shell>;
}

function Bar({ value, max, label }: { value: number; max: number; label: string }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
      <div style={{ flex: 1, background: 'var(--line-2)', borderRadius: 4, height: 14, overflow: 'hidden' }}>
        <div style={{ width: `${max ? Math.min(100, (value / max) * 100) : 0}%`, background: 'var(--accent)', height: '100%' }} />
      </div>
      <span className="small nowrap" style={{ width: 90, textAlign: 'right' }}>{label}</span>
    </div>
  );
}

function csv(name: string, head: string[], rows: (string | number)[][]) {
  const esc = (v: unknown) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const blob = new Blob([[head, ...rows].map((r) => r.map(esc).join(',')).join('\n')], { type: 'text/csv' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); URL.revokeObjectURL(a.href);
}

function Reports() {
  const app = useApp();
  const biz = app.business!;
  const tz = biz.timezone;
  const [tab, setTab] = useState<Tab>('labour');
  const [from, setFrom] = useState(() => startOfWeek(today(tz), biz.week_start));
  const [days, setDays] = useState(7);
  const locFilter = app.locationId;
  const setLocFilter = app.setLocationId;
  const [ts, setTs] = useState<Timesheet[]>([]);
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [sales, setSales] = useState<{ location_id: string; area_id: string | null; slot_start: string; value: number }[]>([]);
  const [leave, setLeave] = useState<LeaveRequest[]>([]);
  const [leaveTypes, setLeaveTypes] = useState<LeaveType[]>([]);
  const [hr, setHr] = useState<{ quals: { member_id: string; type_id: string; expires_on: string | null }[]; qtypes: { id: string; name: string; expires: boolean; required_area_ids: string[] }[]; docs: { id: string; share_new_hires: boolean; requires_ack: boolean }[]; acks: { document_id: string; member_id: string }[]; pins: string[] }>({ quals: [], qtypes: [], docs: [], acks: [], pins: [] });

  const fromIso = zoned(from, '00:00', tz);
  const toIso = zoned(addDays(from, days), '00:00', tz);

  const load = useCallback(async () => {
    const yearAgo = addDays(today(tz), -365);
    const [t, s, sa, l, lt] = await Promise.all([
      supabase.from('rs_timesheets').select('*').eq('business_id', biz.id).gte('clock_in', fromIso).lt('clock_in', toIso),
      supabase.from('rs_shifts').select('*').eq('business_id', biz.id).gte('start_at', fromIso).lt('start_at', toIso),
      supabase.from('rs_sales').select('location_id, area_id, slot_start, value').eq('business_id', biz.id).gte('slot_start', fromIso).lt('slot_start', toIso),
      supabase.from('rs_leave_requests').select('*').eq('business_id', biz.id).gte('end_date', yearAgo),
      supabase.from('rs_leave_types').select('*').eq('business_id', biz.id),
    ]);
    setTs((t.data || []) as Timesheet[]); setShifts((s.data || []) as Shift[]); setSales(sa.data || []);
    setLeave((l.data || []) as LeaveRequest[]); setLeaveTypes((lt.data || []) as LeaveType[]);
  }, [biz.id, fromIso, toIso, tz]);
  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (tab !== 'hr') return;
    Promise.all([
      supabase.from('rs_member_quals').select('member_id, type_id, expires_on').eq('business_id', biz.id),
      supabase.from('rs_qual_types').select('id, name, expires, required_area_ids').eq('business_id', biz.id).eq('archived', false),
      supabase.from('rs_documents').select('id, share_new_hires, requires_ack').eq('business_id', biz.id),
      supabase.from('rs_document_acks').select('document_id, member_id'),
      supabase.rpc('rs_has_pins', { b: biz.id }),
    ]).then(([q, qt, d, a, p]) => setHr({ quals: q.data || [], qtypes: qt.data || [], docs: d.data || [], acks: a.data || [], pins: ((p.data || []) as unknown as string[]) }));
  }, [tab, biz.id]);

  const inLoc = <T extends { location_id: string }>(x: T) => !locFilter || x.location_id === locFilter;
  const tsF = ts.filter(inLoc).filter((t) => t.clock_out);
  const shF = shifts.filter(inLoc);

  const pay = useMemo(() => {
    const out = new Map<string, { amount: number; ot: number }>();
    if (!app.canSeePay) return out;
    const by = new Map<string, Timesheet[]>();
    for (const t of tsF) (by.get(t.member_id) || by.set(t.member_id, []).get(t.member_id)!).push(t);
    for (const [mid, list] of by) for (const [id, r] of app.payBlocks(mid, list.map((t) => ({ id: t.id, start: t.clock_in, end: t.clock_out!, break_minutes: t.break_minutes }))))
      out.set(id, { amount: r.amount, ot: r.lines.filter((l) => l.key.startsWith('ot')).reduce((h, l) => h + l.hours, 0) });
    return out;
  }, [tsF, app]);

  const hoursOf = (t: Timesheet) => paidHours(t.clock_in, t.clock_out, t.break_minutes);
  const totalHours = tsF.reduce((h, t) => h + hoursOf(t), 0);
  const totalCost = tsF.reduce((c, t) => c + (pay.get(t.id)?.amount || 0), 0);
  const totalOt = tsF.reduce((c, t) => c + (pay.get(t.id)?.ot || 0), 0);
  const totalSales = sales.filter((s) => !locFilter || s.location_id === locFilter).reduce((v, s) => v + Number(s.value), 0);
  const schedHours = shF.filter((s) => s.member_id).reduce((h, s) => h + paidHours(s.start_at, s.end_at, s.break_minutes), 0);

  // Labour by area and by day
  const byArea = app.areas.filter((a) => !locFilter || a.location_id === locFilter).map((a) => {
    const l = tsF.filter((t) => t.area_id === a.id);
    return { name: a.name, loc: app.locations.find((x) => x.id === a.location_id)?.name || '', hours: l.reduce((h, t) => h + hoursOf(t), 0), cost: l.reduce((c, t) => c + (pay.get(t.id)?.amount || 0), 0),
      sales: sales.filter((s) => s.area_id === a.id).reduce((v, s) => v + Number(s.value), 0) };
  }).filter((x) => x.hours > 0 || x.sales > 0);
  const unsched = tsF.filter((t) => !t.area_id);
  if (unsched.length) byArea.push({ name: 'No area', loc: '', hours: unsched.reduce((h, t) => h + hoursOf(t), 0), cost: unsched.reduce((c, t) => c + (pay.get(t.id)?.amount || 0), 0), sales: 0 });
  const dates = Array.from({ length: days }, (_, i) => addDays(from, i));
  const byDay = dates.map((d) => {
    const l = tsF.filter((t) => localDate(t.clock_in, tz) === d);
    return { d, hours: l.reduce((h, t) => h + hoursOf(t), 0), cost: l.reduce((c, t) => c + (pay.get(t.id)?.amount || 0), 0),
      sales: sales.filter((s) => (!locFilter || s.location_id === locFilter) && localDate(s.slot_start, tz) === d).reduce((v, s) => v + Number(s.value), 0) };
  });

  // Staff
  const staff = app.members.filter((m) => m.role !== 'advisor').map((m) => {
    const l = tsF.filter((t) => t.member_id === m.id);
    const sched = shF.filter((s) => s.member_id === m.id).reduce((h, s) => h + paidHours(s.start_at, s.end_at, s.break_minutes), 0);
    return { m, hours: l.reduce((h, t) => h + hoursOf(t), 0), sched, cost: l.reduce((c, t) => c + (pay.get(t.id)?.amount || 0), 0), ot: l.reduce((c, t) => c + (pay.get(t.id)?.ot || 0), 0), shifts: l.length };
  }).filter((x) => x.hours > 0 || x.sched > 0).sort((a, b) => b.hours - a.hours);

  // Attendance
  const nowIso = new Date().toISOString();
  const att = app.members.filter((m) => m.role !== 'advisor').map((m) => {
    const mine = shF.filter((s) => s.member_id === m.id && s.published_at && s.end_at < nowIso);
    let late = 0, noShow = 0, lateMin = 0;
    for (const s of mine) {
      const t = ts.find((x) => x.shift_id === s.id);
      if (!t) { noShow++; continue; }
      const mins = (new Date(t.clock_in).getTime() - new Date(s.start_at).getTime()) / 60000;
      if (mins > 5) { late++; lateMin += mins; }
    }
    return { m, rostered: mine.length, late, noShow, avgLate: late ? Math.round(lateMin / late) : 0 };
  }).filter((x) => x.rostered > 0).sort((a, b) => (b.late + b.noShow * 2) - (a.late + a.noShow * 2));

  // Leave and Bradford Factor (personal leave spells over 52 weeks: S x S x D)
  const personalIds = leaveTypes.filter((t) => /personal|sick|carer/i.test(t.name)).map((t) => t.id);
  const brad = app.members.filter((m) => m.role !== 'advisor').map((m) => {
    const spells = leave.filter((l) => l.member_id === m.id && l.status === 'approved' && personalIds.includes(l.leave_type_id));
    const dayCount = spells.reduce((d, l) => d + Math.round((new Date(l.end_date).getTime() - new Date(l.start_date).getTime()) / 864e5) + 1, 0);
    return { m, spells: spells.length, days: dayCount, score: spells.length * spells.length * dayCount };
  }).filter((x) => x.spells > 0).sort((a, b) => b.score - a.score);
  const upcomingLeave = leave.filter((l) => l.status === 'approved' && l.end_date >= today(tz)).sort((a, b) => a.start_date.localeCompare(b.start_date));
  const leaveInPeriod = leave.filter((l) => l.status === 'approved' && l.start_date < addDays(from, days) && l.end_date >= from);

  // HR: onboarding and qualifications
  const onboarding = app.members.filter((m) => m.status !== 'archived' && m.role !== 'advisor').map((m) => {
    const p = app.privates[m.id];
    const reqDocs = hr.docs.filter((d) => d.share_new_hires && d.requires_ack);
    const steps = [
      !!m.user_id, !!p?.phone, !!(p?.emergency_name && p?.emergency_phone), hr.pins.includes(m.id),
      reqDocs.every((d) => hr.acks.some((a) => a.document_id === d.id && a.member_id === m.id)),
      !!app.payInfo[m.id]?.base_rate,
    ];
    return { m, done: steps.filter(Boolean).length, total: steps.length, steps };
  }).sort((a, b) => a.done / a.total - b.done / b.total);
  const expiring = hr.quals.filter((q) => q.expires_on && q.expires_on <= addDays(today(tz), 60))
    .map((q) => ({ ...q, name: app.members.find((m) => m.id === q.member_id)?.display_name || '', qname: hr.qtypes.find((t) => t.id === q.type_id)?.name || '' }))
    .filter((q) => q.qname).sort((a, b) => (a.expires_on || '').localeCompare(b.expires_on || ''));

  const maxDay = Math.max(1, ...byDay.map((d) => (app.canSeePay ? d.cost : d.hours)));
  const label = `${fmtDay(from, 'd MMM')} – ${fmtDay(addDays(from, days - 1), 'd MMM yyyy')}`;

  return (
    <>
      <div className="page-head">
        <h1>Reports</h1>
        <div className="row">
          <div className="seg">
            <button onClick={() => setFrom(addDays(from, -days))}>Prev</button>
            <button onClick={() => setFrom(startOfWeek(today(tz), biz.week_start))}>This week</button>
            <button onClick={() => setFrom(addDays(from, days))}>Next</button>
          </div>
          <select className="inline" value={days} onChange={(e) => setDays(Number(e.target.value))}><option value={7}>Week</option><option value={14}>Fortnight</option><option value={28}>4 weeks</option></select>
          <select className="inline" value={locFilter} onChange={(e) => setLocFilter(e.target.value)}><option value="">All locations</option>{app.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select>
        </div>
      </div>
      <div className="muted" style={{ marginBottom: 10 }}>{label}</div>
      <div className="stats">
        <Stat k="Hours worked" v={fmtHours(totalHours)} />
        <Stat k="Hours rostered" v={fmtHours(schedHours)} />
        {app.canSeePay && <Stat k="Wage cost" v={fmtMoney(totalCost)} />}
        {app.canSeePay && <Stat k="Overtime hours" v={fmtHours(totalOt)} />}
        {totalSales > 0 && <Stat k="Sales" v={fmtMoney(totalSales)} />}
        {totalSales > 0 && app.canSeePay && <Stat k="Wages as % of sales" v={`${((totalCost / totalSales) * 100).toFixed(1)}%`} />}
      </div>
      <div className="seg" style={{ marginBottom: 12 }}>
        {(['labour', 'staff', 'attendance', 'leave', 'hr'] as Tab[]).map((t) => (
          <button key={t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>{{ labour: 'Labour cost', staff: 'Hours by staff', attendance: 'Attendance', leave: 'Leave', hr: 'HR' }[t]}</button>
        ))}
      </div>

      {tab === 'labour' && (
        <div className="grid2" style={{ alignItems: 'start' }}>
          <div className="card">
            <div className="row" style={{ justifyContent: 'space-between' }}><h2 style={{ margin: 0 }}>By day</h2></div>
            <div className="stack" style={{ marginTop: 10, gap: 6 }}>
              {byDay.map((d) => (
                <div key={d.d} className="row" style={{ flexWrap: 'nowrap' }}>
                  <span className="small" style={{ width: 80 }}>{fmtDay(d.d, 'EEE d MMM')}</span>
                  <div className="grow"><Bar value={app.canSeePay ? d.cost : d.hours} max={maxDay} label={app.canSeePay ? fmtMoney(d.cost) : `${fmtHours(d.hours)} h`} /></div>
                </div>
              ))}
            </div>
          </div>
          <div className="card flush table-wrap">
            <div className="row" style={{ justifyContent: 'space-between', padding: '12px 14px' }}>
              <h2 style={{ margin: 0 }}>By area</h2>
              <button className="sm" onClick={() => csv(`labour-by-area-${from}.csv`, ['Area', 'Location', 'Hours', ...(app.canSeePay ? ['Cost'] : []), 'Sales'], byArea.map((a) => [a.name, a.loc, a.hours.toFixed(2), ...(app.canSeePay ? [a.cost.toFixed(2)] : []), a.sales.toFixed(2)]))}>Export</button>
            </div>
            {byArea.length === 0 ? <Empty>No hours in this period.</Empty> : (
              <table className="t"><thead><tr><th>Area</th><th className="right">Hours</th>{app.canSeePay && <th className="right">Cost</th>}{totalSales > 0 && <th className="right">Sales</th>}</tr></thead>
                <tbody>{byArea.map((a) => <tr key={a.name + a.loc}><td>{a.name}<div className="muted small">{a.loc}</div></td><td className="right">{fmtHours(a.hours)}</td>{app.canSeePay && <td className="right">{fmtMoney(a.cost)}</td>}{totalSales > 0 && <td className="right">{fmtMoney(a.sales)}</td>}</tr>)}</tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {tab === 'staff' && (
        <div className="card flush table-wrap">
          <div className="row" style={{ justifyContent: 'space-between', padding: '12px 14px' }}>
            <h2 style={{ margin: 0 }}>Hours by staff</h2>
            <button className="sm" onClick={() => csv(`hours-by-staff-${from}.csv`, ['Staff', 'Type', 'Shifts', 'Rostered hours', 'Worked hours', ...(app.canSeePay ? ['Overtime hours', 'Gross pay'] : [])],
              staff.map((s) => [s.m.display_name, s.m.employment_type, s.shifts, s.sched.toFixed(2), s.hours.toFixed(2), ...(app.canSeePay ? [s.ot.toFixed(2), s.cost.toFixed(2)] : [])]))}>Export</button>
          </div>
          {staff.length === 0 ? <Empty>No hours in this period.</Empty> : (
            <table className="t"><thead><tr><th>Staff</th><th className="right">Shifts</th><th className="right">Rostered</th><th className="right">Worked</th><th className="right">Difference</th>{app.canSeePay && <><th className="right">Overtime</th><th className="right">Gross pay</th></>}</tr></thead>
              <tbody>{staff.map((s) => (
                <tr key={s.m.id}><td>{s.m.display_name}</td><td className="right">{s.shifts}</td><td className="right">{fmtHours(s.sched)}</td><td className="right">{fmtHours(s.hours)}</td>
                  <td className="right" style={{ color: Math.abs(s.hours - s.sched) > 1 ? 'var(--warn)' : undefined }}>{s.hours - s.sched >= 0 ? '+' : ''}{fmtHours(s.hours - s.sched)}</td>
                  {app.canSeePay && <><td className="right">{fmtHours(s.ot)}</td><td className="right">{fmtMoney(s.cost)}</td></>}</tr>
              ))}</tbody>
            </table>
          )}
        </div>
      )}

      {tab === 'attendance' && (
        <div className="card flush table-wrap">
          <div className="row" style={{ justifyContent: 'space-between', padding: '12px 14px' }}>
            <h2 style={{ margin: 0 }}>Attendance</h2>
            <button className="sm" onClick={() => csv(`attendance-${from}.csv`, ['Staff', 'Rostered shifts', 'Late', 'Average minutes late', 'No-shows'], att.map((a) => [a.m.display_name, a.rostered, a.late, a.avgLate, a.noShow]))}>Export</button>
          </div>
          {att.length === 0 ? <Empty>No finished rostered shifts in this period.</Empty> : (
            <table className="t"><thead><tr><th>Staff</th><th className="right">Shifts</th><th className="right">Late (over 5 min)</th><th className="right">Average late</th><th className="right">No-shows</th></tr></thead>
              <tbody>{att.map((a) => <tr key={a.m.id}><td>{a.m.display_name}</td><td className="right">{a.rostered}</td><td className="right">{a.late}</td><td className="right">{a.avgLate ? `${a.avgLate} min` : '—'}</td><td className="right" style={{ color: a.noShow ? 'var(--bad)' : undefined }}>{a.noShow}</td></tr>)}</tbody>
            </table>
          )}
        </div>
      )}

      {tab === 'leave' && (
        <div className="grid2" style={{ alignItems: 'start' }}>
          <div className="card">
            <h2>Upcoming leave</h2>
            {upcomingLeave.length === 0 ? <Empty>None.</Empty> : <div className="list">{upcomingLeave.map((l) => (
              <div key={l.id} className="item small"><div className="grow"><strong>{app.members.find((m) => m.id === l.member_id)?.display_name}</strong> · {leaveTypes.find((t) => t.id === l.leave_type_id)?.name}</div>
                <span className="nowrap">{fmtDay(l.start_date, 'd MMM')}{l.end_date !== l.start_date ? ` – ${fmtDay(l.end_date, 'd MMM')}` : ''}</span></div>
            ))}</div>}
            <p className="muted small" style={{ marginTop: 10 }}>{leaveInPeriod.length} approved leave request{leaveInPeriod.length === 1 ? '' : 's'} overlap this period ({fmtHours(leaveInPeriod.reduce((h, l) => h + Number(l.hours), 0))} hours).</p>
          </div>
          <div className="card flush table-wrap">
            <div style={{ padding: '12px 14px' }}><h2 style={{ margin: 0 }}>Bradford Factor</h2><p className="muted small" style={{ margin: '4px 0 0' }}>Personal leave over the last 52 weeks: spells × spells × days. Frequent short absences score higher than one long one. Use it to start a conversation, not as a verdict.</p></div>
            {brad.length === 0 ? <Empty>No personal leave in the last year.</Empty> : (
              <table className="t"><thead><tr><th>Staff</th><th className="right">Spells</th><th className="right">Days</th><th className="right">Score</th></tr></thead>
                <tbody>{brad.map((b) => <tr key={b.m.id}><td>{b.m.display_name}</td><td className="right">{b.spells}</td><td className="right">{b.days}</td><td className="right" style={{ fontWeight: 650, color: b.score >= 200 ? 'var(--bad)' : b.score >= 50 ? 'var(--warn)' : undefined }}>{b.score}</td></tr>)}</tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {tab === 'hr' && (
        <div className="grid2" style={{ alignItems: 'start' }}>
          <div className="card flush table-wrap">
            <div style={{ padding: '12px 14px' }}><h2 style={{ margin: 0 }}>Onboarding progress</h2><p className="muted small" style={{ margin: '4px 0 0' }}>Signed in, mobile, emergency contact, kiosk PIN, required documents read, pay rate set.</p></div>
            <table className="t"><tbody>{onboarding.map((o) => (
              <tr key={o.m.id}><td>{o.m.display_name}</td><td style={{ width: 160 }}><Bar value={o.done} max={o.total} label={`${o.done}/${o.total}`} /></td></tr>
            ))}</tbody></table>
          </div>
          <div className="card">
            <h2>Qualifications expiring in 60 days</h2>
            {expiring.length === 0 ? <Empty>Nothing expiring soon.</Empty> : <div className="list">{expiring.map((q, i) => (
              <div key={i} className="item small"><div className="grow"><strong>{q.name}</strong> · {q.qname}</div>
                <span className={`badge ${q.expires_on! < today(tz) ? 'bad' : 'warn'}`}>{q.expires_on! < today(tz) ? 'Expired' : 'Expires'} {fmtDay(q.expires_on!, 'd MMM yyyy')}</span></div>
            ))}</div>}
          </div>
        </div>
      )}
    </>
  );
}

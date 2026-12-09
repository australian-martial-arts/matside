'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Shell } from '@/components/Shell';
import { Empty, Field, Modal, Stat, StatusBadge } from '@/components/ui';
import { useApp } from '@/lib/app';
import { supabase, errMsg } from '@/lib/supabase';
import { addDays, fmtDay, fmtHours, fmtMoney, fmtTime, localDate, localTime, paidHours, startOfWeek, today, zoned } from '@/lib/time';
import type { Shift, Timesheet } from '@/lib/types';
import type { PayResult } from '@/lib/pay';
import { PayBreakdown } from '@/components/PayBreakdown';
import { myobTimesheetFile } from '@/lib/myob';

const VARIANCE_OK_MIN = 10;

type Row = Timesheet & { shift?: Shift; hours: number; flags: string[]; varianceMin: number | null; rate: number; pay?: PayResult; cost: number };

export default function TimesheetsPage() {
  return <Shell need="office"><Timesheets /></Shell>;
}

function periodDays(p: string) { return p === 'fortnightly' ? 14 : 7; }

function Timesheets() {
  const app = useApp();
  const biz = app.business!;
  const tz = biz.timezone;
  const len = periodDays(biz.pay_period);
  const [start, setStart] = useState(() => startOfWeek(today(tz), biz.week_start));
  const locFilter = app.locationId;
  const setLocFilter = app.setLocationId;
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [list, setList] = useState<Timesheet[]>([]);
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<Partial<Timesheet> & { _date?: string; _in?: string; _out?: string; _outDate?: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const fromIso = zoned(start, '00:00', tz);
  const toIso = zoned(addDays(start, len), '00:00', tz);

  const load = useCallback(async () => {
    const [t, s] = await Promise.all([
      supabase.from('rs_timesheets').select('*').eq('business_id', biz.id).gte('clock_in', fromIso).lt('clock_in', toIso).order('clock_in'),
      supabase.from('rs_shifts').select('*').eq('business_id', biz.id).gte('start_at', new Date(new Date(fromIso).getTime() - 864e5).toISOString()).lt('start_at', toIso),
    ]);
    if (t.error) app.toast(errMsg(t.error), 'error');
    setList((t.data || []) as Timesheet[]);
    setShifts((s.data || []) as Shift[]);
    setSelected(new Set());
  }, [biz.id, fromIso, toIso, app]);
  useEffect(() => { load(); }, [load]);

  const name = (id: string) => app.members.find((m) => m.id === id)?.display_name || 'Unknown';
  const areaName = (id: string | null) => (id ? app.areas.find((a) => a.id === id)?.name || '' : '');
  const locName = (id: string) => app.locations.find((l) => l.id === id)?.name || '';
  const canEdit = (t: Timesheet) => (t.area_id && app.managedAreaIds.includes(t.area_id)) || app.managedLocationIds.includes(t.location_id);
  const visibleLocations = app.locations.filter((l) => !l.archived && (app.isAdmin || app.role === 'advisor' || app.managedLocationIds.includes(l.id)));

  const payById = useMemo(() => {
    const out = new Map<string, PayResult>();
    if (!app.canSeePay) return out;
    const byMember = new Map<string, Timesheet[]>();
    for (const t of list) if (t.clock_out) (byMember.get(t.member_id) || byMember.set(t.member_id, []).get(t.member_id)!).push(t);
    for (const [mid, ts] of byMember) {
      for (const [id, r] of app.payBlocks(mid, ts.map((t) => ({ id: t.id, start: t.clock_in, end: t.clock_out!, break_minutes: t.break_minutes })))) out.set(id, r);
    }
    return out;
  }, [list, app]);

  const rows: Row[] = useMemo(() => list
    .filter((t) => (!locFilter || t.location_id === locFilter) && (!statusFilter || t.status === statusFilter))
    .map((t) => {
      const shift = shifts.find((s) => s.id === t.shift_id);
      const hours = paidHours(t.clock_in, t.clock_out, t.break_minutes);
      const flags: string[] = [];
      let varianceMin: number | null = null;
      if (!t.clock_out) flags.push('Still clocked in');
      if (!shift) flags.push('Unscheduled');
      else {
        const late = (new Date(t.clock_in).getTime() - new Date(shift.start_at).getTime()) / 60000;
        if (late > VARIANCE_OK_MIN) flags.push(`Late ${Math.round(late)} min`);
        if (t.clock_out && !shift.until_required) {
          const sched = paidHours(shift.start_at, shift.end_at, shift.break_minutes);
          varianceMin = Math.round((hours - sched) * 60);
          if (Math.abs(varianceMin) > VARIANCE_OK_MIN) flags.push(`${varianceMin > 0 ? '+' : ''}${varianceMin} min vs roster`);
        }
      }
      const st = (biz.settings || {}) as Record<string, string>;
      const bAfter = Number(st.break_after_hours ?? 5), bMin = Number(st.break_min_minutes ?? 30);
      if (t.clock_out && bAfter > 0 && hours > bAfter && t.break_minutes < bMin && t.break_answer !== 'not_needed') flags.push(t.break_minutes ? 'Short break' : 'No break');
      if (t.break_answer === 'took_unrecorded') flags.push('Says break not recorded');
      if (t.break_answer === 'no_break') flags.push('Says no break given');
      if (hours > 12) flags.push('Long shift');
      if (t.source === 'manual') flags.push('Manual');
      const pay = payById.get(t.id);
      if (pay?.notes.some((n) => n.startsWith('Overtime'))) flags.push('Overtime');
      return { ...t, shift, hours, flags, varianceMin, rate: app.pay[t.member_id] || 0, pay, cost: pay?.amount ?? 0 };
    }), [list, shifts, locFilter, statusFilter, app.pay, payById]);

  const pending = rows.filter((r) => r.status === 'pending' && canEdit(r));
  const matching = pending.filter((r) => r.flags.length === 0);
  const totalHours = rows.reduce((h, r) => h + r.hours, 0);
  const totalCost = rows.reduce((c, r) => c + r.cost, 0);

  const setStatus = async (ids: string[], status: Timesheet['status']) => {
    if (!ids.length) return;
    setBusy(true);
    const { error } = await supabase.from('rs_timesheets').update({ status }).in('id', ids);
    setBusy(false);
    if (error) return app.toast(errMsg(error), 'error');
    app.toast(`${ids.length} timesheet${ids.length === 1 ? '' : 's'} ${status}`);
    load();
  };

  const openEdit = (t?: Row) => {
    if (t) setEditing({ ...t, _date: localDate(t.clock_in, tz), _in: localTime(t.clock_in, tz), _outDate: t.clock_out ? localDate(t.clock_out, tz) : localDate(t.clock_in, tz), _out: t.clock_out ? localTime(t.clock_out, tz) : '', edit_reason: '' });
    else setEditing({ business_id: biz.id, member_id: '', location_id: locFilter || visibleLocations[0]?.id, area_id: null, break_minutes: 0, _date: today(tz), _in: '16:00', _outDate: today(tz), _out: '20:00', source: 'manual', edit_reason: '' });
  };

  const saveEdit = async () => {
    if (!editing) return;
    if (!editing.member_id) return app.toast('Choose a staff member', 'error');
    if (!editing.edit_reason?.trim()) return app.toast('Add a reason for the change', 'error');
    const clock_in = zoned(editing._date!, editing._in!, tz);
    let clock_out: string | null = editing._out ? zoned(editing._outDate || editing._date!, editing._out, tz) : null;
    if (clock_out && clock_out <= clock_in && (editing._outDate || editing._date) === editing._date) clock_out = zoned(addDays(editing._date!, 1), editing._out!, tz);
    const area = editing.area_id ? app.areas.find((a) => a.id === editing.area_id) : null;
    const row = {
      member_id: editing.member_id, clock_in, clock_out, break_minutes: Number(editing.break_minutes) || 0,
      area_id: editing.area_id || null, location_id: area?.location_id || editing.location_id, notes: editing.notes || null,
      edit_reason: editing.edit_reason.trim(),
    };
    setBusy(true);
    const { error } = editing.id
      ? await supabase.from('rs_timesheets').update(row).eq('id', editing.id)
      : await supabase.from('rs_timesheets').insert({ ...row, business_id: biz.id, source: 'manual', status: clock_out ? 'pending' : 'open' });
    setBusy(false);
    if (error) return app.toast(errMsg(error), 'error');
    setEditing(null); load();
  };

  const exportCsv = (onlyApproved: boolean) => {
    const src = rows.filter((r) => r.clock_out && (!onlyApproved || r.status === 'approved'));
    if (!src.length) return app.toast(onlyApproved ? 'No approved timesheets in this period' : 'Nothing to export', 'error');
    const head = ['Employee', 'Email', 'Employment type', 'Date', 'Location', 'Area', 'Start', 'End', 'Break (min)', 'Hours',
      ...(app.canSeePay ? ['Base rate', 'Gross pay'] : []), 'Status', 'Notes'];
    const esc = (v: unknown) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const lines = src.map((r) => {
      const m = app.members.find((x) => x.id === r.member_id);
      return [m?.display_name, app.privates[r.member_id]?.email || '', m?.employment_type, localDate(r.clock_in, tz), locName(r.location_id), areaName(r.area_id),
        localTime(r.clock_in, tz), localTime(r.clock_out!, tz), r.break_minutes, r.hours.toFixed(2),
        ...(app.canSeePay ? [r.rate.toFixed(2), r.cost.toFixed(2)] : []), r.status, r.notes || ''].map(esc).join(',');
    });
    const blob = new Blob([[head.join(','), ...lines].join('\n')], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `timesheets-${start}-to-${addDays(start, len - 1)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const exportPayLines = () => {
    const src = rows.filter((r) => r.clock_out && r.status === 'approved' && r.pay);
    if (!src.length) return app.toast('No approved timesheets with pay rates in this period', 'error');
    const esc = (v: unknown) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const head = ['Employee', 'Email', 'Date', 'Pay item', 'Hours', 'Rate', 'Amount', 'Explanation'];
    const lines: string[] = [];
    for (const r of src) for (const l of r.pay!.lines) {
      lines.push([name(r.member_id), app.privates[r.member_id]?.email || '', localDate(r.clock_in, tz), l.label, l.hours.toFixed(2), l.rate.toFixed(4), l.amount.toFixed(2), l.explain].map(esc).join(','));
    }
    const blob = new Blob([[head.join(','), ...lines].join('\n')], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `pay-lines-${start}-to-${addDays(start, len - 1)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const managerClockOut = async (id: string) => {
    const { error } = await supabase.rpc('rs_manager_clock_out', { p_timesheet: id });
    if (error) return app.toast(errMsg(error), 'error');
    app.toast('Clocked out'); setEditing(null); load();
  };

  const exportMyob = () => {
    const src = rows.filter((r) => r.clock_out && r.status === 'approved' && r.pay);
    if (!src.length) return app.toast('No approved timesheets with pay rates in this period', 'error');
    const missing = [...new Set(src.filter((r) => !app.payInfo[r.member_id]?.payroll_id).map((r) => name(r.member_id)))];
    const map = (((biz.settings || {}) as Record<string, unknown>).myob_categories || {}) as Record<string, string>;
    const txt = myobTimesheetFile(src.map((r) => ({ name: name(r.member_id), cardId: app.payInfo[r.member_id]?.payroll_id || null, clockIn: r.clock_in, pay: r.pay!, notes: r.notes })), tz, map);
    const blob = new Blob([txt], { type: 'text/plain' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `myob-timesheets-${start}-to-${addDays(start, len - 1)}.txt`;
    a.click();
    URL.revokeObjectURL(a.href);
    app.toast(missing.length ? `Exported. No MYOB card ID for: ${missing.join(', ')} (MYOB will match them by name).` : 'Exported for MYOB. Import it under Import and export data, Timesheets.');
  };

  const toggle = (id: string) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const staffOptions = app.members.filter((m) => m.status !== 'archived' && m.role !== 'advisor');

  return (
    <>
      <div className="page-head">
        <h1>Timesheets</h1>
        <div className="row">
          {app.isManager && <button onClick={() => openEdit()}>Add timesheet</button>}
          <button onClick={() => exportCsv(false)}>Export all (CSV)</button>
          {app.canSeePay && <button className="primary" onClick={exportMyob} title="Tab-separated file for MYOB's timesheet import">Export to MYOB</button>}
          {app.canSeePay && <button onClick={exportPayLines} title="One line per pay item, ready to map to earnings rates in Xero, MYOB or Employment Hero">Export pay lines</button>}
          <button onClick={() => exportCsv(true)}>Export approved (CSV)</button>
        </div>
      </div>

      <div className="stats">
        <Stat k="Timesheets" v={rows.length} />
        <Stat k="Hours" v={fmtHours(totalHours)} />
        {app.canSeePay && <Stat k="Gross pay (pay rules)" v={fmtMoney(totalCost)} />}
        <Stat k="Waiting for approval" v={rows.filter((r) => r.status === 'pending').length} />
        <Stat k="Still clocked in" v={rows.filter((r) => r.status === 'open').length} />
      </div>

      <div className="roster-toolbar">
        <div className="seg">
          <button onClick={() => setStart(addDays(start, -len))}>Prev</button>
          <button onClick={() => setStart(startOfWeek(today(tz), biz.week_start))}>This period</button>
          <button onClick={() => setStart(addDays(start, len))}>Next</button>
        </div>
        <strong>{fmtDay(start, 'd MMM')} – {fmtDay(addDays(start, len - 1), 'd MMM yyyy')}</strong>
        <span className="grow" />
        <select className="inline" value={locFilter} onChange={(e) => setLocFilter(e.target.value)} aria-label="Location">
          <option value="">All locations</option>
          {visibleLocations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
        <select className="inline" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} aria-label="Status">
          <option value="">All statuses</option><option value="open">Clocked in</option><option value="pending">Pending</option>
          <option value="approved">Approved</option><option value="rejected">Rejected</option>
        </select>
      </div>

      {app.isManager && pending.length > 0 && (
        <div className="row" style={{ marginBottom: 10 }}>
          <button onClick={() => setStatus([...selected], 'approved')} disabled={busy || !selected.size}>Approve selected ({selected.size})</button>
          <button onClick={() => setStatus(matching.map((r) => r.id), 'approved')} disabled={busy || !matching.length}
            title={`Approves pending timesheets within ${VARIANCE_OK_MIN} minutes of the roster with no flags`}>
            Approve all matching roster ({matching.length})
          </button>
        </div>
      )}

      <div className="card flush table-wrap">
        {rows.length === 0 ? <Empty>No timesheets in this period.</Empty> : (
          <table className="t">
            <thead><tr>
              {app.isManager && <th style={{ width: 30 }}><input type="checkbox" aria-label="Select all pending"
                checked={pending.length > 0 && pending.every((p) => selected.has(p.id))}
                onChange={(e) => setSelected(e.target.checked ? new Set(pending.map((p) => p.id)) : new Set())} /></th>}
              <th>Staff</th><th>Date</th><th>Rostered</th><th>Actual</th><th className="right">Break</th><th className="right">Hours</th>
              {app.canSeePay && <th className="right">Cost</th>}<th>Flags</th><th>Status</th>
            </tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className={canEdit(r) && app.isManager ? 'click' : ''} onClick={() => canEdit(r) && app.isManager && openEdit(r)}>
                  {app.isManager && <td onClick={(e) => e.stopPropagation()}>{r.status === 'pending' && canEdit(r) && <input type="checkbox" checked={selected.has(r.id)} onChange={() => toggle(r.id)} aria-label="Select" />}</td>}
                  <td><strong>{name(r.member_id)}</strong><div className="muted small">{areaName(r.area_id) || locName(r.location_id)}</div></td>
                  <td className="nowrap">{fmtDay(localDate(r.clock_in, tz), 'EEE d MMM')}</td>
                  <td className="nowrap muted">{r.shift ? `${fmtTime(r.shift.start_at, tz)} – ${r.shift.until_required ? 'until req.' : fmtTime(r.shift.end_at, tz)}` : '—'}</td>
                  <td className="nowrap">{fmtTime(r.clock_in, tz)} – {r.clock_out ? fmtTime(r.clock_out, tz) : 'now'}</td>
                  <td className="right">{r.break_minutes}m</td>
                  <td className="right">{fmtHours(r.hours)}</td>
                  {app.canSeePay && <td className="right">{fmtMoney(r.cost)}</td>}
                  <td>{r.flags.map((f) => <span key={f} className="badge warn" style={{ marginRight: 4 }}>{f}</span>)}</td>
                  <td>{r.status === 'open' && canEdit(r) && app.isManager
                    ? <button className="go sm" onClick={(e) => { e.stopPropagation(); managerClockOut(r.id); }}>Clock out</button>
                    : <StatusBadge s={r.status} />}{r.auto_approved && r.status === 'approved' && <div className="muted small">Auto</div>}{r.source === 'kiosk' && <div className="muted small">Kiosk</div>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {editing && (
        <Modal title={editing.id ? `Timesheet: ${name(editing.member_id!)}` : 'Add timesheet'} onClose={() => setEditing(null)}
          footer={<>
            {editing.id && editing.status === 'open' && <button className="go" onClick={() => managerClockOut(editing.id!)}>Clock out now</button>}
            {editing.id && editing.status !== 'approved' && editing.clock_out && <button onClick={() => { setStatus([editing.id!], 'approved'); setEditing(null); }}>Approve</button>}
            {editing.id && editing.status === 'approved' && <button onClick={() => { setStatus([editing.id!], 'pending'); setEditing(null); }}>Unapprove</button>}
            {editing.id && editing.status === 'pending' && <button className="danger" onClick={() => { setStatus([editing.id!], 'rejected'); setEditing(null); }}>Reject</button>}
            <span className="grow" />
            <button onClick={() => setEditing(null)}>Cancel</button>
            <button className="primary" onClick={saveEdit} disabled={busy || editing.status === 'approved'}>Save changes</button>
          </>}>
          {editing.status === 'approved' && <div className="alert info">Approved timesheets are locked. Unapprove to edit.</div>}
          {!editing.id && (
            <Field label="Staff member">
              <select value={editing.member_id || ''} onChange={(e) => setEditing({ ...editing, member_id: e.target.value })}>
                <option value="">Choose…</option>
                {staffOptions.map((m) => <option key={m.id} value={m.id}>{m.display_name}</option>)}
              </select>
            </Field>
          )}
          <Field label="Area">
            <select value={editing.area_id || ''} onChange={(e) => setEditing({ ...editing, area_id: e.target.value || null })}>
              <option value="">No area</option>
              {app.areas.filter((a) => app.managedAreaIds.includes(a.id)).map((a) => <option key={a.id} value={a.id}>{a.name} ({locName(a.location_id)})</option>)}
            </select>
          </Field>
          <div className="grid2">
            <Field label="Start date"><input type="date" value={editing._date} onChange={(e) => setEditing({ ...editing, _date: e.target.value, _outDate: e.target.value })} /></Field>
            <Field label="Start time"><input type="time" value={editing._in} onChange={(e) => setEditing({ ...editing, _in: e.target.value })} /></Field>
            <Field label="Finish date"><input type="date" value={editing._outDate} onChange={(e) => setEditing({ ...editing, _outDate: e.target.value })} /></Field>
            <Field label="Finish time"><input type="time" value={editing._out} onChange={(e) => setEditing({ ...editing, _out: e.target.value })} /></Field>
            <Field label="Unpaid break (minutes)"><input type="number" min={0} value={editing.break_minutes ?? 0} onChange={(e) => setEditing({ ...editing, break_minutes: Number(e.target.value) })} /></Field>
          </div>
          <Field label="Notes"><input value={editing.notes || ''} onChange={(e) => setEditing({ ...editing, notes: e.target.value })} /></Field>
          <Field label="Reason for change (kept in the audit log)"><input required value={editing.edit_reason || ''} onChange={(e) => setEditing({ ...editing, edit_reason: e.target.value })} placeholder="e.g. Forgot to clock out" /></Field>
          {editing.id && <KioskPhotos timesheetId={editing.id} />}
          {editing.id && app.canSeePay && payById.get(editing.id) && <PayBreakdown pay={payById.get(editing.id)!} />}
          {editing.in_lat != null && <div className="muted small">Clock-in location recorded ({editing.in_lat.toFixed(4)}, {editing.in_lng?.toFixed(4)}).</div>}
        </Modal>
      )}
    </>
  );
}

function KioskPhotos({ timesheetId }: { timesheetId: string }) {
  const [photos, setPhotos] = useState<{ kind: string; image: string; created_at: string; logo_check?: string | null }[]>([]);
  useEffect(() => {
    supabase.from('rs_kiosk_photos').select('kind, image, created_at, logo_check').eq('timesheet_id', timesheetId).then(({ data }) => setPhotos(data || []));
  }, [timesheetId]);
  if (!photos.length) return null;
  return (
    <div className="row">
      {photos.map((p) => (
        <figure key={p.kind} style={{ margin: 0 }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={p.image} alt={`Clock-${p.kind} photo`} style={{ width: 120, borderRadius: 6, border: '1px solid var(--line)' }} />
          <figcaption className="muted small">Clock {p.kind}{p.logo_check === 'review' || p.logo_check === 'unchecked' ? <span className="badge warn" style={{ marginLeft: 6 }}>Check logo</span> : p.logo_check === 'pass' ? <span className="badge ok" style={{ marginLeft: 6 }}>Logo seen</span> : null}</figcaption>
        </figure>
      ))}
    </div>
  );
}

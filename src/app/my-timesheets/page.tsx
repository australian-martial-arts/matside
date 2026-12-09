'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Shell } from '@/components/Shell';
import { Empty, Field, Modal, StatusBadge } from '@/components/ui';
import { PayBreakdown } from '@/components/PayBreakdown';
import { useApp } from '@/lib/app';
import { supabase, errMsg } from '@/lib/supabase';
import { addDays, fmtDay, fmtTime, localDate, localTime, paidHours, startOfWeek, zoned } from '@/lib/time';
import type { Timesheet } from '@/lib/types';

export default function MyTimesheetsPage() {
  return <Shell><MyTimesheets /></Shell>;
}

const hm = (h: number) => `${Math.floor(h)} hrs ${Math.round((h % 1) * 60)} min.`;

function MyTimesheets() {
  const app = useApp();
  const biz = app.business!;
  const tz = biz.timezone;
  const me = app.me;
  const [list, setList] = useState<Timesheet[]>([]);
  const [open, setOpen] = useState<Timesheet | null>(null);
  const [edit, setEdit] = useState<{ date: string; start: string; endDate: string; end: string; brk: string; notes: string; reason: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const startEdit = (t: Timesheet) => setEdit({
    date: localDate(t.clock_in, tz), start: localTime(t.clock_in, tz), endDate: localDate(t.clock_out!, tz), end: localTime(t.clock_out!, tz),
    brk: String(t.break_minutes || 0), notes: t.notes || '', reason: '',
  });
  const saveEdit = async () => {
    if (!open || !edit) return;
    const cin = zoned(edit.date, edit.start, tz);
    let cout = zoned(edit.endDate, edit.end, tz);
    if (cout <= cin && edit.endDate === edit.date) cout = zoned(addDays(edit.date, 1), edit.end, tz); // finished after midnight
    setBusy(true);
    const { data, error } = await supabase.rpc('rs_edit_my_timesheet', { p_id: open.id, p_clock_in: cin, p_clock_out: cout, p_break: Number(edit.brk) || 0, p_notes: edit.notes, p_reason: edit.reason });
    setBusy(false);
    if (error) return app.toast(errMsg(error), 'error');
    app.toast('Timesheet sent to your manager');
    setEdit(null); setOpen(data as Timesheet); load();
  };

  const load = useCallback(async () => {
    if (!me) return;
    const { data } = await supabase.from('rs_timesheets').select('*').eq('member_id', me.id).order('clock_in', { ascending: false }).limit(120);
    setList((data || []) as Timesheet[]);
  }, [me]);
  useEffect(() => { load(); }, [load]);

  const pay = useMemo(() => (me && app.payInfo[me.id]
    ? app.payBlocks(me.id, list.filter((t) => t.clock_out).map((t) => ({ id: t.id, start: t.clock_in, end: t.clock_out!, break_minutes: t.break_minutes })))
    : new Map()), [me, list, app]);

  if (!me) return <div className="card">You need a staff profile to see timesheets.</div>;

  const weeks = new Map<string, Timesheet[]>();
  for (const t of list) {
    const w = startOfWeek(localDate(t.clock_in, tz), biz.week_start);
    (weeks.get(w) || weeks.set(w, []).get(w)!).push(t);
  }
  const area = (id: string | null) => app.areas.find((a) => a.id === id)?.name || 'Unscheduled';
  const loc = (id: string) => app.locations.find((l) => l.id === id)?.name || '';

  return (
    <div style={{ maxWidth: 760 }}>
      <div className="page-head"><h1>My timesheets</h1></div>
      {list.length === 0 && <div className="card"><Empty>No timesheets yet. They appear here once you start a shift.</Empty></div>}
      <div className="stack">
        {[...weeks.entries()].map(([w, ts]) => {
          const total = ts.reduce((h, t) => h + paidHours(t.clock_in, t.clock_out, t.break_minutes), 0);
          return (
            <div key={w} className="card flush">
              <div className="week-head">{fmtDay(w, 'd')}–{fmtDay(addDays(w, 6), 'd MMM yyyy')}<span>{hm(total)}</span></div>
              {ts.map((t) => (
                <div key={t.id} onClick={() => setOpen(t)} style={{ padding: '13px 18px', borderBottom: '1px solid var(--line-2)', cursor: 'pointer' }}>
                  <div style={{ fontWeight: 650, fontSize: 16 }}>{fmtDay(localDate(t.clock_in, tz), 'EEE, d MMM')}</div>
                  <div style={{ fontSize: 15.5 }}>{fmtTime(t.clock_in, tz)} – {t.clock_out ? fmtTime(t.clock_out, tz) : 'now'} · {t.break_minutes}m break</div>
                  <div className="muted small">{area(t.area_id)}, {biz.name} {loc(t.location_id)}</div>
                  <div style={{ marginTop: 6 }}><StatusBadge s={t.status} /></div>
                </div>
              ))}
            </div>
          );
        })}
      </div>
      {open && (
        <Modal title="Timesheet" onClose={() => { setOpen(null); setEdit(null); }}
          footer={edit ? <><button onClick={() => setEdit(null)}>Cancel</button><button className="primary" disabled={busy} onClick={saveEdit}>{busy ? 'Saving…' : 'Save'}</button></>
            : open.status !== 'approved' && open.clock_out && app.can('edit_timesheets') ? <><button onClick={() => setOpen(null)}>Close</button><button className="primary" onClick={() => startEdit(open)}>Edit</button></> : undefined}>
          <div className="row" style={{ justifyContent: 'center' }}><StatusBadge s={open.status} /></div>
          {edit ? (
            <div className="stack">
              <div className="grid2">
                <Field label="Date"><input type="date" value={edit.date} onChange={(e) => setEdit({ ...edit, date: e.target.value, endDate: e.target.value })} /></Field>
                <Field label="Break (minutes)"><input type="number" min={0} step={5} value={edit.brk} onChange={(e) => setEdit({ ...edit, brk: e.target.value })} /></Field>
                <Field label="Start"><input type="time" value={edit.start} onChange={(e) => setEdit({ ...edit, start: e.target.value })} /></Field>
                <Field label="End"><input type="time" value={edit.end} onChange={(e) => setEdit({ ...edit, end: e.target.value })} /></Field>
              </div>
              <Field label="Notes"><input value={edit.notes} onChange={(e) => setEdit({ ...edit, notes: e.target.value })} /></Field>
              <Field label="What changed and why"><input value={edit.reason} placeholder="e.g. Forgot to clock out, finished at 8:30" onChange={(e) => setEdit({ ...edit, reason: e.target.value })} /></Field>
            </div>
          ) : <>
          <div className="list">
            <div className="item"><span className="muted" style={{ width: 90 }}>Date</span><strong>{fmtDay(localDate(open.clock_in, tz), 'EEEE d MMMM')}</strong></div>
            <div className="item"><span className="muted" style={{ width: 90 }}>Time</span><strong>{fmtTime(open.clock_in, tz)} – {open.clock_out ? fmtTime(open.clock_out, tz) : 'now'}</strong>
              <span className="badge info" style={{ marginLeft: 'auto' }}>{paidHours(open.clock_in, open.clock_out, open.break_minutes).toFixed(2)} h</span></div>
            <div className="item"><span className="muted" style={{ width: 90 }}>Where</span><div>{area(open.area_id)}<div className="muted small">{biz.name} {loc(open.location_id)}</div></div></div>
            <div className="item"><span className="muted" style={{ width: 90 }}>Break</span>{open.break_minutes} minutes</div>
            {open.notes && <div className="item"><span className="muted" style={{ width: 90 }}>Notes</span>{open.notes}</div>}
          </div>
          {pay.get(open.id) && <PayBreakdown pay={pay.get(open.id)!} />}
          {open.edit_reason && open.edit_reason !== 'Imported from Deputy' && <p className="muted small" style={{ margin: 0 }}>Changed: {open.edit_reason}</p>}
          </>}
        </Modal>
      )}
    </div>
  );
}

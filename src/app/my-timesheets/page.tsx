'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Shell } from '@/components/Shell';
import { Empty, Modal, StatusBadge } from '@/components/ui';
import { PayBreakdown } from '@/components/PayBreakdown';
import { useApp } from '@/lib/app';
import { supabase } from '@/lib/supabase';
import { addDays, fmtDay, fmtTime, localDate, paidHours, startOfWeek } from '@/lib/time';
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
        <Modal title="Timesheet" onClose={() => setOpen(null)}>
          <div className="row" style={{ justifyContent: 'center' }}><StatusBadge s={open.status} /></div>
          <div className="list">
            <div className="item"><span className="muted" style={{ width: 90 }}>Date</span><strong>{fmtDay(localDate(open.clock_in, tz), 'EEEE d MMMM')}</strong></div>
            <div className="item"><span className="muted" style={{ width: 90 }}>Time</span><strong>{fmtTime(open.clock_in, tz)} – {open.clock_out ? fmtTime(open.clock_out, tz) : 'now'}</strong>
              <span className="badge info" style={{ marginLeft: 'auto' }}>{paidHours(open.clock_in, open.clock_out, open.break_minutes).toFixed(2)} h</span></div>
            <div className="item"><span className="muted" style={{ width: 90 }}>Where</span><div>{area(open.area_id)}<div className="muted small">{biz.name} {loc(open.location_id)}</div></div></div>
            <div className="item"><span className="muted" style={{ width: 90 }}>Break</span>{open.break_minutes} minutes</div>
            {open.notes && <div className="item"><span className="muted" style={{ width: 90 }}>Notes</span>{open.notes}</div>}
          </div>
          {pay.get(open.id) && <PayBreakdown pay={pay.get(open.id)!} />}
          {open.status !== 'approved' && <p className="muted small" style={{ margin: 0 }}>Something wrong? Ask your manager to fix it. Changes are recorded with a reason.</p>}
        </Modal>
      )}
    </div>
  );
}

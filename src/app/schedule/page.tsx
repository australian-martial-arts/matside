'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Shell } from '@/components/Shell';
import { Empty, Modal } from '@/components/ui';
import { useApp } from '@/lib/app';
import { supabase } from '@/lib/supabase';
import { addDays, fmtDay, fmtTime, localDate, range, startOfWeek, today, zoned } from '@/lib/time';
import type { Shift } from '@/lib/types';

export default function SchedulePage() {
  return <Shell><Schedule /></Shell>;
}

function Schedule() {
  const app = useApp();
  const biz = app.business!;
  const tz = biz.timezone;
  const me = app.me;
  const [mode, setMode] = useState<'week' | 'day'>('week');
  const [week, setWeek] = useState(() => startOfWeek(today(tz), biz.week_start));
  const [day, setDay] = useState(() => today(tz));
  const myLocs = me && (app.memberLocations[me.id] || []).length ? app.memberLocations[me.id] : app.locations.map((l) => l.id);
  const locs = app.locations.filter((l) => !l.archived && (app.isManager || myLocs.includes(l.id)));
  const [loc, setLoc] = useState(locs[0]?.id || '');
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [open, setOpen] = useState<Shift | null>(null);

  const dates = range(week, 7);
  const load = useCallback(async () => {
    const { data } = await supabase.from('rs_shifts').select('*').eq('business_id', biz.id)
      .gte('start_at', zoned(week, '00:00', tz)).lt('start_at', zoned(addDays(week, 7), '00:00', tz)).order('start_at');
    setShifts(((data || []) as Shift[]).filter((s) => s.published_at || app.isManager));
  }, [biz.id, week, tz, app.isManager]);
  useEffect(() => { load(); }, [load]);

  const inLoc = shifts.filter((s) => !loc || s.location_id === loc);
  const area = (id: string) => app.areas.find((a) => a.id === id);
  const name = (id: string | null) => (id ? app.members.find((m) => m.id === id)?.display_name || '' : 'Open shift');
  const first = (n: string) => n.split(' ')[0];
  const byDay = useMemo(() => Object.fromEntries(dates.map((d) => [d, inLoc.filter((s) => localDate(s.start_at, tz) === d)])), [dates, inLoc, tz]);
  const t = today(tz);

  const Block = ({ s, wide }: { s: Shift; wide?: boolean }) => (
    <div className={`block ${s.member_id === me?.id ? 'mine' : ''} ${s.member_id ? '' : 'open'}`} style={{ ['--c' as string]: area(s.area_id)?.colour || '#22A447', cursor: 'pointer', opacity: s.published_at ? 1 : 0.6 }} onClick={() => setOpen(s)}>
      <div className="tm">{fmtTime(s.start_at, tz)}</div>
      <div className="tm">{s.until_required ? 'until req.' : fmtTime(s.end_at, tz)}</div>
      <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: wide ? 'normal' : 'nowrap' }}>{wide ? name(s.member_id) : first(name(s.member_id))}</div>
      {wide && <div style={{ opacity: .8 }}>{area(s.area_id)?.name}</div>}
    </div>
  );

  return (
    <div>
      <div className="page-head">
        <div className="row">
          <div className="seg"><button className={mode === 'week' ? 'on' : ''} onClick={() => setMode('week')}>Week</button><button className={mode === 'day' ? 'on' : ''} onClick={() => setMode('day')}>Day</button></div>
          {locs.length > 1 && <select className="inline" value={loc} onChange={(e) => setLoc(e.target.value)} style={{ borderRadius: 999 }}>{locs.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select>}
        </div>
        <div className="row">
          <div className="seg"><button onClick={() => { setWeek(addDays(week, -7)); setDay(addDays(day, -7)); }}>Prev</button><button onClick={() => { setWeek(startOfWeek(t, biz.week_start)); setDay(t); }}>Today</button><button onClick={() => { setWeek(addDays(week, 7)); setDay(addDays(day, 7)); }}>Next</button></div>
          {app.isManager && <Link href="/roster/" className="btn primary">Edit roster</Link>}
        </div>
      </div>
      <div className="card" style={{ padding: '8px 10px 12px' }}>
        <div className="datestrip">
          {dates.map((d) => (
            <button key={d} className={`${mode === 'day' && d === day ? 'on' : ''} ${d === t ? 'today' : ''}`} onClick={() => { setDay(d); setMode('day'); }}>
              <small>{fmtDay(d, 'EEE')}</small><b>{fmtDay(d, 'd')}</b><small>{fmtDay(d, 'MMM')}</small>
            </button>
          ))}
        </div>
        {mode === 'week' ? (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 4 }}>
            {dates.map((d) => (
              <div key={d} className="blocks" style={{ alignContent: 'start', background: d === t ? 'rgba(123,97,255,.08)' : undefined, borderRadius: 8, padding: 2, minHeight: 120 }}>
                {byDay[d].map((s) => <Block key={s.id} s={s} />)}
              </div>
            ))}
          </div>
        ) : (
          <div className="stack" style={{ gap: 12 }}>
            {byDay[day]?.length ? app.areas.filter((a) => (!loc || a.location_id === loc) && byDay[day].some((s) => s.area_id === a.id)).map((a) => (
              <div key={a.id}>
                <div className="row" style={{ marginBottom: 6 }}><span className="dot" style={{ background: a.colour }} /><strong>{a.name}</strong></div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(130px, 1fr))', gap: 6 }}>
                  {byDay[day].filter((s) => s.area_id === a.id).map((s) => <Block key={s.id} s={s} wide />)}
                </div>
              </div>
            )) : <Empty>No shifts on {fmtDay(day, 'EEEE d MMMM')}.</Empty>}
          </div>
        )}
      </div>
      <p className="muted small" style={{ marginTop: 8 }}>Your shifts have a white outline. Dashed blocks are open shifts you can claim{app.isManager ? '; faded blocks are drafts only managers can see' : ''}.</p>
      {open && (
        <Modal title="Shift details" onClose={() => setOpen(null)} footer={<>
          {open.member_id === me?.id && <Link href="/shifts/" className="btn">Swap or give away</Link>}
          {!open.member_id && open.published_at && <Link href="/shifts/#open" className="btn primary">Claim this shift</Link>}
          {app.isManager && <Link href="/roster/" className="btn">Edit on roster</Link>}
          <button onClick={() => setOpen(null)}>Close</button>
        </>}>
          <div className="list">
            <div className="item"><span className="muted" style={{ width: 80 }}>When</span><div><strong>{fmtDay(localDate(open.start_at, tz), 'EEEE d MMMM')}</strong><div>{fmtTime(open.start_at, tz)} – {open.until_required ? 'until required' : fmtTime(open.end_at, tz)}</div></div></div>
            <div className="item"><span className="muted" style={{ width: 80 }}>Who</span>{name(open.member_id)}</div>
            <div className="item"><span className="muted" style={{ width: 80 }}>Where</span><div>{area(open.area_id)?.name}<div className="muted small">{biz.name} {app.locations.find((l) => l.id === open.location_id)?.name}</div></div></div>
            {open.break_minutes > 0 && <div className="item"><span className="muted" style={{ width: 80 }}>Break</span>{open.break_minutes} minutes</div>}
            {open.notes && <div className="item"><span className="muted" style={{ width: 80 }}>Notes</span>{open.notes}</div>}
          </div>
        </Modal>
      )}
    </div>
  );
}

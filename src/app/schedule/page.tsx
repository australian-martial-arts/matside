'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Shell, initials } from '@/components/Shell';
import { Empty, Modal } from '@/components/ui';
import { LocationPill, DateNav } from '@/components/LocationPill';
import { useApp } from '@/lib/app';
import { supabase } from '@/lib/supabase';
import { addDays, fmtDay, fmtTime, localDate, paidHours, range, startOfWeek, today, zoned } from '@/lib/time';
import type { Shift } from '@/lib/types';

export default function SchedulePage() {
  return <Shell><Schedule /></Shell>;
}

const hm = (h: number) => { const m = Math.round(h * 60); return `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ''}`; };
const shortTime = (s: string) => s.replace(':00', '');

function Schedule() {
  const app = useApp();
  const biz = app.business!;
  const tz = biz.timezone;
  const me = app.me;
  const t = today(tz);
  const [mode, setMode] = useState<'week' | 'day'>('day');
  const [week, setWeek] = useState(() => startOfWeek(t, biz.week_start));
  const [day, setDay] = useState(t);
  const [mine, setMine] = useState(false);
  const myLocs = me && (app.memberLocations[me.id] || []).length ? app.memberLocations[me.id] : app.locations.map((l) => l.id);
  const locs = app.locations.filter((l) => !l.archived && (app.isManager || myLocs.includes(l.id)));
  const [loc, setLoc] = useState(() => { try { return localStorage.getItem('matside-sched-loc') || ''; } catch { return ''; } });
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState<Shift | null>(null);

  // Phones get the day list, bigger screens the week columns
  useEffect(() => { if (window.matchMedia('(min-width: 861px)').matches) setMode('week'); }, []);
  // Default to the person's own location
  useEffect(() => { if (locs.length && !locs.some((l) => l.id === loc)) setLoc(locs[0].id); }, [locs, loc]);
  const chooseLoc = (id: string) => { setLoc(id); try { localStorage.setItem('matside-sched-loc', id); } catch { /* ignore */ } };

  const dates = range(week, 7);
  const load = useCallback(async () => {
    setLoading(true);
    const { data } = await supabase.from('rs_shifts').select('*').eq('business_id', biz.id)
      .gte('start_at', zoned(week, '00:00', tz)).lt('start_at', zoned(addDays(week, 7), '00:00', tz)).order('start_at');
    setShifts(((data || []) as Shift[]).filter((s) => s.published_at || app.isManager));
    setLoading(false);
  }, [biz.id, week, tz, app.isManager]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const ch = supabase.channel(`rs-sched-${biz.id}`).on('postgres_changes', { event: '*', schema: 'public', table: 'rs_shifts', filter: `business_id=eq.${biz.id}` }, () => load()).subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [biz.id, load]);

  const visible = shifts.filter((s) => (!loc || s.location_id === loc) && (!mine || s.member_id === me?.id));
  const area = (id: string) => app.areas.find((a) => a.id === id);
  const name = (id: string | null) => (id ? app.members.find((m) => m.id === id)?.display_name || '' : 'Open shift');
  const byDay = useMemo(() => Object.fromEntries(dates.map((d) => [d, visible.filter((s) => localDate(s.start_at, tz) === d)])), [dates, visible, tz]);

  const go = (n: number) => { setWeek(addDays(week, n * 7)); setDay(addDays(day, n * 7)); };
  const goDay = (d: string) => { setDay(d); const w = startOfWeek(d, biz.week_start); if (w !== week) setWeek(w); };
  const label = mode === 'week' ? `${fmtDay(week, 'd MMM')} – ${fmtDay(addDays(week, 6), 'd MMM')}` : fmtDay(day, 'EEE d MMM');

  const card = (s: Shift) => {
    const a = area(s.area_id);
    return (
      <button key={s.id} className={`dshift ${s.published_at ? '' : 'draft'} ${s.member_id ? '' : 'open'} ${s.member_id === me?.id ? 'me' : ''}`} style={{ ['--c' as string]: a?.colour }} onClick={() => setOpen(s)}>
        <div className="tm">{shortTime(fmtTime(s.start_at, tz))} – {s.until_required ? 'late' : shortTime(fmtTime(s.end_at, tz))}</div>
        <div className="who">{name(s.member_id)}</div>
        <div className="role">{a?.name}</div>
        <div className="tags">{!s.member_id && <span className="tag open">Open</span>}{!s.published_at && <span className="tag draft">Draft</span>}{s.member_id === me?.id && <span className="tag me">You</span>}</div>
      </button>
    );
  };

  const list = byDay[day] || [];
  const areasToday = [...new Set(list.map((s) => s.area_id))].map((id) => area(id)).filter(Boolean).sort((a, b) => (a!.sort_order || 0) - (b!.sort_order || 0) || a!.name.localeCompare(b!.name));

  return (
    <div className="sched">
      <div className="sched-bar">
        <LocationPill locations={locs} value={loc} onChange={chooseLoc} />
        <DateNav label={label} onPrev={() => (mode === 'week' ? go(-1) : goDay(addDays(day, -1)))} onNext={() => (mode === 'week' ? go(1) : goDay(addDays(day, 1)))} onToday={() => { setWeek(startOfWeek(t, biz.week_start)); setDay(t); }} />
        <div className="seg">
          <button className={mode === 'day' ? 'on' : ''} onClick={() => setMode('day')}>Day</button>
          <button className={mode === 'week' ? 'on' : ''} onClick={() => setMode('week')}>Week</button>
        </div>
        <div className="seg">
          <button className={!mine ? 'on' : ''} onClick={() => setMine(false)}>Everyone</button>
          <button className={mine ? 'on' : ''} onClick={() => setMine(true)}>Me</button>
        </div>
        <span className="grow" />
        {app.isManager && <Link href="/roster/" className="btn primary sm">Edit roster</Link>}
      </div>

      {mode === 'day' ? (
        <>
          <div className="day-strip" role="tablist">
            {dates.map((d) => (
              <button key={d} role="tab" aria-selected={d === day} className={`${d === day ? 'on' : ''} ${d === t ? 'today' : ''}`} onClick={() => setDay(d)}>
                <small>{fmtDay(d, 'EEE')}</small><b>{fmtDay(d, 'd')}</b>
                <i className={(byDay[d] || []).length ? 'has' : ''} />
              </button>
            ))}
          </div>
          <div className="day-sum">
            <strong>{fmtDay(day, 'EEEE d MMMM')}</strong>
            <span className="muted small">{list.length} shift{list.length === 1 ? '' : 's'}{list.length ? `, ${hm(list.reduce((h, s) => h + paidHours(s.start_at, s.end_at, s.break_minutes), 0))}` : ''}</span>
          </div>
          {!list.length ? <Empty>{loading ? 'Loading…' : mine ? 'You have no shifts this day.' : 'No shifts this day.'}</Empty> : areasToday.map((a) => (
            <div key={a!.id} className="area-group">
              <div className="area-group-hd"><span className="dot" style={{ background: a!.colour }} />{a!.name}<span className="muted small">{list.filter((s) => s.area_id === a!.id).length}</span></div>
              <div className="shift-rows">
                {list.filter((s) => s.area_id === a!.id).map((s) => (
                  <button key={s.id} className={`shift-row ${s.member_id === me?.id ? 'me' : ''} ${s.member_id ? '' : 'open'} ${s.published_at ? '' : 'draft'}`} onClick={() => setOpen(s)}>
                    <span className="avatar" style={!s.member_id ? { background: 'transparent', border: '1.5px dashed var(--ink-3)', color: 'var(--ink-3)' } : undefined}>{s.member_id ? initials(name(s.member_id)) : '+'}</span>
                    <span className="grow">
                      <span className="nm">{name(s.member_id)}{s.member_id === me?.id && <span className="tag me">You</span>}{!s.published_at && <span className="tag draft">Draft</span>}</span>
                      <span className="tm">{fmtTime(s.start_at, tz)} – {s.until_required ? 'until required' : fmtTime(s.end_at, tz)}</span>
                    </span>
                    <span className="len">{hm(paidHours(s.start_at, s.end_at, s.break_minutes))}</span>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </>
      ) : (
        <div className="dweek-grid sched-week fit" style={{ gridTemplateColumns: 'repeat(7, minmax(150px, 1fr))', ['--days' as string]: 7, opacity: loading ? 0.6 : 1 }}>
          {dates.map((d) => <button key={`h${d}`} className={`dday-hd ${d === t ? 'today' : ''}`} onClick={() => { setDay(d); setMode('day'); }}>{fmtDay(d, 'EEE d')}</button>)}
          {dates.map((d) => <div key={d} className={`dday ${d === t ? 'today' : ''}`} style={{ cursor: 'default' }}>{byDay[d].map(card)}</div>)}
        </div>
      )}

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
            <div className="item"><span className="muted" style={{ width: 80 }}>Where</span><div>{area(open.area_id)?.name}<div className="muted small">{app.locations.find((l) => l.id === open.location_id)?.name}</div></div></div>
            {open.break_minutes > 0 && <div className="item"><span className="muted" style={{ width: 80 }}>Break</span>{open.break_minutes} minutes</div>}
            {open.notes && <div className="item"><span className="muted" style={{ width: 80 }}>Notes</span>{open.notes}</div>}
          </div>
        </Modal>
      )}
    </div>
  );
}

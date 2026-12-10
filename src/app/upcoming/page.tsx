'use client';
import { Fragment, useEffect, useState } from 'react';
import { LessonsNote, ShiftLessons, useMyLessons } from '@/components/ShiftLessons';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Shell } from '@/components/Shell';
import { IBack, IChevron, IMore } from '@/components/Icons';
import { CalendarSheet } from '@/components/CalendarSheet';
import { useApp } from '@/lib/app';
import { supabase } from '@/lib/supabase';
import { addDays, fmtDay, fmtTime, localDate, startOfWeek, today } from '@/lib/time';
import type { Shift } from '@/lib/types';

export default function UpcomingPage() { return <Shell><Upcoming /></Shell>; }

const hrs = (mins: number) => {
  const h = Math.floor(mins / 60), m = mins % 60;
  return [h ? `${h} hr${h === 1 ? '' : 's'}` : '', m ? `${m} min.` : ''].filter(Boolean).join(', ') || '0 hrs';
};

function weekLabel(start: string, thisWeek: string) {
  if (start === thisWeek) return 'This week';
  if (start === addDays(thisWeek, 7)) return 'Next week';
  const end = addDays(start, 6);
  const sy = start.slice(0, 4), ey = end.slice(0, 4), sm = start.slice(5, 7), em = end.slice(5, 7);
  if (sy !== ey) return `${fmtDay(start, 'd MMM yyyy')}–${fmtDay(end, 'd MMM yyyy')}`;
  if (sm !== em) return `${fmtDay(start, 'd MMM')}–${fmtDay(end, 'd MMM yyyy')}`;
  return `${fmtDay(start, 'd')}–${fmtDay(end, 'd MMM yyyy')}`;
}

function Upcoming() {
  const app = useApp();
  const router = useRouter();
  const biz = app.business!;
  const tz = biz.timezone;
  const me = app.me;
  const [shifts, setShifts] = useState<Shift[] | null>(null);
  const [menu, setMenu] = useState(false);
  const lessons = useMyLessons();
  const [cal, setCal] = useState(false);

  useEffect(() => {
    if (!me) return;
    supabase.from('rs_shifts').select('*').eq('member_id', me.id).not('published_at', 'is', null)
      .gte('end_at', new Date().toISOString()).order('start_at').limit(300)
      .then(({ data }) => setShifts((data || []) as Shift[]));
  }, [me]);

  const back = () => { if (window.history.length > 1) router.back(); else router.push('/me/'); };
  const ws = biz.week_start ?? 1;
  const thisWeek = startOfWeek(today(tz), ws);
  const groups: { start: string; items: Shift[]; mins: number }[] = [];
  for (const s of shifts || []) {
    const start = startOfWeek(localDate(s.start_at, tz), ws);
    let g = groups.find((x) => x.start === start);
    if (!g) { g = { start, items: [], mins: 0 }; groups.push(g); }
    g.items.push(s);
    if (!s.until_required) g.mins += Math.round((new Date(s.end_at).getTime() - new Date(s.start_at).getTime()) / 60000);
  }
  const locName = (id: string) => app.locations.find((l) => l.id === id)?.name || '';
  const area = (id: string) => app.areas.find((a) => a.id === id)?.name || '';

  return (
    <div className="upcoming-page">
      <div className="sub-head">
        <button className="icon-btn" aria-label="Back" onClick={back}><IBack /></button>
        <h2>Upcoming Shifts</h2>
        <div className="more-wrap">
          <button className="icon-btn" aria-label="More" aria-expanded={menu} onClick={() => setMenu((m) => !m)}><IMore /></button>
          {menu && <div className="more-menu" role="menu"><button role="menuitem" onClick={() => { setMenu(false); setCal(true); }}>Add to calendar</button></div>}
        </div>
      </div>
      {cal && <CalendarSheet onClose={() => setCal(false)} />}
      <LessonsNote data={lessons} />
      {shifts && groups.length === 0 && <p className="muted">No upcoming shifts published yet.</p>}
      {groups.map((g) => (
        <div key={g.start} className="card week-card">
          <div className="wk-head"><h3>{weekLabel(g.start, thisWeek)}</h3><span className="muted">{hrs(g.mins)}</span></div>
          {g.items.map((s) => (
            <Fragment key={s.id}>
            <Link href={`/shift/?id=${s.id}`} className="shift-line row-link">
              <div className="grow">
                <div className="when">{fmtDay(localDate(s.start_at, tz), 'EEE d MMM')}, {fmtTime(s.start_at, tz)} – {s.until_required ? 'until required' : fmtTime(s.end_at, tz)}</div>
                <div className="where">{area(s.area_id)} · {biz.name} {locName(s.location_id)}</div>
              </div>
              <IChevron className="chev" />
            </Link>
            <ShiftLessons data={lessons} startAt={s.start_at} tz={tz} area={area(s.area_id)} />
            </Fragment>
          ))}
        </div>
      ))}
    </div>
  );
}

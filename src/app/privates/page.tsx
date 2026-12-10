'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Shell } from '@/components/Shell';
import { IBack } from '@/components/Icons';
import { useApp } from '@/lib/app';
import { fmtDay } from '@/lib/time';
import { AMAOS_AVAIL_URL, hm12, loadPrivates, type PvData, type PvSlot } from '@/lib/privates';

export default function PrivatesPage() { return <Shell><Privates /></Shell>; }

const sortSlots = (a: PvSlot, b: PvSlot) => (a.date + a.from).localeCompare(b.date + b.from);

function Privates() {
  const app = useApp();
  const router = useRouter();
  const biz = app.business!;
  const [d, setD] = useState<PvData | null>(null);
  const [month, setMonth] = useState('');
  const [slots, setSlots] = useState<PvSlot[]>([]);

  const load = useCallback(async () => {
    const r = await loadPrivates(biz.id);
    setD(r);
    if (r.months?.length) setMonth((m) => m || r.months![0]);
  }, [biz.id]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!d?.avail || !month) return;
    setSlots(d.avail.filter((a) => a.date.slice(0, 7) === month).sort(sortSlots));
  }, [d, month]);

  const back = () => { if (window.history.length > 1) router.back(); else router.push('/me/'); };
  const head = (
    <div className="sub-head">
      <button className="icon-btn" aria-label="Back" onClick={back}><IBack /></button>
      <h2>Private lessons</h2><span style={{ width: 38 }} />
    </div>
  );
  const byDate = useMemo(() => {
    const g: Record<string, PvSlot[]> = {};
    for (const s of slots) (g[s.date] ||= []).push(s);
    return Object.entries(g).sort(([a], [b]) => a.localeCompare(b));
  }, [slots]);

  if (!d) return <div className="pv-page">{head}<p className="muted">Loading…</p></div>;
  if (!d.ok) return <div className="pv-page">{head}<p className="muted">{d.error || 'Could not load private lessons.'}</p></div>;
  if (!d.on || !d.instructor) return <div className="pv-page">{head}<p className="muted">You&apos;re not on the private instructor list. Ask your manager if you&apos;d like to teach private lessons.</p></div>;

  const schools = d.schools || [];
  const books = d.books || [];

  return (
    <div className="pv-page">
      {head}

      <div className="card pv-card">
        <h3>Booked lessons</h3>
        {books.length === 0 && <p className="muted" style={{ margin: '8px 0 4px' }}>No private lessons booked yet.</p>}
        {books.map((b) => (
          <div key={b.id} className="pv-book">
            <div className="grow">
              <div className="when">{fmtDay(b.date, 'EEE d MMM')}, {hm12(b.time)} · {b.mins} min</div>
              <div className="where">{b.student}{b.family ? ` (${b.family})` : ''} · {b.school}</div>
              <div className="where">{b.type} · ${b.price}{b.till ? `, $${b.till} to the till` : ''}</div>
            </div>
            <span className={`badge ${b.status === 'paid' ? 'ok' : ''}`}>{b.status === 'paid' ? 'Paid' : 'Booked'}</span>
          </div>
        ))}
      </div>

      <div className="card pv-card">
        <div className="pv-head">
          <h3>Your availability</h3>
          <div className="seg" role="tablist">
            {(d.months || []).map((m) => (
              <button key={m} role="tab" aria-selected={m === month} className={m === month ? 'on' : ''}
                onClick={() => setMonth(m)}>{fmtDay(`${m}-01`, 'MMMM')}</button>
            ))}
          </div>
        </div>
        {byDate.length === 0 && <p className="muted" style={{ margin: '10px 0' }}>No times set for {fmtDay(`${month}-01`, 'MMMM')}.</p>}
        {byDate.map(([date, list]) => (
          <div key={date} className="pv-day">
            <div className="pv-date">{fmtDay(date, 'EEE d MMM')}</div>
            <div className="grow">
              {list.map((s) => (
                <div key={s.from + s.school} className="pv-slot">
                  <div className="grow"><div className="pv-time">{hm12(s.from)} – {hm12(s.to)}</div>{schools.length > 1 && <div className="muted small">{s.school}</div>}</div>
                </div>
              ))}
            </div>
          </div>
        ))}

        <a className="btn pv-addbtn" href={AMAOS_AVAIL_URL} target="_blank" rel="noreferrer">Change times in AMA OS</a>
        <p className="muted small" style={{ marginBottom: 0 }}>Families book through the office, at least 24 hours ahead.</p>
      </div>
    </div>
  );
}

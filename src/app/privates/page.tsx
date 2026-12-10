'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Shell } from '@/components/Shell';
import { IBack, IClose, IPlus } from '@/components/Icons';
import { useApp } from '@/lib/app';
import { addDays, fmtDay } from '@/lib/time';
import { AMAOS_AVAIL_URL, hm12, loadPrivates, saveAvailability, type PvData, type PvSlot } from '@/lib/privates';

export default function PrivatesPage() { return <Shell><Privates /></Shell>; }

const sortSlots = (a: PvSlot, b: PvSlot) => (a.date + a.from).localeCompare(b.date + b.from);
const monthEnd = (ym: string) => { const [y, m] = ym.split('-').map(Number); return `${ym}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`; };

function Privates() {
  const app = useApp();
  const router = useRouter();
  const biz = app.business!;
  const [d, setD] = useState<PvData | null>(null);
  const [month, setMonth] = useState('');
  const [slots, setSlots] = useState<PvSlot[]>([]);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saveErr, setSaveErr] = useState('');
  const [add, setAdd] = useState<{ date: string; from: string; to: string; school: string; weekly: boolean } | null>(null);

  const load = useCallback(async () => {
    const r = await loadPrivates(biz.id);
    setD(r);
    if (r.months?.length) setMonth((m) => m || r.months![0]);
  }, [biz.id]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!d?.avail || !month) return;
    setSlots(d.avail.filter((a) => a.date.slice(0, 7) === month).sort(sortSlots));
    setDirty(false);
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

  const today = d.today!;
  const schools = d.schools || [];
  const minDate = month === today.slice(0, 7) ? addDays(today, 1) : `${month}-01`;
  const openAdd = () => setAdd({ date: minDate, from: '16:00', to: '17:00', school: schools[0] || '', weekly: false });
  const addSlot = () => {
    if (!add) return;
    if (add.to <= add.from) { app.toast('The end time must be after the start time', 'error'); return; }
    const dates = [add.date];
    if (add.weekly) for (let x = addDays(add.date, 7); x <= monthEnd(month); x = addDays(x, 7)) dates.push(x);
    const clash = (s: PvSlot) => slots.some((o) => o.date === s.date && s.from < o.to && s.to > o.from);
    const fresh = dates.map((date) => ({ date, from: add.from, to: add.to, school: add.school })).filter((s) => !clash(s));
    if (!fresh.length) { app.toast('You already have those times', 'error'); return; }
    setSlots([...slots, ...fresh].sort(sortSlots)); setDirty(true); setAdd(null);
  };
  const remove = (s: PvSlot) => { setSlots(slots.filter((o) => o !== s)); setDirty(true); };
  const save = async () => {
    setBusy(true);
    const r = await saveAvailability(month, slots);
    setBusy(false);
    if (!r.ok) { setSaveErr(r.error || 'Could not save'); return; }
    setSaveErr('');
    app.toast('Private lesson times saved');
    await load();
  };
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
                onClick={() => { if (dirty && !confirm('You have unsaved changes. Leave them?')) return; setMonth(m); }}>{fmtDay(`${m}-01`, 'MMMM')}</button>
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
                  {date > today && <button className="icon-btn sm" aria-label={`Remove ${hm12(s.from)} on ${fmtDay(date, 'd MMM')}`} onClick={() => remove(s)}><IClose /></button>}
                </div>
              ))}
            </div>
          </div>
        ))}

        {add ? (
          <div className="pv-add">
            <div className="pv-add-grid">
              <label>Day<input type="date" min={minDate} max={monthEnd(month)} value={add.date} onChange={(e) => setAdd({ ...add, date: e.target.value })} /></label>
              <label>From<input type="time" step={900} value={add.from} onChange={(e) => setAdd({ ...add, from: e.target.value })} /></label>
              <label>To<input type="time" step={900} value={add.to} onChange={(e) => setAdd({ ...add, to: e.target.value })} /></label>
              {schools.length > 1 && <label>School<select value={add.school} onChange={(e) => setAdd({ ...add, school: e.target.value })}>{schools.map((s) => <option key={s}>{s}</option>)}</select></label>}
            </div>
            <label className="pv-weekly"><input type="checkbox" checked={add.weekly} onChange={(e) => setAdd({ ...add, weekly: e.target.checked })} />Every week until the end of {fmtDay(`${month}-01`, 'MMMM')}</label>
            <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
              <button onClick={() => setAdd(null)}>Cancel</button>
              <button className="primary" disabled={!add.date} onClick={addSlot}>Add</button>
            </div>
          </div>
        ) : (
          <button className="pv-addbtn" onClick={openAdd}><IPlus />Add times</button>
        )}

        {dirty && <button className="primary pv-save" disabled={busy} onClick={save}>{busy ? 'Saving…' : `Save ${fmtDay(`${month}-01`, 'MMMM')}`}</button>}
        {saveErr && <div className="pv-err" role="alert">{saveErr} <a href={AMAOS_AVAIL_URL} target="_blank" rel="noreferrer">Open AMA OS</a></div>}
        <p className="muted small" style={{ marginBottom: 0 }}>Families book through the office, at least 24 hours ahead.</p>
      </div>
    </div>
  );
}

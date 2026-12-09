'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Shell } from '@/components/Shell';
import { Empty, Field, Modal } from '@/components/ui';
import { useApp } from '@/lib/app';
import { supabase, errMsg } from '@/lib/supabase';
import { addDays, dayOfWeek, fmtDay, fmtMoney, localDate, localTime, startOfWeek, today, zoned } from '@/lib/time';

type Sale = { location_id: string; area_id: string | null; slot_start: string; value: number };
const SLOTS = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`);
const MIN_SHIFT_SLOTS = 4; // 2 hours

export default function ForecastPage() {
  return <Shell need="manager"><Forecast /></Shell>;
}

function Forecast() {
  const app = useApp();
  const biz = app.business!;
  const tz = biz.timezone;
  const locs = app.locations.filter((l) => app.managedLocationIds.includes(l.id) && !l.archived);
  const [loc, setLoc] = useState(locs[0]?.id || '');
  const [week, setWeek] = useState(() => addDays(startOfWeek(today(tz), biz.week_start), 7));
  const [history, setHistory] = useState<Sale[]>([]);
  const [adjust, setAdjust] = useState<Record<string, number>>({});
  const [importing, setImporting] = useState<{ text: string; area: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!loc) return;
    const from = zoned(addDays(week, -28), '00:00', tz);
    const { data } = await supabase.from('rs_sales').select('location_id, area_id, slot_start, value').eq('location_id', loc).gte('slot_start', from).lt('slot_start', zoned(week, '00:00', tz)).limit(20000);
    setHistory(data || []);
  }, [loc, week, tz]);
  useEffect(() => { load(); }, [load]);

  const areas = app.areas.filter((a) => a.location_id === loc && !a.archived);
  const dates = Array.from({ length: 7 }, (_, i) => addDays(week, i));

  // forecast[areaKey][date][slot] = average of the same weekday and slot over the last 4 weeks
  const forecast = useMemo(() => {
    const sums = new Map<string, number>();
    for (const s of history) {
      const d = localDate(s.slot_start, tz);
      const key = `${s.area_id || 'all'}|${dayOfWeek(d)}|${localTime(s.slot_start, tz)}`;
      sums.set(key, (sums.get(key) || 0) + Number(s.value));
    }
    return (areaKey: string, date: string, slot: string) => {
      const base = (sums.get(`${areaKey}|${dayOfWeek(date)}|${slot}`) || 0) / 4;
      return base * (1 + (adjust[date] || 0) / 100);
    };
  }, [history, tz, adjust]);
  const hasAreaData = (aid: string) => history.some((h) => h.area_id === aid);
  const areaForecast = (aid: string, date: string, slot: string) => (hasAreaData(aid) ? forecast(aid, date, slot) : forecast('all', date, slot));
  const totalForecast = (date: string, slot: string) => forecast('all', date, slot) + areas.reduce((v, a) => v + forecast(a.id, date, slot), 0);
  const activeSlots = SLOTS.filter((sl) => dates.some((d) => totalForecast(d, sl) > 0));
  const required = (aid: string, date: string, slot: string) => {
    const a = areas.find((x) => x.id === aid)!;
    const f = areaForecast(aid, date, slot);
    const need = a.sales_per_staff ? Math.ceil(f / Number(a.sales_per_staff)) : 0;
    return f > 0 ? Math.max(a.min_staff || 0, need) : 0;
  };

  const doImport = async () => {
    if (!importing) return;
    const lines = importing.text.trim().split(/\r?\n/).filter(Boolean);
    const agg = new Map<string, number>();
    let bad = 0;
    for (const line of lines) {
      const [date, time, amount] = line.split(/[,\t]/).map((x) => x.trim().replace(/^"|"$/g, ''));
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{1,2}:\d{2}/.test(time) || isNaN(Number(amount))) { bad++; continue; }
      const [h, m] = time.split(':').map(Number);
      const slot = `${String(h).padStart(2, '0')}:${m < 30 ? '00' : '30'}`;
      const key = `${date}|${slot}`;
      agg.set(key, (agg.get(key) || 0) + Number(amount));
    }
    if (!agg.size) return app.toast('No rows recognised. Use date,time,amount (e.g. 2026-12-01,16:30,245.50)', 'error');
    setBusy(true);
    const rows = [...agg.entries()].map(([k, v]) => { const [d, t] = k.split('|'); return { business_id: biz.id, location_id: loc, area_id: importing.area || null, slot_start: zoned(d, t, tz), value: v }; });
    // replace existing slots for the same location/area
    const slots = rows.map((r) => r.slot_start);
    let q = supabase.from('rs_sales').delete().eq('location_id', loc).in('slot_start', slots);
    q = importing.area ? q.eq('area_id', importing.area) : q.is('area_id', null);
    await q;
    for (let i = 0; i < rows.length; i += 500) {
      const { error } = await supabase.from('rs_sales').insert(rows.slice(i, i + 500));
      if (error) { setBusy(false); return app.toast(errMsg(error), 'error'); }
    }
    setBusy(false); setImporting(null);
    app.toast(`Imported ${rows.length} half-hour slots${bad ? ` (${bad} rows skipped)` : ''}`); load();
  };

  const saveTarget = async (aid: string, patch: { sales_per_staff?: number | null; min_staff?: number }) => {
    const { error } = await supabase.from('rs_areas').update(patch).eq('id', aid);
    if (error) app.toast(errMsg(error), 'error'); else app.reload();
  };

  const generate = async () => {
    const targetAreas = areas.filter((a) => a.sales_per_staff || a.min_staff);
    if (!targetAreas.length) return app.toast('Set a staffing target for at least one area first', 'error');
    const { data: existing } = await supabase.from('rs_shifts').select('area_id, start_at, end_at').eq('location_id', loc).gte('start_at', zoned(week, '00:00', tz)).lt('start_at', zoned(addDays(week, 7), '00:00', tz));
    const rows: { business_id: string; location_id: string; area_id: string; start_at: string; end_at: string; member_id: null; notes: string }[] = [];
    for (const a of targetAreas) for (const d of dates) {
      const req = SLOTS.map((s) => required(a.id, d, s));
      const already = SLOTS.map((s) => (existing || []).filter((e) => e.area_id === a.id && e.start_at <= zoned(d, s, tz) && e.end_at > zoned(d, s, tz)).length);
      const gap = req.map((r, i) => Math.max(0, r - already[i]));
      const maxLevel = Math.max(0, ...gap);
      for (let k = 1; k <= maxLevel; k++) {
        let i = 0;
        while (i < 48) {
          if (gap[i] >= k) {
            let j = i; while (j < 48 && gap[j] >= k) j++;
            const len = Math.max(MIN_SHIFT_SLOTS, j - i);
            const startSlot = Math.min(i, 48 - len);
            const st = zoned(d, SLOTS[startSlot], tz);
            rows.push({ business_id: biz.id, location_id: loc, area_id: a.id, start_at: st, end_at: new Date(new Date(st).getTime() + len * 30 * 60000).toISOString(), member_id: null, notes: 'Created from forecast' });
            i = j;
          } else i++;
        }
      }
    }
    if (!rows.length) return app.toast('The roster already covers the forecast');
    if (!confirm(`Create ${rows.length} open draft shift${rows.length === 1 ? '' : 's'} from the forecast?`)) return;
    const { error } = await supabase.from('rs_shifts').insert(rows);
    if (error) return app.toast(errMsg(error), 'error');
    const fill = confirm('Shifts created. Fill them automatically with available staff now? (Fair hours, availability, leave, qualifications and cost are all considered.)');
    if (fill) {
      const { data, error: e2 } = await supabase.rpc('rs_autofill', { p_business: biz.id, p_from: zoned(week, '00:00', tz), p_to: zoned(addDays(week, 7), '00:00', tz), p_location: loc });
      if (e2) return app.toast(errMsg(e2), 'error');
      app.toast(`Assigned ${data} shift${data === 1 ? '' : 's'}. Review and publish on the roster.`);
    }
  };

  if (!locs.length) return <div className="card">No locations to forecast.</div>;
  const holidays = dates.filter((d) => app.holidays.has(d));
  const maxCell = Math.max(1, ...activeSlots.flatMap((s) => dates.map((d) => totalForecast(d, s))));

  return (
    <>
      <div className="page-head">
        <h1>Forecast</h1>
        <div className="row">
          <select className="inline" value={loc} onChange={(e) => setLoc(e.target.value)}>{locs.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select>
          <div className="seg"><button onClick={() => setWeek(addDays(week, -7))}>Prev</button><button onClick={() => setWeek(addDays(week, 7))}>Next</button></div>
          <strong>{fmtDay(week, 'd MMM')} – {fmtDay(addDays(week, 6), 'd MMM')}</strong>
          <button onClick={() => setImporting({ text: '', area: '' })}>Import sales</button>
          <button className="primary" onClick={generate}>Build roster from forecast</button>
        </div>
      </div>
      <p className="muted small">Forecasts use the average of the same weekday and half hour over the previous four weeks. Adjust a day up or down for events, school holidays or weather. Sales can be anything that drives demand, such as class bookings or trial sign-ups.</p>
      {holidays.length > 0 && <div className="alert info" style={{ marginBottom: 10 }}>Public holiday this week: {holidays.map((d) => `${app.holidays.get(d)} (${fmtDay(d, 'EEE')})`).join(', ')}. Consider adjusting the forecast for that day.</div>}

      <div className="card" style={{ marginBottom: 12 }}>
        <h2>Staffing targets</h2>
        {areas.length === 0 ? <Empty>No areas at this location.</Empty> : (
          <table className="t"><thead><tr><th>Area</th><th>One staff member per ($ of sales per half hour)</th><th>Minimum staff while open</th></tr></thead>
            <tbody>{areas.map((a) => (
              <tr key={a.id}><td><span className="dot" style={{ background: a.colour, marginRight: 6 }} />{a.name}</td>
                <td><input className="inline" style={{ width: 110 }} type="number" min={0} defaultValue={a.sales_per_staff ?? ''} onBlur={(e) => saveTarget(a.id, { sales_per_staff: e.target.value ? Number(e.target.value) : null })} placeholder="e.g. 200" /></td>
                <td><input className="inline" style={{ width: 80 }} type="number" min={0} defaultValue={a.min_staff ?? 0} onBlur={(e) => saveTarget(a.id, { min_staff: Number(e.target.value) || 0 })} /></td></tr>
            ))}</tbody></table>
        )}
      </div>

      {activeSlots.length === 0 ? (
        <div className="card"><Empty>No sales history for the four weeks before this week. Import sales to see a forecast.</Empty></div>
      ) : (
        <div className="card flush table-wrap">
          <table className="t" style={{ fontSize: 12 }}>
            <thead><tr><th>Time</th>{dates.map((d) => (
              <th key={d} className="right">{fmtDay(d, 'EEE d')}
                <div><input type="number" title="Adjust %" value={adjust[d] || 0} onChange={(e) => setAdjust({ ...adjust, [d]: Number(e.target.value) })} style={{ width: 62, minHeight: 24, padding: '2px 4px', fontSize: 11 }} />%</div>
              </th>
            ))}</tr></thead>
            <tbody>
              {activeSlots.map((s) => (
                <tr key={s}><td className="nowrap">{s}</td>
                  {dates.map((d) => {
                    const v = totalForecast(d, s);
                    const need = areas.reduce((n, a) => n + required(a.id, d, s), 0);
                    return <td key={d} className="right" style={{ background: v ? `rgba(180,35,42,${0.06 + 0.3 * v / maxCell})` : undefined }}>{v ? fmtMoney(v).replace('.00', '') : ''}{need ? <div className="muted">{need} staff</div> : null}</td>;
                  })}</tr>
              ))}
              <tr><td><strong>Total</strong></td>{dates.map((d) => <td key={d} className="right"><strong>{fmtMoney(SLOTS.reduce((v, s) => v + totalForecast(d, s), 0)).replace('.00', '')}</strong></td>)}</tr>
            </tbody>
          </table>
        </div>
      )}
      <p className="muted small" style={{ marginTop: 10 }}>After building, review the new open shifts on the <Link href="/roster/">roster</Link> and publish them.</p>

      {importing && (
        <Modal title="Import sales" onClose={() => setImporting(null)} footer={<><button onClick={() => setImporting(null)}>Cancel</button><button className="primary" onClick={doImport} disabled={busy}>{busy ? 'Importing…' : 'Import'}</button></>}>
          <p className="muted small">Paste rows of <strong>date,time,amount</strong> (for example from your POS or EFC export). Times are rounded down to the half hour and added together.</p>
          <Field label="Area (optional)"><select value={importing.area} onChange={(e) => setImporting({ ...importing, area: e.target.value })}><option value="">Whole location</option>{areas.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
          <Field label="Or choose a CSV file"><input type="file" accept=".csv,text/csv" onChange={async (e) => { const f = e.target.files?.[0]; if (f) setImporting({ ...importing, text: (await f.text()).split(/\r?\n/).filter((l) => /^\d{4}-/.test(l.trim())).join('\n') }); }} /></Field>
          <Field label="Rows"><textarea rows={8} value={importing.text} onChange={(e) => setImporting({ ...importing, text: e.target.value })} placeholder={'2026-12-01,16:30,245.50\n2026-12-01,17:00,310'} /></Field>
        </Modal>
      )}
    </>
  );
}

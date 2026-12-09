'use client';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Shell } from '@/components/Shell';
import { Empty, Stat } from '@/components/ui';
import { useApp } from '@/lib/app';
import { supabase, errMsg } from '@/lib/supabase';
import { addDays, fmtDay, fmtTime, today, zoned } from '@/lib/time';
import type { Shift, Timesheet } from '@/lib/types';

const LATE_AFTER_MIN = 5;

export default function TodayPage() {
  return <Shell need="manager"><Today /></Shell>;
}

function Today() {
  const app = useApp();
  const biz = app.business!;
  const tz = biz.timezone;
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [ts, setTs] = useState<Timesheet[]>([]);
  const [breaks, setBreaks] = useState<Set<string>>(new Set());
  const [pending, setPending] = useState(0);
  const [now, setNow] = useState(() => new Date().toISOString());

  const day = today(tz);
  const from = zoned(day, '00:00', tz);
  const to = zoned(addDays(day, 1), '00:00', tz);

  const load = useCallback(async () => {
    const [s, t, p] = await Promise.all([
      supabase.from('rs_shifts').select('*').eq('business_id', biz.id).gte('start_at', from).lt('start_at', to).order('start_at'),
      supabase.from('rs_timesheets').select('*').eq('business_id', biz.id).or(`clock_out.is.null,clock_in.gte.${from}`).order('clock_in'),
      supabase.from('rs_timesheets').select('id', { count: 'exact', head: true }).eq('business_id', biz.id).eq('status', 'pending'),
    ]);
    const tl = (t.data || []) as Timesheet[];
    setShifts((s.data || []) as Shift[]);
    setTs(tl);
    setPending(p.count || 0);
    const openIds = tl.filter((x) => !x.clock_out).map((x) => x.id);
    if (openIds.length) {
      const { data } = await supabase.from('rs_timesheet_breaks').select('timesheet_id').in('timesheet_id', openIds).is('end_at', null);
      setBreaks(new Set((data || []).map((b: { timesheet_id: string }) => b.timesheet_id)));
    } else setBreaks(new Set());
    setNow(new Date().toISOString());
  }, [biz.id, from, to]);

  useEffect(() => { load(); const t = setInterval(load, 60000); return () => clearInterval(t); }, [load]);

  // Live updates when anyone clocks in or out
  useEffect(() => {
    const ch = supabase.channel(`rs-today-${biz.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'rs_timesheets', filter: `business_id=eq.${biz.id}` }, () => load())
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [biz.id, load]);

  const name = (id: string | null) => (id ? app.members.find((m) => m.id === id)?.display_name || 'Unknown' : 'Open shift');
  const area = (id: string | null) => app.areas.find((a) => a.id === id);
  const onNow = ts.filter((t) => !t.clock_out);
  const late = shifts.filter((s) => s.member_id && s.published_at && new Date(s.start_at).getTime() + LATE_AFTER_MIN * 60000 < new Date(now).getTime()
    && s.end_at > now && !ts.some((t) => t.shift_id === s.id || (t.member_id === s.member_id && !t.clock_out)));
  const upcoming = shifts.filter((s) => s.start_at > now);
  const done = ts.filter((t) => t.clock_out && t.clock_in >= from);
  const openShifts = shifts.filter((s) => !s.member_id && s.end_at > now);

  const endNow = async (shiftId: string) => {
    const { error } = await supabase.rpc('rs_end_shift_now', { p_shift: shiftId });
    if (error) app.toast(errMsg(error), 'error'); else { app.toast('Shift ended'); load(); }
  };

  return (
    <>
      <div className="page-head">
        <h1>Today <span className="muted" style={{ fontWeight: 400, fontSize: 15 }}>{fmtDay(day, 'EEEE d MMMM')}</span></h1>
        <div className="row"><Link className="btn" href="/roster/">Open roster</Link><Link className="btn" href="/timesheets/">Timesheets ({pending} pending)</Link></div>
      </div>
      <div className="stats">
        <Stat k="On now" v={onNow.length} />
        <Stat k="Late or not in" v={<span style={{ color: late.length ? 'var(--bad)' : undefined }}>{late.length}</span>} />
        <Stat k="Still to start" v={upcoming.length} />
        <Stat k="Open shifts" v={openShifts.length} />
        <Stat k="Timesheets to approve" v={pending} />
      </div>
      <div className="grid2" style={{ alignItems: 'start' }}>
        <div className="stack">
          <div className="card">
            <h2>Who&apos;s on</h2>
            {onNow.length === 0 ? <Empty>Nobody is clocked in.</Empty> : (
              <div className="list">{onNow.map((t) => {
                const s = shifts.find((x) => x.id === t.shift_id);
                return (
                  <div key={t.id} className="item">
                    <span className="dot" style={{ background: area(t.area_id)?.colour || '#94a3b8' }} />
                    <div className="grow"><strong>{name(t.member_id)}</strong><div className="muted small">In at {fmtTime(t.clock_in, tz)} · {area(t.area_id)?.name || 'Unscheduled'}</div></div>
                    {breaks.has(t.id) ? <span className="badge warn">On break</span> : <span className="badge ok">Working</span>}
                    {s?.until_required
                      ? <button className="sm" onClick={() => endNow(s.id)}>End shift</button>
                      : <button className="sm go" onClick={async () => { const { error } = await supabase.rpc('rs_manager_clock_out', { p_timesheet: t.id }); if (error) app.toast(errMsg(error), 'error'); else { app.toast('Clocked out'); load(); } }}>Clock out</button>}
                  </div>
                );
              })}</div>
            )}
          </div>
          <div className="card">
            <h2>Late or not clocked in</h2>
            {late.length === 0 ? <Empty>Everyone rostered so far has clocked in.</Empty> : (
              <div className="list">{late.map((s) => {
                const phone = s.member_id ? app.privates[s.member_id]?.phone : null;
                return (
                  <div key={s.id} className="item">
                    <div className="grow"><strong>{name(s.member_id)}</strong><div className="muted small">Due {fmtTime(s.start_at, tz)} · {area(s.area_id)?.name}</div></div>
                    {phone && <a className="btn sm" href={`tel:${phone}`}>Call</a>}
                    <span className="badge bad">Late</span>
                  </div>
                );
              })}</div>
            )}
          </div>
        </div>
        <div className="stack">
          <div className="card">
            <h2>Coming up today</h2>
            {upcoming.length === 0 ? <Empty>No more shifts today.</Empty> : (
              <div className="list">{upcoming.map((s) => (
                <div key={s.id} className="item">
                  <span className="dot" style={{ background: area(s.area_id)?.colour }} />
                  <div className="grow"><strong>{fmtTime(s.start_at, tz)} – {s.until_required ? 'until required' : fmtTime(s.end_at, tz)}</strong> {name(s.member_id)}<div className="muted small">{area(s.area_id)?.name}</div></div>
                  {!s.published_at && <span className="badge info">Draft</span>}
                </div>
              ))}</div>
            )}
          </div>
          <div className="card">
            <h2>Finished today</h2>
            {done.length === 0 ? <Empty>No completed shifts yet.</Empty> : (
              <div className="list">{done.map((t) => (
                <div key={t.id} className="item"><div className="grow"><strong>{name(t.member_id)}</strong><div className="muted small">{fmtTime(t.clock_in, tz)} – {fmtTime(t.clock_out!, tz)}</div></div><span className="badge">{t.status}</span></div>
              ))}</div>
            )}
          </div>
        </div>
      </div>
    </>
  );
}

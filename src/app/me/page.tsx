'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Shell } from '@/components/Shell';
import { Empty, Field, StatusBadge } from '@/components/ui';
import { useApp } from '@/lib/app';
import { supabase, errMsg } from '@/lib/supabase';
import { fmtDateTime, fmtDay, fmtHours, fmtTime, localDate, paidHours, today } from '@/lib/time';
import type { Notification, Shift, Timesheet } from '@/lib/types';
import { PayBreakdown } from '@/components/PayBreakdown';
import { useOnboarding } from '@/components/Onboarding';
import Link from 'next/link';
import { fmtMoney } from '@/lib/time';

export default function MePage() {
  return <Shell><Me /></Shell>;
}

type Pos = { lat: number; lng: number } | null;

function getPosition(): Promise<Pos> {
  return new Promise((resolve) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 },
    );
  });
}

function Me() {
  const app = useApp();
  const biz = app.business!;
  const tz = biz.timezone;
  const me = app.me;
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [openTs, setOpenTs] = useState<Timesheet | null>(null);
  const [onBreak, setOnBreak] = useState(false);
  const [recent, setRecent] = useState<Timesheet[]>([]);
  const [notes, setNotes] = useState<Notification[]>([]);
  const [busy, setBusy] = useState(false);
  const [needLocation, setNeedLocation] = useState(false);
  const [unschedLoc, setUnschedLoc] = useState('');
  const [now, setNow] = useState(() => Date.now());
  const [openPay, setOpenPay] = useState<string | null>(null);
  const onboarding = useOnboarding();
  const todo = onboarding ? onboarding.filter((s) => !s.optional && !s.done).length : 0;

  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 15000); return () => clearInterval(t); }, []);

  const load = useCallback(async () => {
    if (!me) return;
    const since = new Date(Date.now() - 864e5).toISOString();
    const [s, o, r, n] = await Promise.all([
      supabase.from('rs_shifts').select('*').eq('member_id', me.id).not('published_at', 'is', null).gte('end_at', since).order('start_at').limit(40),
      supabase.from('rs_timesheets').select('*').eq('member_id', me.id).is('clock_out', null).maybeSingle(),
      supabase.from('rs_timesheets').select('*').eq('member_id', me.id).not('clock_out', 'is', null).order('clock_in', { ascending: false }).limit(10),
      supabase.from('rs_notifications').select('*').eq('member_id', me.id).order('created_at', { ascending: false }).limit(10),
    ]);
    setShifts((s.data || []) as Shift[]);
    const open = (o.data || null) as Timesheet | null;
    setOpenTs(open);
    if (open) {
      const { data: br } = await supabase.from('rs_timesheet_breaks').select('id').eq('timesheet_id', open.id).is('end_at', null);
      setOnBreak(!!br?.length);
    } else setOnBreak(false);
    setRecent((r.data || []) as Timesheet[]);
    setNotes((n.data || []) as Notification[]);
  }, [me]);
  useEffect(() => { load(); }, [load]);

  const recentPay = useMemo(() => {
    if (!me || !app.payInfo[me.id]) return new Map();
    return app.payBlocks(me.id, recent.filter((t) => t.clock_out).map((t) => ({ id: t.id, start: t.clock_in, end: t.clock_out!, break_minutes: t.break_minutes })));
  }, [me, recent, app]);

  if (!me) return <div className="card">You are signed in as an administrator without a staff profile in {biz.name}.</div>;

  const myLocations = app.locations.filter((l) => !l.archived && (!(app.memberLocations[me.id] || []).length || app.memberLocations[me.id].includes(l.id)));

  const act = async (fn: (pos: Pos) => PromiseLike<{ error: unknown }>, ok: string) => {
    setBusy(true);
    const pos = await getPosition();
    const { error } = await fn(pos);
    setBusy(false);
    if (error) {
      const m = errMsg(error);
      if (/No rostered shift/i.test(m)) { setNeedLocation(true); setUnschedLoc(myLocations[0]?.id || ''); }
      app.toast(m, 'error');
    } else { app.toast(ok); setNeedLocation(false); }
    load();
  };

  const clockIn = () => act((pos) => supabase.rpc('rs_clock_in', { p_business: biz.id, p_lat: pos?.lat ?? null, p_lng: pos?.lng ?? null, p_location: needLocation ? unschedLoc || null : null }), 'Clocked in');
  const [askBreak, setAskBreak] = useState(false);
  const settingsB = (biz.settings || {}) as Record<string, string>;
  const breakAfter = Number(settingsB.break_after_hours ?? 5);
  const breakMin = Number(settingsB.break_min_minutes ?? 30);
  const doClockOut = (answer: string | null) => { setAskBreak(false); act((pos) => supabase.rpc('rs_clock_out', { p_business: biz.id, p_lat: pos?.lat ?? null, p_lng: pos?.lng ?? null, p_break_answer: answer }), 'Clocked out'); };
  const clockOut = async () => {
    if (openTs && breakAfter > 0) {
      const workedH = (Date.now() - new Date(openTs.clock_in).getTime()) / 3600000;
      const { data: br } = await supabase.from('rs_timesheet_breaks').select('start_at, end_at').eq('timesheet_id', openTs.id);
      const brMin = (br || []).reduce((m: number, b: { start_at: string; end_at: string | null }) => m + ((b.end_at ? new Date(b.end_at).getTime() : Date.now()) - new Date(b.start_at).getTime()) / 60000, 0);
      if (workedH > breakAfter && brMin < breakMin) { setAskBreak(true); return; }
    }
    doClockOut(null);
  };
  const breakToggle = async () => {
    setBusy(true);
    const { error } = await supabase.rpc('rs_break', { p_business: biz.id, p_start: !onBreak });
    setBusy(false);
    if (error) app.toast(errMsg(error), 'error'); else app.toast(onBreak ? 'Break ended' : 'Break started');
    load();
  };

  const unconfirmed = shifts.filter((s) => s.start_at > new Date().toISOString() && !s.confirmed_at);
  const confirmAll = async () => {
    const { error } = await supabase.rpc('rs_confirm_shifts', { p_ids: unconfirmed.map((s) => s.id) });
    if (error) return app.toast(errMsg(error), 'error');
    await supabase.from('rs_notifications').update({ read_at: new Date().toISOString() }).eq('member_id', me.id).is('read_at', null);
    app.toast('Thanks, shifts confirmed'); load();
  };
  const markRead = async () => {
    await supabase.from('rs_notifications').update({ read_at: new Date().toISOString() }).eq('member_id', me.id).is('read_at', null);
    load();
  };

  const nextShift = shifts.find((s) => s.end_at > new Date(now).toISOString());
  const area = (id: string | null) => app.areas.find((a) => a.id === id);
  const locName = (id: string) => app.locations.find((l) => l.id === id)?.name || '';
  const elapsed = openTs ? Math.floor((now - new Date(openTs.clock_in).getTime()) / 60000) : 0;
  const unread = notes.filter((n) => !n.read_at);
  const todayStr = today(tz);

  return (
    <>
      <div className="page-head"><h1>Hi {me.display_name.split(' ')[0]}</h1></div>
      {todo > 0 && <Link href="/onboarding/" className="alert info" style={{ display: 'block', marginBottom: 12, textDecoration: 'none' }}>You have {todo} getting-started step{todo === 1 ? '' : 's'} left. Tap to finish setting up.</Link>}
      <div className="grid2" style={{ alignItems: 'start' }}>
        <div className="stack">
          <div className="card clock">
            {openTs ? (
              <>
                <div className="status">{onBreak ? 'On a break' : 'Clocked in'} at {locName(openTs.location_id)} since {fmtTime(openTs.clock_in, tz)}</div>
                <div className="big-time">{Math.floor(elapsed / 60)}h {String(elapsed % 60).padStart(2, '0')}m</div>
                {askBreak ? (
                  <div className="actions">
                    <div style={{ fontWeight: 600 }}>Did you take your break?</div>
                    <div className="muted small">You worked over {breakAfter} hours without recording a {breakMin} minute break.</div>
                    <button className="big" onClick={() => doClockOut('took_unrecorded')}>Yes, I forgot to record it</button>
                    <button className="big" onClick={() => doClockOut('no_break')}>No, I didn&apos;t get a break</button>
                    <button className="big" onClick={() => doClockOut('not_needed')}>I didn&apos;t need one</button>
                  </div>
                ) : (
                  <div className="actions">
                    <button className="big" onClick={breakToggle} disabled={busy}>{onBreak ? 'End break' : 'Start break'}</button>
                    <button className="primary big" onClick={clockOut} disabled={busy}>Clock out</button>
                  </div>
                )}
              </>
            ) : (
              <>
                <div className="status">Not clocked in</div>
                {nextShift ? (
                  <div>
                    <div className="big-time" style={{ fontSize: 24 }}>{fmtTime(nextShift.start_at, tz)} – {nextShift.until_required ? 'until required' : fmtTime(nextShift.end_at, tz)}</div>
                    <div className="muted">{localDate(nextShift.start_at, tz) === todayStr ? 'Today' : fmtDay(localDate(nextShift.start_at, tz), 'EEEE d MMM')} · {area(nextShift.area_id)?.name} · {locName(nextShift.location_id)}</div>
                  </div>
                ) : <div className="muted">No upcoming shifts</div>}
                {needLocation && (
                  <div style={{ marginTop: 12, textAlign: 'left' }}>
                    <Field label="Unscheduled work: where are you working?">
                      <select value={unschedLoc} onChange={(e) => setUnschedLoc(e.target.value)}>
                        {myLocations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                      </select>
                    </Field>
                  </div>
                )}
                <div className="actions"><button className="primary big" onClick={clockIn} disabled={busy}>{busy ? 'Checking location…' : 'Clock in'}</button></div>
                <div className="muted small" style={{ marginTop: 8 }}>Your location is checked when you clock in and out.</div>
              </>
            )}
          </div>

          {unread.length > 0 && (
            <div className="card">
              <div className="row" style={{ justifyContent: 'space-between' }}><h2 style={{ margin: 0 }}>Notifications</h2><button className="sm" onClick={markRead}>Mark read</button></div>
              <div className="list">
                {unread.map((n) => <div key={n.id} className="item"><div className="grow"><strong>{n.title}</strong><div className="muted small">{n.body}</div></div><span className="muted small nowrap">{fmtDateTime(n.created_at, tz)}</span></div>)}
              </div>
            </div>
          )}
        </div>

        <div className="stack">
          <div className="card">
            <div className="row" style={{ justifyContent: 'space-between', marginBottom: 6 }}>
              <h2 style={{ margin: 0 }}>My shifts</h2>
              {unconfirmed.length > 0 && <button className="primary sm" onClick={confirmAll}>Confirm {unconfirmed.length} shift{unconfirmed.length === 1 ? '' : 's'}</button>}
            </div>
            {shifts.length === 0 ? <Empty>No upcoming shifts published yet.</Empty> : (
              <div className="list">
                {shifts.map((s) => {
                  const a = area(s.area_id);
                  return (
                    <div key={s.id} className="item">
                      <span className="dot" style={{ background: a?.colour, height: 36, width: 4, borderRadius: 2 }} />
                      <div className="grow">
                        <strong>{fmtDay(localDate(s.start_at, tz), 'EEE d MMM')}</strong>{' '}
                        <span>{fmtTime(s.start_at, tz)} – {s.until_required ? 'until required' : fmtTime(s.end_at, tz)}</span>
                        <div className="muted small">{a?.name} · {locName(s.location_id)}{s.break_minutes ? ` · ${s.break_minutes} min break` : ''}</div>
                        {s.notes && <div className="small">{s.notes}</div>}
                      </div>
                      {s.confirmed_at ? <span className="badge ok">Confirmed</span> : s.start_at > new Date().toISOString() ? <span className="badge warn">New</span> : null}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="card">
            <h2>Recent hours and expected pay</h2>
            {recent.length === 0 ? <Empty>No completed shifts yet.</Empty> : (
              <div className="list">
                {recent.map((t) => {
                  const p = recentPay.get(t.id);
                  return (
                    <div key={t.id} style={{ borderBottom: '1px solid var(--line-2)' }}>
                      <div className="item" style={{ borderBottom: 0, cursor: p ? 'pointer' : undefined }} onClick={() => p && setOpenPay(openPay === t.id ? null : t.id)}>
                        <div className="grow">
                          <strong>{fmtDay(localDate(t.clock_in, tz), 'EEE d MMM')}</strong> {fmtTime(t.clock_in, tz)} – {fmtTime(t.clock_out!, tz)}
                          <div className="muted small">{fmtHours(paidHours(t.clock_in, t.clock_out, t.break_minutes))} hours · {t.break_minutes} min break{p ? ` · expected ${fmtMoney(p.amount)}` : ''}</div>
                        </div>
                        {p && <span className="small muted">{openPay === t.id ? 'Hide' : 'Why?'}</span>}
                        <StatusBadge s={t.status} />
                      </div>
                      {openPay === t.id && p && <div style={{ paddingBottom: 10 }}><PayBreakdown pay={p} compact /></div>}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );
}

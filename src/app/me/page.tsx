'use client';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Shell } from '@/components/Shell';
import { Field, Modal } from '@/components/ui';
import { InstallCard } from '@/components/Pwa';
import { useOnboarding } from '@/components/Onboarding';
import { IChevron, IChevronDown, ICalendar, IUmbrella, IStar, IInbox, IDoc } from '@/components/Icons';
import { useApp } from '@/lib/app';
import { supabase, errMsg } from '@/lib/supabase';
import { fmtDateTime, fmtDay, fmtTime, localDate, today } from '@/lib/time';
import type { LeaveRequest, Notification, Shift, Timesheet } from '@/lib/types';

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
const dur = (ms: number) => {
  const m = Math.max(0, Math.round(ms / 60000));
  const h = Math.floor(m / 60);
  return h ? `${h} hour${h === 1 ? '' : 's'}, ${m % 60} minute${m % 60 === 1 ? '' : 's'}` : `${m} minute${m === 1 ? '' : 's'}`;
};

function Me() {
  const app = useApp();
  const biz = app.business!;
  const tz = biz.timezone;
  const me = app.me;
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [openCount, setOpenCount] = useState(0);
  const [openTs, setOpenTs] = useState<Timesheet | null>(null);
  const [onBreak, setOnBreak] = useState(false);
  const [notes, setNotes] = useState<Notification[]>([]);
  const [leave, setLeave] = useState<LeaveRequest[]>([]);
  const [leaveNames, setLeaveNames] = useState<Record<string, string>>({});
  const [taskCount, setTaskCount] = useState<number | null>(null);
  const [mgr, setMgr] = useState({ pendingTs: 0, requests: 0 });
  const [busy, setBusy] = useState(false);
  const [more, setMore] = useState(false);
  const [unschedLoc, setUnschedLoc] = useState('');
  const [askBreak, setAskBreak] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const onboarding = useOnboarding();
  const todo = onboarding ? onboarding.filter((s) => !s.optional && !s.done).length : 0;

  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 15000); return () => clearInterval(t); }, []);

  const load = useCallback(async () => {
    if (!me) return;
    const nowIso = new Date().toISOString();
    const [s, o, n, oc, l, lt, tl] = await Promise.all([
      supabase.from('rs_shifts').select('*').eq('member_id', me.id).not('published_at', 'is', null).gte('end_at', nowIso).order('start_at').limit(40),
      supabase.from('rs_timesheets').select('*').eq('member_id', me.id).is('clock_out', null).maybeSingle(),
      supabase.from('rs_notifications').select('*').eq('member_id', me.id).is('read_at', null).order('created_at', { ascending: false }).limit(5),
      supabase.from('rs_shifts').select('id', { count: 'exact', head: true }).eq('business_id', biz.id).is('member_id', null).not('published_at', 'is', null).gte('start_at', nowIso),
      supabase.from('rs_leave_requests').select('*').eq('member_id', me.id).in('status', ['pending', 'approved']).gte('end_date', today(tz)).order('start_date').limit(4),
      supabase.from('rs_leave_types').select('id, name').eq('business_id', biz.id),
      supabase.from('rs_task_lists').select('id, weekdays, recurrence, on_date, location_id').eq('business_id', biz.id).eq('archived', false),
    ]);
    setShifts((s.data || []) as Shift[]);
    const open = (o.data || null) as Timesheet | null;
    setOpenTs(open);
    if (open) {
      const { data: br } = await supabase.from('rs_timesheet_breaks').select('id').eq('timesheet_id', open.id).is('end_at', null);
      setOnBreak(!!br?.length);
    } else setOnBreak(false);
    setNotes((n.data || []) as Notification[]);
    setOpenCount(oc.count || 0);
    setLeave((l.data || []) as LeaveRequest[]);
    setLeaveNames(Object.fromEntries((lt.data || []).map((x: { id: string; name: string }) => [x.id, x.name])));
    const dow = new Date(today(tz) + 'T12:00:00Z').getUTCDay();
    setTaskCount(((tl.data || []) as { weekdays: number[]; recurrence: string; on_date: string | null }[])
      .filter((x) => (x.recurrence === 'once' ? x.on_date === today(tz) : x.weekdays.includes(dow))).length);
    if (app.isManager) {
      const [pt, lr, sr] = await Promise.all([
        supabase.from('rs_timesheets').select('id', { count: 'exact', head: true }).eq('business_id', biz.id).eq('status', 'pending'),
        supabase.from('rs_leave_requests').select('id', { count: 'exact', head: true }).eq('business_id', biz.id).eq('status', 'pending'),
        supabase.from('rs_shift_requests').select('id', { count: 'exact', head: true }).eq('business_id', biz.id).eq('status', 'awaiting_manager'),
      ]);
      setMgr({ pendingTs: pt.count || 0, requests: (lr.count || 0) + (sr.count || 0) });
    }
  }, [me, biz.id, tz, app.isManager]);
  useEffect(() => { load(); }, [load]);

  if (!me) return <div className="card">You are signed in as an administrator without a staff profile in {biz.name}.</div>;

  const myLocations = app.locations.filter((l) => !l.archived && (!(app.memberLocations[me.id] || []).length || app.memberLocations[me.id].includes(l.id)));
  const area = (id: string | null) => app.areas.find((a) => a.id === id);
  const locName = (id: string) => app.locations.find((l) => l.id === id)?.name || '';
  const nowIso = new Date(now).toISOString();
  const next = shifts.find((s) => s.end_at > nowIso);
  const upcoming = shifts.filter((s) => s.end_at > nowIso);
  const unconfirmed = shifts.filter((s) => s.start_at > nowIso && !s.confirmed_at);

  const act = async (fn: (pos: Pos) => PromiseLike<{ error: unknown }>, ok: string) => {
    setBusy(true);
    const pos = await getPosition();
    const { error } = await fn(pos);
    setBusy(false);
    if (error) {
      const m = errMsg(error);
      if (/No rostered shift/i.test(m)) { setUnschedLoc(myLocations[0]?.id || ''); setMore(true); }
      app.toast(m, 'error');
    } else { app.toast(ok); setMore(false); }
    load();
  };
  const clockIn = (loc?: string) => act((pos) => supabase.rpc('rs_clock_in', { p_business: biz.id, p_lat: pos?.lat ?? null, p_lng: pos?.lng ?? null, p_location: loc || null }), 'Shift started');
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
  const confirmAll = async () => {
    const { error } = await supabase.rpc('rs_confirm_shifts', { p_ids: unconfirmed.map((s) => s.id) });
    if (error) return app.toast(errMsg(error), 'error');
    app.toast('Shifts confirmed'); load();
  };
  const markRead = async () => {
    await supabase.from('rs_notifications').update({ read_at: new Date().toISOString() }).eq('member_id', me.id).is('read_at', null);
    load();
  };
  const shiftText = (s: Shift) => `${fmtDay(localDate(s.start_at, tz), 'EEE, d MMM')}, ${fmtTime(s.start_at, tz)} – ${s.until_required ? 'until required' : fmtTime(s.end_at, tz)}`;

  let status = 'No upcoming shifts';
  if (openTs) status = `${onBreak ? 'On a break' : 'Clocked in'} for ${dur(now - new Date(openTs.clock_in).getTime())}${openTs.source === 'kiosk' ? ' (kiosk)' : ''}`;
  else if (next && next.start_at > nowIso) status = `Starting in ${dur(new Date(next.start_at).getTime() - now)} at ${area(next.area_id)?.name || 'work'}`;
  else if (next) status = `Your shift started at ${fmtTime(next.start_at, tz)}`;

  return (
    <div style={{ maxWidth: 720 }}>
      <div className="hero-clock">
        <div className="now">{fmtTime(nowIso, tz).replace(/(am|pm)$/, ' $1')}</div>
        <div className="status">{status}</div>
        {!openTs && next && (
          <div className="shift-pick">{area(next.area_id)?.name}, {fmtTime(next.start_at, tz)} – {next.until_required ? 'until required' : fmtTime(next.end_at, tz)} <IChevronDown width={16} height={16} /></div>
        )}
        {askBreak ? (
          <div className="stack" style={{ marginTop: 16, gap: 8 }}>
            <div style={{ fontWeight: 650 }}>Did you take your break?</div>
            <div className="muted small">You worked over {breakAfter} hours without recording a {breakMin} minute break.</div>
            <button className="big" onClick={() => doClockOut('took_unrecorded')}>Yes, I forgot to record it</button>
            <button className="big" onClick={() => doClockOut('no_break')}>No, I didn&apos;t get a break</button>
            <button className="big" onClick={() => doClockOut('not_needed')}>I didn&apos;t need one</button>
          </div>
        ) : (
          <div className="hero-actions">
            {openTs ? <>
              <button className="big" onClick={breakToggle} disabled={busy}>{onBreak ? 'End break' : 'Start break'}</button>
              <button className="big go" onClick={clockOut} disabled={busy}>Clock out</button>
            </> : <>
              <button className="big go" onClick={() => clockIn()} disabled={busy}>{busy ? 'Checking location…' : 'Start shift'}</button>
              <button className="big" style={{ flex: '0 0 64px' }} aria-label="More options" onClick={() => { setUnschedLoc(myLocations[0]?.id || ''); setMore(true); }}>•••</button>
            </>}
          </div>
        )}
      </div>

      <InstallCard compact />
      {todo > 0 && <Link href="/onboarding/" className="alert info" style={{ display: 'block', marginBottom: 14 }}>You have {todo} getting-started step{todo === 1 ? '' : 's'} left. Tap to finish setting up.</Link>}

      {notes.length > 0 && (
        <div className="card" style={{ marginBottom: 14 }}>
          <div className="card-title"><span className="tile violet"><IInbox /></span><h2>Notifications</h2><button className="ghost sm" onClick={markRead}>Mark read</button></div>
          {notes.map((n) => (
            <Link key={n.id} href={n.link ? `${n.link.replace(/\/?$/, '/')}` : '/me/'} className="linkrow" style={{ alignItems: 'flex-start' }}>
              <div className="grow"><div style={{ fontWeight: 600 }}>{n.title}</div><div className="muted small">{n.body}</div></div>
              <span className="muted small nowrap">{fmtDateTime(n.created_at, tz).split(', ').slice(-1)[0]}</span>
            </Link>
          ))}
        </div>
      )}

      {app.isManager && (
        <div className="card" style={{ marginBottom: 14 }}>
          <div className="card-title"><span className="tile violet"><IInbox /></span><h2>Manager</h2></div>
          <Link href="/today/" className="linkrow">Who&apos;s on today<IChevron className="chev" /></Link>
          <Link href="/requests/" className="linkrow">Requests to approve{mgr.requests > 0 && <span className="pill-count" style={{ marginLeft: 'auto' }}>{mgr.requests}</span>}<IChevron className="chev" style={{ marginLeft: mgr.requests ? 6 : 'auto' }} /></Link>
          <Link href="/timesheets/" className="linkrow">Timesheets to approve{mgr.pendingTs > 0 && <span className="pill-count" style={{ marginLeft: 'auto' }}>{mgr.pendingTs}</span>}<IChevron className="chev" style={{ marginLeft: mgr.pendingTs ? 6 : 'auto' }} /></Link>
          <Link href="/roster/" className="linkrow">Roster<IChevron className="chev" /></Link>
        </div>
      )}

      <div className="card" style={{ marginBottom: 14 }}>
        <div className="card-title"><span className="tile green"><ICalendar /></span><h2>Shifts</h2>
          {unconfirmed.length > 0 && <button className="primary sm" onClick={confirmAll}>Confirm {unconfirmed.length}</button>}</div>
        <div style={{ marginTop: 6 }}>
          {upcoming.length === 0 && <div className="muted" style={{ padding: '10px 0' }}>No upcoming shifts published yet.</div>}
          {upcoming.slice(0, 3).map((s) => (
            <Link key={s.id} href="/shifts/" className="shift-line" style={{ display: 'block', color: 'inherit' }}>
              <div className="when">{shiftText(s)}</div>
              <div className="where">{area(s.area_id)?.name} · {biz.name} {locName(s.location_id)}{s.notes ? ` · ${s.notes}` : ''}</div>
            </Link>
          ))}
        </div>
        <Link href="/shifts/" className="linkrow">All upcoming shifts<span className="pill-count" style={{ marginLeft: 'auto' }}>{upcoming.length}</span><IChevron className="chev" style={{ marginLeft: 6 }} /></Link>
        <Link href="/shifts/#open" className="linkrow">Available shifts{openCount > 0 && <span className="pill-count" style={{ marginLeft: 'auto' }}>{openCount}</span>}<IChevron className="chev" style={{ marginLeft: openCount ? 6 : 'auto' }} /></Link>
        <Link href="/my-timesheets/" className="linkrow">My timesheets<IChevron className="chev" /></Link>
      </div>

      <div className="card" style={{ marginBottom: 14 }}>
        <div className="card-title"><span className="tile red"><IUmbrella /></span><h2>Time off</h2><Link href="/leave/?new=1" style={{ fontWeight: 600 }}>Add leave</Link></div>
        {leave.map((l) => (
          <Link key={l.id} href="/leave/" className="shift-line" style={{ display: 'block', color: 'inherit' }}>
            <div className="row" style={{ justifyContent: 'space-between' }}><div className="when" style={{ fontSize: 15 }}>{leaveNames[l.leave_type_id] || 'Leave'}</div>{l.status === 'pending' && <span className="badge warn">Pending</span>}</div>
            <div className="where">{fmtDay(l.start_date, 'EEE, d MMM yyyy')}{l.end_date !== l.start_date ? ` – ${fmtDay(l.end_date, 'EEE, d MMM yyyy')}` : ''}</div>
          </Link>
        ))}
        <Link href="/leave/" className="linkrow">Leave<IChevron className="chev" /></Link>
        <Link href="/leave/#availability" className="linkrow">Availability<IChevron className="chev" /></Link>
      </div>

      <div className="card" style={{ marginBottom: 14 }}>
        <div className="card-title"><span className="tile amber"><IStar /></span><h2>Tasks</h2></div>
        <Link href="/tasks/" className="linkrow">My tasks{taskCount ? <span className="pill-count" style={{ marginLeft: 'auto' }}>{taskCount}</span> : null}<IChevron className="chev" style={{ marginLeft: taskCount ? 6 : 'auto' }} /></Link>
        <Link href="/documents/" className="linkrow"><IDoc width={18} height={18} style={{ color: 'var(--ink-3)' }} />Documents<IChevron className="chev" /></Link>
      </div>

      {more && (
        <Modal title="Start shift" onClose={() => setMore(false)} footer={<><button onClick={() => setMore(false)}>Cancel</button><button className="go" disabled={busy || !unschedLoc} onClick={() => clockIn(unschedLoc)}>Start unscheduled shift</button></>}>
          <p className="muted" style={{ margin: 0 }}>Not on the roster right now? You can still start a shift. Your manager will see it marked as unscheduled.</p>
          <Field label="Where are you working?">
            <select value={unschedLoc} onChange={(e) => setUnschedLoc(e.target.value)}>
              {myLocations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          </Field>
          <p className="muted small" style={{ margin: 0 }}>Your location is checked when you start and end a shift.</p>
        </Modal>
      )}
    </div>
  );
}

'use client';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Shell } from '@/components/Shell';
import { Field, Modal } from '@/components/ui';
import { InstallCard } from '@/components/Pwa';
import { Lights, Snow } from '@/components/Festive';
import { useFestive } from '@/lib/festive';
import { CameraCapture } from '@/components/CameraCapture';
import { IClock, IBuilding, IPin, ICoffee, IClose, ISearch } from '@/components/Icons';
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
  const [sheet, setSheet] = useState(false);
  const [detail, setDetail] = useState<Shift | null>(null);
  const [cam, setCam] = useState<{ title: string; logo: boolean; resolve: (p: string | null) => void } | null>(null);
  /** Opens the camera (3, 2, 1) when the location needs a photo. Returns undefined when no photo is needed, null if cancelled. */
  const photoFor = (locId: string | null | undefined, kind: 'in' | 'out') => {
    const l = app.locations.find((x) => x.id === locId);
    if (!l || !(kind === 'in' ? l.photo_clock_in : l.photo_clock_out)) return Promise.resolve(undefined);
    const take = () => new Promise<string | null>((resolve) => setCam({ title: kind === 'in' ? 'Photo to start your shift' : 'Photo to end your shift', logo: !!l.photo_logo, resolve }));
    if (!l.photo_logo) return take();
    // The photo is checked for the AMA logo before the clock-in is sent
    return (async () => {
      for (let tries = 0; tries < 5; tries++) {
        const photo = await take();
        if (!photo) return null;
        setBusy(true);
        const { data, error } = await supabase.functions.invoke('rs-photo-check', { body: { photo, location_id: l.id } });
        setBusy(false);
        if (error) { app.toast(errMsg(error), 'error'); return null; }
        if ((data as { ok?: boolean })?.ok) return photo;
        app.toast((data as { reason?: string })?.reason || 'The AMA logo isn\'t in the photo. Try again.', 'error');
      }
      return null;
    })();
  };
  const locAllows = (locId: string | null | undefined, kind: 'in' | 'out') => {
    const l = app.locations.find((x) => x.id === locId);
    return !l || (kind === 'in' ? l.phone_clock_in !== false : l.phone_clock_out !== false);
  };
  const [sheetArea, setSheetArea] = useState<string | null>(null);
  const [comment, setComment] = useState('');
  const [picker, setPicker] = useState(false);
  const festive = useFestive();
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
  useEffect(() => {
    if (!me) return;
    const ch = supabase.channel(`rs-home-${me.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'rs_shifts', filter: `member_id=eq.${me.id}` }, () => load())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'rs_timesheets', filter: `member_id=eq.${me.id}` }, () => load())
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'rs_notifications', filter: `member_id=eq.${me.id}` }, () => load())
      .subscribe();
    const onVis = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', onVis);
    return () => { supabase.removeChannel(ch); document.removeEventListener('visibilitychange', onVis); };
  }, [me, load]);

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
    } else { app.toast(ok); setMore(false); setSheet(false); setComment(''); }
    load();
  };
  const startShift = async (o: { shift?: string | null; area?: string | null; loc?: string | null; comment?: string | null }) => {
    const locId = o.area ? app.areas.find((a) => a.id === o.area)?.location_id : o.loc;
    const photo = await photoFor(locId, 'in');
    if (photo === null) return;
    return act((pos) => supabase.rpc('rs_start_shift_v2', { p_business: biz.id, p_lat: pos?.lat ?? null, p_lng: pos?.lng ?? null,
      p_shift: o.shift ?? null, p_area: o.area ?? null, p_comment: o.comment ?? null, p_photo: photo ?? null }), 'Shift started');
  };
  const clockIn = (loc?: string) => {
    const area = app.areas.filter((a) => a.location_id === loc && !a.archived).sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0))[0];
    return startShift({ area: area?.id ?? null, loc });
  };
  // The shift the Start shift sheet is about: the next rostered shift that hasn't been clocked yet
  const sheetShift = next && new Date(next.start_at).getTime() - now < 12 * 3600000 ? next : null;
  const startFromSheet = () => startShift({ shift: sheetArea ? null : sheetShift?.id ?? null, area: sheetArea, loc: sheetShift?.location_id, comment: comment || null });
  const openSheet = () => {
    if (!sheetShift && !myLocations.length) return app.toast('You are not set up at any location yet', 'error');
    setSheetArea(sheetShift ? null : null); setComment('');
    if (!sheetShift) { setUnschedLoc(myLocations[0]?.id || ''); setMore(true); return; }
    setSheet(true);
  };
  const myAreas = app.areas.filter((a) => !a.archived && myLocations.some((l) => l.id === a.location_id));
  const settingsB = (biz.settings || {}) as Record<string, string>;
  const breakAfter = Number(settingsB.break_after_hours ?? 5);
  const breakMin = Number(settingsB.break_min_minutes ?? 30);
  const doClockOut = async (answer: string | null) => {
    setAskBreak(false);
    const photo = await photoFor(openTs?.location_id, 'out');
    if (photo === null) return;
    act((pos) => supabase.rpc('rs_clock_out_v2', { p_business: biz.id, p_lat: pos?.lat ?? null, p_lng: pos?.lng ?? null, p_break_answer: answer, p_photo: photo ?? null }), 'Clocked out');
  };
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
      {festive.season && festive.snow && <Snow />}
      <div className={`hero-clock${festive.season && festive.lights ? ' lit' : ''}`}>
        {festive.season && festive.lights && <Lights />}
        <div className="now">{fmtTime(nowIso, tz).replace(/(am|pm)$/, ' $1')}</div>
        <div className="status">{status}</div>
        {!openTs && next && (
          <button type="button" className="shift-pick" onClick={() => setDetail(next)}>{area(next.area_id)?.name}, {fmtTime(next.start_at, tz)} – {next.until_required ? 'until required' : fmtTime(next.end_at, tz)} <IChevronDown width={16} height={16} /></button>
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
              {app.can('clock_out_phone') && locAllows(openTs.location_id, 'out')
                ? <button className="big go" onClick={clockOut} disabled={busy}>Clock out</button>
                : <div className="tablet-note">End your shift on the tablet</div>}
            </> : app.can('clock_in_phone') && locAllows(sheetShift?.location_id, 'in') ? <>
              <button className="big go" onClick={openSheet} disabled={busy}>{busy ? 'Checking location…' : 'Start shift'}</button>
              <button className="big" style={{ flex: '0 0 64px' }} aria-label="Start in another area" onClick={() => setPicker(true)}>•••</button>
            </> : <div className="tablet-note">Start your shift on the tablet at your location</div>}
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
        <div className="card-title"><span className="tile red"><IUmbrella /></span><h2>Time off</h2>{app.can('request_leave') && <Link href="/leave/?new=1" style={{ fontWeight: 600 }}>Add leave</Link>}</div>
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


      {sheet && sheetShift && (() => {
        const a = sheetArea ? app.areas.find((x) => x.id === sheetArea) : area(sheetShift.area_id);
        const locId = a?.location_id || sheetShift.location_id;
        const mins = Math.round((new Date(sheetShift.end_at).getTime() - new Date(sheetShift.start_at).getTime()) / 60000) - (sheetShift.break_minutes || 0);
        const len = `${Math.floor(mins / 60)}h${mins % 60 ? ` ${mins % 60}m` : ''}`;
        return (
          <div className="sheet-backdrop" onClick={() => setSheet(false)}>
            <div className="sheet" role="dialog" aria-modal="true" aria-label="Start shift" onClick={(e) => e.stopPropagation()}>
              <div className="sheet-head">
                <button className="icon-btn" aria-label="Close" onClick={() => setSheet(false)}><IClose /></button>
                <h2>Start shift</h2><span style={{ width: 38 }} />
              </div>
              <div className="sheet-body">
                <div className="sheet-row"><IClock /><div><div>Starting at {fmtTime(nowIso, tz)}</div><div className="muted small">{fmtTime(sheetShift.start_at, tz)} – {sheetShift.until_required ? 'until required' : `${fmtTime(sheetShift.end_at, tz)} (${len})`}</div></div></div>
                <button className="sheet-row as-row" onClick={() => setPicker(true)}><IBuilding /><div className="grow">{locName(locId)}</div><IChevron className="chev" /></button>
                <button className="sheet-row as-row" onClick={() => setPicker(true)}><IPin /><div className="grow"><div>{a?.name || 'No area'}</div>{!sheetArea && <div className="muted small">{fmtTime(sheetShift.start_at, tz)} – {sheetShift.until_required ? 'until required' : fmtTime(sheetShift.end_at, tz)}</div>}{sheetArea && <div className="muted small">Different from your rostered area</div>}</div><IChevron className="chev" /></button>
                <div className="sheet-row"><ICoffee /><div>{sheetShift.break_minutes ? `${sheetShift.break_minutes} minute break scheduled` : 'No breaks scheduled'}</div></div>
                <textarea className="comment" rows={2} placeholder="Leave a comment" value={comment} onChange={(e) => setComment(e.target.value)} />
              </div>
              <div className="sheet-foot">
                
                <button className="big go" style={{ width: '100%' }} disabled={busy} onClick={startFromSheet}>{busy ? 'Checking location…' : 'Start shift'}</button>
              </div>
            </div>
          </div>
        );
      })()}

      {picker && <AreaPicker locations={myLocations} areas={myAreas} current={sheetArea || (sheet ? sheetShift?.area_id ?? null : null)} onClose={() => setPicker(false)}
        onPick={(id) => {
          setPicker(false);
          if (sheet) { setSheetArea(id === sheetShift?.area_id ? null : id); return; }
          setSheetArea(id); setComment('');
          if (sheetShift && id === sheetShift.area_id) { setSheetArea(null); setSheet(true); return; }
          if (sheetShift) { setSheet(true); return; }
          startShift({ area: id });
        }} />}


      {cam && <CameraCapture title={cam.title} needLogo={cam.logo} logo={(biz.settings as Record<string, unknown>)?.photo_logo_ref as string | undefined} onDone={(p) => { const r = cam.resolve; setCam(null); r(p); }} />}
      {detail && (() => {
        const d = detail;
        const mins = Math.round((new Date(d.end_at).getTime() - new Date(d.start_at).getTime()) / 60000) - (d.break_minutes || 0);
        const len = `${Math.floor(mins / 60)}h${mins % 60 ? ` ${mins % 60}m` : ''}`;
        const soon = new Date(d.start_at).getTime() - now < 12 * 3600000;
        return (
          <div className="sheet-backdrop" onClick={() => setDetail(null)}>
            <div className="sheet" role="dialog" aria-modal="true" aria-label="Shift details" onClick={(e) => e.stopPropagation()}>
              <div className="sheet-head">
                <button className="icon-btn" aria-label="Close" onClick={() => setDetail(null)}><IClose /></button>
                <h2>Shift details</h2><span style={{ width: 38 }} />
              </div>
              <div className="sheet-body">
                <div className="sheet-row"><IClock /><div><div style={{ fontWeight: 650 }}>{fmtDay(localDate(d.start_at, tz), 'EEEE d MMMM')}</div><div className="muted small">{fmtTime(d.start_at, tz)} – {d.until_required ? 'until required' : `${fmtTime(d.end_at, tz)} (${len})`}</div></div></div>
                <div className="sheet-row"><IBuilding /><div>{locName(d.location_id)}</div></div>
                <div className="sheet-row"><IPin /><div>{area(d.area_id)?.name}</div></div>
                <div className="sheet-row"><ICoffee /><div>{d.break_minutes ? `${d.break_minutes} minute break` : 'No breaks scheduled'}</div></div>
                {d.notes && <div className="sheet-row"><IInbox /><div>{d.notes}</div></div>}
                {upcoming.filter((u) => u.id !== d.id).length > 0 && (
                  <>
                    <div className="place-sec" style={{ paddingLeft: 0 }}>Your next shifts</div>
                    {upcoming.filter((u) => u.id !== d.id).slice(0, 4).map((u) => (
                      <button key={u.id} className="sheet-row as-row" onClick={() => setDetail(u)}>
                        <ICalendar /><div className="grow"><div>{fmtDay(localDate(u.start_at, tz), 'EEE d MMM')}, {fmtTime(u.start_at, tz)} – {u.until_required ? 'until required' : fmtTime(u.end_at, tz)}</div><div className="muted small">{area(u.area_id)?.name} · {locName(u.location_id)}</div></div><IChevron className="chev" />
                      </button>
                    ))}
                  </>
                )}
              </div>
              <div className="sheet-foot row" style={{ gap: 8 }}>
                <Link href="/shifts/" className="btn" style={{ flex: 1, justifyContent: 'center' }}>Offer or swap</Link>
                {soon && d.id === next?.id && !openTs && app.can('clock_in_phone') && locAllows(d.location_id, 'in') && <button className="go" style={{ flex: 1 }} onClick={() => { setDetail(null); openSheet(); }}>Start shift</button>}
              </div>
            </div>
          </div>
        );
      })()}
      {more && (
        <Modal title="Start shift" onClose={() => setMore(false)} footer={<><button onClick={() => setMore(false)}>Cancel</button><button className="go" disabled={busy || !unschedLoc} onClick={() => clockIn(unschedLoc)}>Start unscheduled shift</button></>}>
          
          <Field label="Where are you working?">
            <select value={unschedLoc} onChange={(e) => setUnschedLoc(e.target.value)}>
              {myLocations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          </Field>
          
        </Modal>
      )}
    </div>
  );
}

type Loc = { id: string; name: string };
type AreaT = { id: string; name: string; location_id: string; colour?: string | null };
/** Pick an area to work in, grouped by location, with search. */
function AreaPicker({ locations, areas, current, onClose, onPick }: { locations: Loc[]; areas: AreaT[]; current: string | null; onClose: () => void; onPick: (id: string) => void }) {
  const [q, setQ] = useState('');
  const term = q.trim().toLowerCase();
  const groups = locations.map((l) => ({ l, items: areas.filter((a) => a.location_id === l.id && (!term || a.name.toLowerCase().includes(term) || l.name.toLowerCase().includes(term))) })).filter((g) => g.items.length);
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet full" role="dialog" aria-modal="true" aria-label="Select area" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <button className="icon-btn" aria-label="Close" onClick={onClose}><IClose /></button>
          <h2>Select area</h2><span style={{ width: 38 }} />
        </div>
        <div style={{ padding: '0 16px 10px' }}>
          <label className="search-box"><ISearch /><input autoFocus placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} /></label>
        </div>
        <div className="sheet-body" style={{ paddingTop: 0 }}>
          {!groups.length && <p className="muted" style={{ textAlign: 'center', padding: 20 }}>No areas match.</p>}
          {groups.map(({ l, items }) => (
            <div key={l.id}>
              <div className="area-pick-loc">{l.name}</div>
              {items.map((a) => (
                <button key={a.id} className="area-pick-item" onClick={() => onPick(a.id)}>
                  <span className="area-chip" style={{ background: a.colour || 'var(--accent)' }}><IBuilding width={14} height={14} /></span>
                  <span className="grow">{a.name}</span>
                  {current === a.id && <span style={{ color: 'var(--accent)', fontWeight: 700 }}>&#10003;</span>}
                </button>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

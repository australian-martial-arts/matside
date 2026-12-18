'use client';
import { useCallback, useEffect, useState } from 'react';
import { Shell } from '@/components/Shell';
import { Empty, Field, LeaveBadge, Modal } from '@/components/ui';
import { useApp } from '@/lib/app';
import { supabase, errMsg } from '@/lib/supabase';
import { addDays, fmtDay, fmtHours, today } from '@/lib/time';
import { WEEKDAYS, type Availability, type LeaveRequest, type LeaveType } from '@/lib/types';

export default function LeavePage() {
  return <Shell><Leave /></Shell>;
}

const hm = (t: string | null) => (t ? t.slice(0, 5) : '');

function Leave() {
  const app = useApp();
  const biz = app.business!;
  const me = app.me;
  const [types, setTypes] = useState<LeaveType[]>([]);
  const [balances, setBalances] = useState<Record<string, number>>({});
  const [requests, setRequests] = useState<LeaveRequest[]>([]);
  const [avail, setAvail] = useState<Availability[]>([]);
  const [form, setForm] = useState<{ type: string; start: string; end: string; hours: string; reason: string; file: File | null } | null>(null);
  const [av, setAv] = useState<{ recurring: boolean; days: number[]; date: string; allDay: boolean; start: string; end: string; kind: 'unavailable' | 'preferred'; note: string; location: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!me) return;
    const [t, b, r, a] = await Promise.all([
      supabase.from('rs_leave_types').select('*').eq('business_id', biz.id).eq('archived', false).order('sort_order'),
      supabase.from('rs_leave_balances').select('leave_type_id, hours').eq('member_id', me.id),
      supabase.from('rs_leave_requests').select('*').eq('member_id', me.id).order('start_date', { ascending: false }).limit(30),
      supabase.from('rs_availability').select('*').eq('member_id', me.id).order('weekday').order('on_date'),
    ]);
    setTypes((t.data || []) as LeaveType[]);
    setBalances(Object.fromEntries((b.data || []).map((x: { leave_type_id: string; hours: number }) => [x.leave_type_id, Number(x.hours)])));
    setRequests((r.data || []) as LeaveRequest[]);
    setAvail((a.data || []) as Availability[]);
  }, [biz.id, me]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!me || !types.length) return;
    if (new URLSearchParams(window.location.search).get('new') && !form && app.can('request_leave')) {
      const mt = types.filter((t) => t.applies_to.includes(me.employment_type));
      if (mt.length) setForm({ type: mt[0].id, start: addDays(today(biz.timezone), 7), end: addDays(today(biz.timezone), 7), hours: '7.6', reason: '', file: null });
      window.history.replaceState(null, '', window.location.pathname);
    }
    if (window.location.hash === '#availability') document.getElementById('availability')?.scrollIntoView();
  }, [types]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!me) return <div className="card">You need a staff profile in {biz.name} to request leave.</div>;
  const myTypes = types.filter((t) => t.applies_to.includes(me.employment_type));

  const submit = async () => {
    if (!form) return;
    const t = types.find((x) => x.id === form.type);
    if (!t) return app.toast('Choose a leave type', 'error');
    setBusy(true);
    try {
      let path: string | null = null;
      if (form.file) {
        path = `${biz.id}/${me.id}/${Date.now()}-${form.file.name.replace(/[^\w.-]+/g, '_')}`;
        const { error } = await supabase.storage.from('rs-files').upload(path, form.file);
        if (error) throw error;
      }
      const { error } = await supabase.rpc('rs_request_leave', {
        p_type: form.type, p_start: form.start, p_end: form.end, p_hours: Number(form.hours) || 0, p_reason: form.reason, p_document: path,
      });
      if (error) throw error;
      app.toast('Leave requested. Your manager has been notified.');
      setForm(null); load();
    } catch (e) { app.toast(errMsg(e), 'error'); } finally { setBusy(false); }
  };

  const cancel = async (id: string) => {
    if (!confirm('Cancel this leave request?')) return;
    const { error } = await supabase.rpc('rs_cancel_leave', { p_id: id });
    if (error) app.toast(errMsg(error), 'error'); else { app.toast('Cancelled'); load(); }
  };

  const saveAv = async () => {
    if (!av) return;
    if (av.recurring && !av.days.length) return app.toast('Pick at least one day', 'error');
    if (!av.allDay && !(av.end > av.start)) return app.toast('The finish time must be after the start time', 'error');
    const base = {
      business_id: biz.id, member_id: me.id, kind: av.kind, note: av.note || null, location_id: av.location || null,
      start_time: av.allDay ? null : av.start, end_time: av.allDay ? null : av.end,
    };
    // Every week: one row per day picked (all seven = every day). One date: a single row.
    const rows: Record<string, unknown>[] = !av.recurring ? [{ ...base, weekday: null, on_date: av.date }]
      : av.days.length === 7 ? [{ ...base, weekday: null, on_date: null }]
      : av.days.map((d) => ({ ...base, weekday: d, on_date: null }));
    const { error } = await supabase.from('rs_availability').insert(rows);
    if (error) return app.toast(errMsg(error), 'error');
    setAv(null); load();
  };
  const delAv = async (id: string) => {
    const { error } = await supabase.from('rs_availability').delete().eq('id', id);
    if (error) app.toast(errMsg(error), 'error'); else load();
  };

  const days = form ? Math.max(1, Math.round((new Date(form.end).getTime() - new Date(form.start).getTime()) / 864e5) + 1) : 0;
  const recurring = avail.filter((a) => !a.on_date);
  const locName = (id?: string | null) => (id ? app.locations.find((l) => l.id === id)?.name || 'Unknown location' : 'All locations');
  const myLocs = app.locations.filter((l) => !l.archived && (!(app.memberLocations[me.id] || []).length || (app.memberLocations[me.id] || []).includes(l.id)));
  const kindBadge = (a: Availability) => <span className={`badge ${a.kind === 'unavailable' ? 'bad' : 'ok'}`}>{a.kind === 'unavailable' ? 'Not available' : 'Available'}</span>;
  const timeTxt = (a: Availability) => (a.start_time ? `${hm(a.start_time)}–${hm(a.end_time)}` : 'all day');
  const oneOff = avail.filter((a) => a.on_date && a.on_date >= today(biz.timezone));

  return (
    <>
      <div className="page-head">
        <h1>Leave and availability</h1>
        <div className="row">
          {app.can('set_availability') && <button onClick={() => setAv({ recurring: true, days: [], date: today(biz.timezone), allDay: true, start: '09:00', end: '17:00', kind: 'preferred', note: '', location: app.locationId || '' })}>Add availability</button>}
          {app.can('request_leave') && <button className="primary" disabled={!myTypes.length} onClick={() => setForm({ type: myTypes[0]?.id || '', start: addDays(today(biz.timezone), 7), end: addDays(today(biz.timezone), 7), hours: '7.6', reason: '', file: null })}>Request leave</button>}
        </div>
      </div>

      {myTypes.some((t) => t.paid) && (
        <div className="stats">
          {myTypes.filter((t) => t.paid).map((t) => (
            <div key={t.id} className="stat">
              <div className="k">{t.name}</div>
              <div className="v">{fmtHours(balances[t.id] || 0)} h</div>
              {t.accrues_per_hour > 0 && <div className="muted small">Builds up {(t.accrues_per_hour * 38).toFixed(2)} h per 38 h worked</div>}
            </div>
          ))}
        </div>
      )}

      <div className="grid2" style={{ alignItems: 'start' }}>
        <div className="card">
          <h2>My leave</h2>
          {requests.length === 0 ? <Empty>No leave requests yet.</Empty> : (
            <div className="list">
              {requests.map((r) => (
                <div key={r.id} className="item">
                  <div className="grow">
                    <strong>{types.find((t) => t.id === r.leave_type_id)?.name || 'Leave'}</strong>
                    <div className="muted small">
                      {fmtDay(r.start_date)}{r.end_date !== r.start_date ? ` – ${fmtDay(r.end_date)}` : ''} · {fmtHours(Number(r.hours))} h
                      {r.decision_note ? ` · ${r.decision_note}` : ''}
                    </div>
                  </div>
                  <LeaveBadge s={r.status} />
                  {(r.status === 'pending' || (r.status === 'approved' && r.start_date > today(biz.timezone))) && <button className="sm" onClick={() => cancel(r.id)}>Cancel</button>}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="card" id="availability">
          <h2>Availability</h2>
          {avail.length === 0 && <Empty>No availability set. You're shown as available any time.</Empty>}
          {recurring.length > 0 && <h3>Every week</h3>}
          <div className="list">
            {recurring.map((a) => (
              <div key={a.id} className="item">
                <div className="grow"><strong>{a.weekday == null ? 'Every day' : WEEKDAYS[a.weekday]}</strong> {timeTxt(a)}
                  <div className="muted small">{locName(a.location_id)}{a.note ? ` · ${a.note}` : ''}</div></div>
                {kindBadge(a)}
                <button className="sm" onClick={() => delAv(a.id)}>Remove</button>
              </div>
            ))}
          </div>
          {oneOff.length > 0 && <h3 style={{ marginTop: 10 }}>One-off</h3>}
          <div className="list">
            {oneOff.map((a) => (
              <div key={a.id} className="item">
                <div className="grow"><strong>{fmtDay(a.on_date!)}</strong> {timeTxt(a)}
                  <div className="muted small">{locName(a.location_id)}{a.note ? ` · ${a.note}` : ''}</div></div>
                {kindBadge(a)}
                <button className="sm" onClick={() => delAv(a.id)}>Remove</button>
              </div>
            ))}
          </div>
        </div>
      </div>

      {form && (() => {
        const t = types.find((x) => x.id === form.type);
        const bal = t ? balances[t.id] || 0 : 0;
        return (
          <Modal title="Request leave" onClose={() => setForm(null)} footer={<><button onClick={() => setForm(null)}>Cancel</button><button className="primary" onClick={submit} disabled={busy}>{busy ? 'Sending…' : 'Send request'}</button></>}>
            <Field label="Leave type">
              <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
                {myTypes.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select>
            </Field>
            <div className="grid2">
              <Field label="First day"><input type="date" value={form.start} onChange={(e) => setForm({ ...form, start: e.target.value, end: e.target.value > form.end ? e.target.value : form.end })} /></Field>
              <Field label="Last day"><input type="date" min={form.start} value={form.end} onChange={(e) => setForm({ ...form, end: e.target.value })} /></Field>
            </div>
            <Field label="Total hours" hint={`${days} day${days === 1 ? '' : 's'}. A standard full-time day is 7.6 hours.`}>
              <input type="number" min={0} step="0.1" value={form.hours} onChange={(e) => setForm({ ...form, hours: e.target.value })} />
            </Field>
            {t?.paid && (
              <div className={`alert ${bal - (Number(form.hours) || 0) < 0 ? 'warn' : 'info'}`}>
                Balance: {fmtHours(bal)} h. After this request: {fmtHours(bal - (Number(form.hours) || 0))} h.
                {bal - (Number(form.hours) || 0) < 0 && !t.allow_negative && ' This would go below zero, so your manager may decline it.'}
              </div>
            )}
            <Field label="Reason (optional)"><input value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} /></Field>
            {t?.requires_document && (
              <Field label="Supporting document" hint="For example, a medical certificate">
                <input type="file" accept="image/*,.pdf" onChange={(e) => setForm({ ...form, file: e.target.files?.[0] || null })} />
              </Field>
            )}
          </Modal>
        );
      })()}

      {av && (
        <Modal title="Add availability" onClose={() => setAv(null)} footer={<><button onClick={() => setAv(null)}>Cancel</button><button className="primary" onClick={saveAv}>Save</button></>}>
          <div className="seg" style={{ alignSelf: 'start' }}>
            <button className={av.kind === 'preferred' ? 'on' : ''} onClick={() => setAv({ ...av, kind: 'preferred' })}>Available</button>
            <button className={av.kind === 'unavailable' ? 'on' : ''} onClick={() => setAv({ ...av, kind: 'unavailable' })}>Not available</button>
          </div>
          <Field label="Location" hint={av.kind === 'unavailable' ? 'Choose a location if you can work elsewhere but not there.' : undefined}>
            <select value={av.location} onChange={(e) => setAv({ ...av, location: e.target.value })}>
              <option value="">All locations</option>
              {myLocs.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          </Field>
          <div className="seg" style={{ alignSelf: 'start' }}>
            <button className={av.recurring ? 'on' : ''} onClick={() => setAv({ ...av, recurring: true })}>Every week</button>
            <button className={!av.recurring ? 'on' : ''} onClick={() => setAv({ ...av, recurring: false })}>One date</button>
          </div>
          {av.recurring
            ? <Field label="Days">
                <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
                  {[1, 2, 3, 4, 5, 6, 0].map((i) => (
                    <button key={i} type="button" className={`sm ${av.days.includes(i) ? 'primary' : ''}`} aria-pressed={av.days.includes(i)}
                      onClick={() => setAv({ ...av, days: av.days.includes(i) ? av.days.filter((x) => x !== i) : [...av.days, i] })}>{WEEKDAYS[i].slice(0, 3)}</button>
                  ))}
                  <button type="button" className="sm" onClick={() => setAv({ ...av, days: av.days.length === 7 ? [] : [0, 1, 2, 3, 4, 5, 6] })}>{av.days.length === 7 ? 'Clear' : 'Every day'}</button>
                </div>
              </Field>
            : <Field label="Date"><input type="date" value={av.date} onChange={(e) => setAv({ ...av, date: e.target.value })} /></Field>}
          <label className="check"><input type="checkbox" checked={av.allDay} onChange={(e) => setAv({ ...av, allDay: e.target.checked })} />All day</label>
          {!av.allDay && (
            <div className="grid2">
              <Field label="From"><input type="time" value={av.start} onChange={(e) => setAv({ ...av, start: e.target.value })} /></Field>
              <Field label="To"><input type="time" value={av.end} onChange={(e) => setAv({ ...av, end: e.target.value })} /></Field>
            </div>
          )}
          <Field label="Note (optional)"><input value={av.note} onChange={(e) => setAv({ ...av, note: e.target.value })} placeholder="e.g. Uni lectures" /></Field>
        </Modal>
      )}
    </>
  );
}

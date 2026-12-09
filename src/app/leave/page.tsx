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
  const [av, setAv] = useState<{ recurring: boolean; weekday: number; date: string; allDay: boolean; start: string; end: string; kind: 'unavailable' | 'preferred'; note: string } | null>(null);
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
    if (new URLSearchParams(window.location.search).get('new') && !form) {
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
    const row = {
      business_id: biz.id, member_id: me.id, kind: av.kind, note: av.note || null,
      weekday: av.recurring ? av.weekday : null, on_date: av.recurring ? null : av.date,
      start_time: av.allDay ? null : av.start, end_time: av.allDay ? null : av.end,
    };
    const { error } = await supabase.from('rs_availability').insert(row);
    if (error) return app.toast(errMsg(error), 'error');
    setAv(null); load();
  };
  const delAv = async (id: string) => {
    const { error } = await supabase.from('rs_availability').delete().eq('id', id);
    if (error) app.toast(errMsg(error), 'error'); else load();
  };

  const days = form ? Math.max(1, Math.round((new Date(form.end).getTime() - new Date(form.start).getTime()) / 864e5) + 1) : 0;
  const recurring = avail.filter((a) => a.weekday !== null);
  const oneOff = avail.filter((a) => a.on_date && a.on_date >= today(biz.timezone));

  return (
    <>
      <div className="page-head">
        <h1>Leave and availability</h1>
        <div className="row">
          <button onClick={() => setAv({ recurring: true, weekday: 1, date: today(biz.timezone), allDay: true, start: '09:00', end: '17:00', kind: 'unavailable', note: '' })}>Add availability</button>
          <button className="primary" disabled={!myTypes.length} onClick={() => setForm({ type: myTypes[0]?.id || '', start: addDays(today(biz.timezone), 7), end: addDays(today(biz.timezone), 7), hours: '7.6', reason: '', file: null })}>Request leave</button>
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
          <p className="muted small">Tell your manager when you can't work, or when you'd prefer to. The roster warns them if they schedule you then.</p>
          {avail.length === 0 && <Empty>No availability set. You're shown as available any time.</Empty>}
          {recurring.length > 0 && <h3>Every week</h3>}
          <div className="list">
            {recurring.map((a) => (
              <div key={a.id} className="item">
                <div className="grow"><strong>{WEEKDAYS[a.weekday!]}</strong> {a.start_time ? `${hm(a.start_time)}–${hm(a.end_time)}` : 'all day'}
                  {a.note && <div className="muted small">{a.note}</div>}</div>
                <span className={`badge ${a.kind === 'unavailable' ? 'bad' : 'ok'}`}>{a.kind === 'unavailable' ? "Can't work" : 'Prefer to work'}</span>
                <button className="sm" onClick={() => delAv(a.id)}>Remove</button>
              </div>
            ))}
          </div>
          {oneOff.length > 0 && <h3 style={{ marginTop: 10 }}>One-off</h3>}
          <div className="list">
            {oneOff.map((a) => (
              <div key={a.id} className="item">
                <div className="grow"><strong>{fmtDay(a.on_date!)}</strong> {a.start_time ? `${hm(a.start_time)}–${hm(a.end_time)}` : 'all day'}
                  {a.note && <div className="muted small">{a.note}</div>}</div>
                <span className={`badge ${a.kind === 'unavailable' ? 'bad' : 'ok'}`}>{a.kind === 'unavailable' ? "Can't work" : 'Prefer to work'}</span>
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
            <button className={av.kind === 'unavailable' ? 'on' : ''} onClick={() => setAv({ ...av, kind: 'unavailable' })}>Can&apos;t work</button>
            <button className={av.kind === 'preferred' ? 'on' : ''} onClick={() => setAv({ ...av, kind: 'preferred' })}>Prefer to work</button>
          </div>
          <div className="seg" style={{ alignSelf: 'start' }}>
            <button className={av.recurring ? 'on' : ''} onClick={() => setAv({ ...av, recurring: true })}>Every week</button>
            <button className={!av.recurring ? 'on' : ''} onClick={() => setAv({ ...av, recurring: false })}>One date</button>
          </div>
          {av.recurring
            ? <Field label="Day"><select value={av.weekday} onChange={(e) => setAv({ ...av, weekday: Number(e.target.value) })}>{WEEKDAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}</select></Field>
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

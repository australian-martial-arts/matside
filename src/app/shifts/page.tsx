'use client';
import { useCallback, useEffect, useState } from 'react';
import { Shell } from '@/components/Shell';
import { Empty, Field, Modal } from '@/components/ui';
import { useApp } from '@/lib/app';
import { supabase, errMsg } from '@/lib/supabase';
import { addDays, fmtDay, fmtTime, localDate, range, startOfWeek, today, zoned } from '@/lib/time';
import type { Shift, ShiftRequest } from '@/lib/types';

export default function ShiftsPage() {
  return <Shell><Shifts /></Shell>;
}

const KIND_LABEL: Record<ShiftRequest['kind'], string> = { claim: 'Claim', offer: 'Offer', giveaway: 'Give away', swap: 'Swap' };
const STATUS_LABEL: Record<ShiftRequest['status'], string> = {
  awaiting_colleague: 'Waiting for colleague', awaiting_manager: 'Waiting for manager', approved: 'Approved',
  declined: 'Declined', cancelled: 'Cancelled', expired: 'Expired',
};

function Shifts() {
  const app = useApp();
  const biz = app.business!;
  const tz = biz.timezone;
  const me = app.me;
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [reqs, setReqs] = useState<ShiftRequest[]>([]);
  const [week, setWeek] = useState(() => startOfWeek(today(tz), biz.week_start));
  const [give, setGive] = useState<{ shift: Shift; to: string; note: string } | null>(null);
  const [swap, setSwap] = useState<{ shift: Shift; theirs: string; note: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const nowIso = new Date().toISOString();
    const [s, r] = await Promise.all([
      supabase.from('rs_shifts').select('*').eq('business_id', biz.id).not('published_at', 'is', null).gte('end_at', nowIso)
        .lt('start_at', new Date(Date.now() + 35 * 864e5).toISOString()).order('start_at'),
      supabase.from('rs_shift_requests').select('*').eq('business_id', biz.id).order('created_at', { ascending: false }).limit(60),
    ]);
    setShifts((s.data || []) as Shift[]);
    setReqs((r.data || []) as ShiftRequest[]);
  }, [biz.id]);
  useEffect(() => { load(); }, [load]);

  if (!me) return <div className="card">You need a staff profile in {biz.name} to use this page.</div>;

  const name = (id: string | null) => (id ? app.members.find((m) => m.id === id)?.display_name || 'A colleague' : 'Open');
  const area = (id: string) => app.areas.find((a) => a.id === id);
  const loc = (id: string) => app.locations.find((l) => l.id === id)?.name || '';
  const shiftById = (id: string | null) => shifts.find((s) => s.id === id);
  const when = (s?: Shift) => s ? `${fmtDay(localDate(s.start_at, tz), 'EEE d MMM')}, ${fmtTime(s.start_at, tz)} – ${s.until_required ? 'until required' : fmtTime(s.end_at, tz)}` : 'A shift';

  const open = shifts.filter((s) => !s.member_id);
  const mine = shifts.filter((s) => s.member_id === me.id);
  const pendingMine = (sid: string) => reqs.find((r) => r.shift_id === sid && r.from_member === me.id && ['awaiting_colleague', 'awaiting_manager'].includes(r.status));
  const forMe = reqs.filter((r) => r.status === 'awaiting_colleague' && (r.to_member === me.id || (r.to_member === null && r.kind === 'giveaway' && r.from_member !== me.id)));
  const myHistory = reqs.filter((r) => r.from_member === me.id || (r.to_member === me.id && r.status !== 'awaiting_colleague')).slice(0, 15);

  const run = async (p: PromiseLike<{ data: unknown; error: unknown }>, ok: (d: unknown) => string) => {
    setBusy(true);
    const { data, error } = await p;
    setBusy(false);
    if (error) app.toast(errMsg(error), 'error'); else { app.toast(ok(data)); load(); }
  };

  const claim = (s: Shift) => run(supabase.rpc('rs_claim_shift', { p_shift: s.id }), (d) => (d === 'approved' ? "It's yours. Shift added to your roster." : 'Request sent to your manager'));
  const respond = (r: ShiftRequest, accept: boolean) => run(supabase.rpc('rs_respond_request', { p_id: r.id, p_accept: accept }),
    (d) => (d === 'approved' ? "Done. It's on your roster." : d === 'awaiting_manager' ? 'Accepted. Waiting for manager approval.' : 'Declined'));
  const cancel = (r: ShiftRequest) => run(supabase.rpc('rs_cancel_request', { p_id: r.id }), () => 'Request cancelled');

  const colleagues = app.members.filter((m) => m.id !== me.id && m.status === 'active' && m.role !== 'advisor');
  const days = range(week, 7);
  const weekShifts = shifts.filter((s) => s.start_at >= zoned(week, '00:00', tz) && s.start_at < zoned(addDays(week, 7), '00:00', tz));

  return (
    <>
      <div className="page-head"><h1>Shifts</h1></div>
      <div className="grid2" style={{ alignItems: 'start' }}>
        <div className="stack">
          {forMe.length > 0 && (
            <div className="card" style={{ borderColor: 'var(--accent)' }}>
              <h2>Waiting on you</h2>
              <div className="list">
                {forMe.map((r) => {
                  const s = shiftById(r.shift_id);
                  const theirs = shiftById(r.swap_shift_id);
                  return (
                    <div key={r.id} className="item" style={{ alignItems: 'flex-start' }}>
                      <div className="grow">
                        <strong>{r.kind === 'offer' ? 'Shift offered to you' : r.kind === 'swap' ? `${name(r.from_member)} wants to swap` : `${name(r.from_member)} is giving away a shift`}</strong>
                        <div className="small">{r.kind === 'swap' ? <>You take: {when(s)}<br />They take: {when(theirs)}</> : when(s)}</div>
                        {s && <div className="muted small">{area(s.area_id)?.name} · {loc(s.location_id)}</div>}
                        {r.note && <div className="small">&quot;{r.note}&quot;</div>}
                      </div>
                      <div className="row">
                        {r.to_member && <button className="sm" disabled={busy} onClick={() => respond(r, false)}>Decline</button>}
                        <button className="primary sm" disabled={busy} onClick={() => respond(r, true)}>{r.kind === 'swap' ? 'Accept swap' : 'Take it'}</button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="card" id="open">
            <h2>Open shifts</h2>
            {open.length === 0 ? <Empty>No open shifts right now.</Empty> : (
              <div className="list">
                {open.map((s) => {
                  const p = pendingMine(s.id);
                  return (
                    <div key={s.id} className="item">
                      <span className="dot" style={{ background: area(s.area_id)?.colour, width: 4, height: 34 }} />
                      <div className="grow"><strong>{when(s)}</strong><div className="muted small">{area(s.area_id)?.name} · {loc(s.location_id)}</div></div>
                      {p ? <span className="badge warn">Requested</span> : <button className="primary sm" disabled={busy} onClick={() => claim(s)}>Claim</button>}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="card">
            <h2>My upcoming shifts</h2>
            {mine.length === 0 ? <Empty>No upcoming shifts.</Empty> : (
              <div className="list">
                {mine.map((s) => {
                  const p = pendingMine(s.id);
                  const started = s.start_at <= new Date().toISOString();
                  return (
                    <div key={s.id} className="item">
                      <div className="grow"><strong>{when(s)}</strong><div className="muted small">{area(s.area_id)?.name} · {loc(s.location_id)}</div></div>
                      {p ? <><span className="badge warn">{KIND_LABEL[p.kind]}: {STATUS_LABEL[p.status].toLowerCase()}</span><button className="sm" onClick={() => cancel(p)}>Cancel</button></>
                        : !started && <>
                          <button className="sm" onClick={() => setGive({ shift: s, to: '', note: '' })}>Give away</button>
                          <button className="sm" onClick={() => setSwap({ shift: s, theirs: '', note: '' })}>Swap</button>
                        </>}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div className="stack">
          <div className="card">
            <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
              <h2 style={{ margin: 0 }}>Team roster</h2>
              <div className="seg">
                <button onClick={() => setWeek(addDays(week, -7))} disabled={week <= startOfWeek(today(tz), biz.week_start)}>Prev</button>
                <button onClick={() => setWeek(addDays(week, 7))}>Next</button>
              </div>
            </div>
            <div className="muted small" style={{ marginBottom: 6 }}>{fmtDay(week, 'd MMM')} – {fmtDay(addDays(week, 6), 'd MMM')}</div>
            {days.map((d) => {
              const list = weekShifts.filter((s) => localDate(s.start_at, tz) === d);
              if (!list.length) return null;
              return (
                <div key={d} style={{ marginBottom: 10 }}>
                  <h3 style={{ marginBottom: 4 }}>{fmtDay(d, 'EEEE d MMM')}</h3>
                  {list.map((s) => (
                    <div key={s.id} className="row small" style={{ padding: '3px 0', fontWeight: s.member_id === me.id ? 650 : 400 }}>
                      <span className="dot" style={{ background: area(s.area_id)?.colour }} />
                      <span className="nowrap">{fmtTime(s.start_at, tz)}–{s.until_required ? '?' : fmtTime(s.end_at, tz)}</span>
                      <span>{s.member_id === me.id ? 'You' : name(s.member_id)}</span>
                      <span className="muted">{area(s.area_id)?.name}</span>
                    </div>
                  ))}
                </div>
              );
            })}
            {weekShifts.length === 0 && <Empty>Nothing published for this week yet.</Empty>}
          </div>

          {myHistory.length > 0 && (
            <div className="card">
              <h2>Recent requests</h2>
              <div className="list">
                {myHistory.map((r) => (
                  <div key={r.id} className="item small">
                    <div className="grow">{KIND_LABEL[r.kind]} · {when(shiftById(r.shift_id))}</div>
                    <span className={`badge ${r.status === 'approved' ? 'ok' : r.status.startsWith('awaiting') ? 'warn' : ''}`}>{STATUS_LABEL[r.status]}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {give && (
        <Modal title="Give away shift" onClose={() => setGive(null)} footer={<><button onClick={() => setGive(null)}>Cancel</button>
          <button className="primary" disabled={busy} onClick={() => { run(supabase.rpc('rs_giveaway_shift', { p_shift: give.shift.id, p_to: give.to || null, p_note: give.note }), () => (give.to ? 'Asked your colleague' : 'Shift offered to the team')); setGive(null); }}>Send</button></>}>
          <p>{when(give.shift)}</p>
          <Field label="Who should take it?">
            <select value={give.to} onChange={(e) => setGive({ ...give, to: e.target.value })}>
              <option value="">Anyone who can work it</option>
              {colleagues.map((m) => <option key={m.id} value={m.id}>{m.display_name}</option>)}
            </select>
          </Field>
          <Field label="Note (optional)"><input value={give.note} onChange={(e) => setGive({ ...give, note: e.target.value })} /></Field>
          <p className="muted small">You keep the shift until someone accepts{app.business?.settings?.auto_approve_swaps ? '' : ' and your manager approves'}.</p>
        </Modal>
      )}
      {swap && (
        <Modal title="Swap shift" onClose={() => setSwap(null)} footer={<><button onClick={() => setSwap(null)}>Cancel</button>
          <button className="primary" disabled={busy || !swap.theirs} onClick={() => { run(supabase.rpc('rs_swap_shift', { p_mine: swap.shift.id, p_theirs: swap.theirs, p_note: swap.note }), () => 'Swap request sent'); setSwap(null); }}>Send</button></>}>
          <p>Your shift: {when(swap.shift)}</p>
          <Field label="Swap for">
            <select value={swap.theirs} onChange={(e) => setSwap({ ...swap, theirs: e.target.value })}>
              <option value="">Choose a colleague&apos;s shift…</option>
              {shifts.filter((s) => s.member_id && s.member_id !== me.id && s.start_at > new Date().toISOString()).map((s) => (
                <option key={s.id} value={s.id}>{name(s.member_id)}: {when(s)}</option>
              ))}
            </select>
          </Field>
          <Field label="Note (optional)"><input value={swap.note} onChange={(e) => setSwap({ ...swap, note: e.target.value })} /></Field>
        </Modal>
      )}
    </>
  );
}

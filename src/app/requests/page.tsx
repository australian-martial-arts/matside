'use client';
import { useCallback, useEffect, useState } from 'react';
import { Shell } from '@/components/Shell';
import { Empty, LeaveBadge } from '@/components/ui';
import { useApp } from '@/lib/app';
import { supabase, errMsg } from '@/lib/supabase';
import { fmtDay, fmtHours, fmtTime, localDate, today } from '@/lib/time';
import type { LeaveRequest, LeaveType, Shift, ShiftRequest } from '@/lib/types';

export default function RequestsPage() {
  return <Shell need="manager"><Requests /></Shell>;
}

function Requests() {
  const app = useApp();
  const biz = app.business!;
  const tz = biz.timezone;
  const [leave, setLeave] = useState<LeaveRequest[]>([]);
  const [types, setTypes] = useState<LeaveType[]>([]);
  const [balances, setBalances] = useState<Record<string, number>>({});
  const [reqs, setReqs] = useState<ShiftRequest[]>([]);
  const [shifts, setShifts] = useState<Record<string, Shift>>({});
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [l, t, b, r] = await Promise.all([
      supabase.from('rs_leave_requests').select('*').eq('business_id', biz.id).or(`status.eq.pending,end_date.gte.${today(tz)}`).order('start_date'),
      supabase.from('rs_leave_types').select('*').eq('business_id', biz.id),
      supabase.from('rs_leave_balances').select('member_id, leave_type_id, hours').eq('business_id', biz.id),
      supabase.from('rs_shift_requests').select('*').eq('business_id', biz.id).in('status', ['awaiting_manager', 'awaiting_colleague']).order('created_at'),
    ]);
    setLeave((l.data || []) as LeaveRequest[]);
    setTypes((t.data || []) as LeaveType[]);
    setBalances(Object.fromEntries((b.data || []).map((x: { member_id: string; leave_type_id: string; hours: number }) => [`${x.member_id}|${x.leave_type_id}`, Number(x.hours)])));
    const rq = (r.data || []) as ShiftRequest[];
    setReqs(rq);
    const ids = [...new Set(rq.flatMap((x) => [x.shift_id, x.swap_shift_id]).filter(Boolean))] as string[];
    if (ids.length) {
      const { data } = await supabase.from('rs_shifts').select('*').in('id', ids);
      setShifts(Object.fromEntries(((data || []) as Shift[]).map((s) => [s.id, s])));
    }
  }, [biz.id, tz]);
  useEffect(() => { load(); }, [load]);

  const name = (id: string | null) => (id ? app.members.find((m) => m.id === id)?.display_name || 'Unknown' : 'Anyone');
  const typeName = (id: string) => types.find((t) => t.id === id)?.name || 'Leave';
  const when = (s?: Shift) => s ? `${fmtDay(localDate(s.start_at, tz), 'EEE d MMM')}, ${fmtTime(s.start_at, tz)}–${s.until_required ? 'until req.' : fmtTime(s.end_at, tz)}` : 'Shift';

  const decideLeave = async (r: LeaveRequest, approve: boolean) => {
    const note = approve ? null : prompt('Reason for declining (optional, shown to the staff member)') ?? null;
    setBusy(true);
    const { error } = await supabase.rpc('rs_decide_leave', { p_id: r.id, p_approve: approve, p_note: note });
    setBusy(false);
    if (error) app.toast(errMsg(error), 'error'); else { app.toast(approve ? 'Leave approved' : 'Leave declined'); load(); }
  };
  const decideShift = async (r: ShiftRequest, approve: boolean) => {
    setBusy(true);
    const { error } = await supabase.rpc('rs_decide_request', { p_id: r.id, p_approve: approve });
    setBusy(false);
    if (error) app.toast(errMsg(error), 'error'); else { app.toast(approve ? 'Approved and roster updated' : 'Declined'); load(); }
  };
  const cancelLeave = async (r: LeaveRequest) => {
    if (!confirm('Cancel this approved leave? The hours go back to their balance.')) return;
    const { error } = await supabase.rpc('rs_cancel_leave', { p_id: r.id });
    if (error) app.toast(errMsg(error), 'error'); else load();
  };
  const openDoc = async (path: string) => {
    const { data, error } = await supabase.storage.from('rs-files').createSignedUrl(path, 300);
    if (error) app.toast(errMsg(error), 'error'); else window.open(data.signedUrl, '_blank');
  };

  const pendingLeave = leave.filter((l) => l.status === 'pending');
  const upcoming = leave.filter((l) => l.status === 'approved');
  const needsMe = reqs.filter((r) => r.status === 'awaiting_manager');
  const waiting = reqs.filter((r) => r.status === 'awaiting_colleague');

  return (
    <>
      <div className="page-head"><h1>Requests</h1></div>
      <div className="grid2" style={{ alignItems: 'start' }}>
        <div className="stack">
          <div className="card">
            <h2>Leave to approve ({pendingLeave.length})</h2>
            {pendingLeave.length === 0 ? <Empty>No leave waiting.</Empty> : (
              <div className="list">
                {pendingLeave.map((r) => {
                  const t = types.find((x) => x.id === r.leave_type_id);
                  const bal = balances[`${r.member_id}|${r.leave_type_id}`] || 0;
                  return (
                    <div key={r.id} className="item" style={{ alignItems: 'flex-start' }}>
                      <div className="grow">
                        <strong>{name(r.member_id)}</strong> · {typeName(r.leave_type_id)}
                        <div className="small">{fmtDay(r.start_date)}{r.end_date !== r.start_date ? ` – ${fmtDay(r.end_date)}` : ''} · {fmtHours(Number(r.hours))} h</div>
                        {t?.paid && <div className={`small ${bal < Number(r.hours) ? '' : 'muted'}`} style={{ color: bal < Number(r.hours) ? 'var(--bad)' : undefined }}>Balance {fmtHours(bal)} h</div>}
                        {r.reason && <div className="muted small">&quot;{r.reason}&quot;</div>}
                        {r.document_path && <a href="#" className="small" onClick={(e) => { e.preventDefault(); openDoc(r.document_path!); }}>View document</a>}
                      </div>
                      <div className="row">
                        <button className="sm danger" disabled={busy} onClick={() => decideLeave(r, false)}>Decline</button>
                        <button className="sm primary" disabled={busy} onClick={() => decideLeave(r, true)}>Approve</button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
          <div className="card">
            <h2>Upcoming leave</h2>
            {upcoming.length === 0 ? <Empty>No approved leave coming up.</Empty> : (
              <div className="list">
                {upcoming.map((r) => (
                  <div key={r.id} className="item">
                    <div className="grow"><strong>{name(r.member_id)}</strong> · {typeName(r.leave_type_id)}
                      <div className="muted small">{fmtDay(r.start_date)}{r.end_date !== r.start_date ? ` – ${fmtDay(r.end_date)}` : ''}</div></div>
                    <LeaveBadge s={r.status} />
                    <button className="sm" onClick={() => cancelLeave(r)}>Cancel</button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
        <div className="stack">
          <div className="card">
            <h2>Shift changes to approve ({needsMe.length})</h2>
            {needsMe.length === 0 ? <Empty>No shift changes waiting.</Empty> : (
              <div className="list">
                {needsMe.map((r) => (
                  <div key={r.id} className="item" style={{ alignItems: 'flex-start' }}>
                    <div className="grow">
                      {r.kind === 'claim' && <><strong>{name(r.from_member)}</strong> wants an open shift</>}
                      {r.kind === 'giveaway' && <><strong>{name(r.to_member)}</strong> will take <strong>{name(r.from_member)}</strong>&apos;s shift</>}
                      {r.kind === 'swap' && <><strong>{name(r.from_member)}</strong> and <strong>{name(r.to_member)}</strong> want to swap</>}
                      {r.kind === 'offer' && <><strong>{name(r.to_member)}</strong> accepted an offer</>}
                      <div className="small">{when(shifts[r.shift_id])}{r.kind === 'swap' && <><br />for {when(shifts[r.swap_shift_id!])}</>}</div>
                      {r.note && <div className="muted small">&quot;{r.note}&quot;</div>}
                    </div>
                    <div className="row">
                      <button className="sm danger" disabled={busy} onClick={() => decideShift(r, false)}>Decline</button>
                      <button className="sm primary" disabled={busy} onClick={() => decideShift(r, true)}>Approve</button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
          <div className="card">
            <h2>Waiting on staff</h2>
            {waiting.length === 0 ? <Empty>Nothing outstanding.</Empty> : (
              <div className="list">
                {waiting.map((r) => (
                  <div key={r.id} className="item small">
                    <div className="grow">{r.kind === 'offer' ? `Offered to ${name(r.to_member)}` : r.kind === 'swap' ? `${name(r.from_member)} asked ${name(r.to_member)} to swap` : `${name(r.from_member)} giving away to ${name(r.to_member)}`}
                      <div className="muted">{when(shifts[r.shift_id])}</div></div>
                    <button className="sm" disabled={busy} onClick={() => decideShift(r, false)}>Withdraw</button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );
}

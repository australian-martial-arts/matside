'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Shell } from '@/components/Shell';
import { IBack, IBuilding, IChevron, IClock, ICoffee, IInbox, IPin, IShare } from '@/components/Icons';
import { OfferModal, SwapModal } from '@/components/ShiftActions';
import { ShiftLessons, useMyLessons } from '@/components/ShiftLessons';
import { useApp } from '@/lib/app';
import { supabase, errMsg } from '@/lib/supabase';
import { fmtDay, fmtTime, localDate } from '@/lib/time';
import type { Shift, ShiftRequest } from '@/lib/types';

export default function ShiftPage() { return <Shell><ShiftDetails /></Shell>; }

const STATUS: Record<string, string> = { awaiting_colleague: 'waiting for your colleague', awaiting_manager: 'waiting for your manager' };

function ShiftDetails() {
  const app = useApp();
  const router = useRouter();
  const biz = app.business!;
  const tz = biz.timezone;
  const [id, setId] = useState<string | null>(null);
  const [shift, setShift] = useState<Shift | null | undefined>(undefined);
  const [pending, setPending] = useState<ShiftRequest | null>(null);
  const [menu, setMenu] = useState(false);
  const [modal, setModal] = useState<'offer' | 'swap' | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const lessons = useMyLessons();

  useEffect(() => { setId(new URLSearchParams(window.location.search).get('id')); }, []);
  const load = useCallback(async () => {
    if (!id) return;
    const [s, r] = await Promise.all([
      supabase.from('rs_shifts').select('*').eq('id', id).maybeSingle(),
      supabase.from('rs_shift_requests').select('*').eq('shift_id', id).in('status', ['awaiting_colleague', 'awaiting_manager']).limit(1),
    ]);
    setShift((s.data as Shift) || null);
    setPending(((r.data || [])[0] as ShiftRequest) || null);
  }, [id]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent) => { if (!menuRef.current?.contains(e.target as Node)) setMenu(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [menu]);

  const back = () => { if (window.history.length > 1) router.back(); else router.push('/me/'); };
  const head = (
    <div className="sub-head">
      <button className="icon-btn" aria-label="Back" onClick={back}><IBack /></button>
      <h2>Shift details</h2>
      {shift ? <button className="icon-btn" aria-label="Share" onClick={() => share()}><IShare /></button> : <span style={{ width: 38 }} />}
    </div>
  );
  if (shift === undefined) return <div className="shift-page">{head}</div>;
  if (!shift) return <div className="shift-page">{head}<p className="muted">This shift isn&apos;t available any more.</p></div>;

  const loc = app.locations.find((l) => l.id === shift.location_id);
  const area = app.areas.find((a) => a.id === shift.area_id);
  const mins = Math.round((new Date(shift.end_at).getTime() - new Date(shift.start_at).getTime()) / 60000);
  const len = `${Math.floor(mins / 60)}h${mins % 60 ? ` ${mins % 60}m` : ''}`;
  const times = `${fmtTime(shift.start_at, tz)} – ${shift.until_required ? 'until required' : fmtTime(shift.end_at, tz)}`;
  const day = fmtDay(localDate(shift.start_at, tz), 'EEEE, d MMMM yyyy');
  const place = `${biz.name} ${loc?.name || ''}`.trim();
  const mine = shift.member_id === app.me?.id;
  const started = shift.start_at <= new Date().toISOString();
  const canChange = mine && !started && app.can('swap_shifts');
  const mapUrl = `https://maps.google.com/?q=${encodeURIComponent(loc?.address || place)}`;

  async function share() {
    const text = `Hi, check out my shift details!\n${day}\n${times}${shift!.until_required ? '' : ` (${len})`}\n${area?.name || ''} at ${place}`;
    try {
      if (navigator.share) await navigator.share({ text });
      else { await navigator.clipboard.writeText(text); app.toast('Shift details copied'); }
    } catch { /* closed the share sheet */ }
  }
  const cancel = async () => {
    if (!pending) return;
    const { error } = await supabase.rpc('rs_cancel_request', { p_id: pending.id });
    if (error) app.toast(errMsg(error), 'error'); else { app.toast('Request cancelled'); load(); }
  };

  return (
    <div className="shift-page">
      {head}
      <div className="sheet-row"><IClock /><div><div className="sd-main">{day}</div><div className="muted">{times}{shift.until_required ? '' : ` (${len})`}</div></div></div>
      <a className="sheet-row as-link" href={mapUrl} target="_blank" rel="noreferrer"><IBuilding /><div className="grow sd-main">{place}</div><IChevron className="chev" /></a>
      <div className="sheet-row"><IPin /><div><div className="sd-main">{area?.name || 'No area'}</div><div className="muted">{times}</div></div></div>
      {mine && <div className="sd-lessons"><ShiftLessons data={lessons} startAt={shift.start_at} tz={tz} area={area?.name} /></div>}
      {shift.break_minutes > 0 && <div className="sheet-row"><ICoffee /><div>{shift.break_minutes} minute break</div></div>}
      {shift.notes && <div className="sheet-row"><IInbox /><div>{shift.notes}</div></div>}

      {mine && pending && (
        <div className="sd-pending">
          <div>{pending.kind === 'swap' ? 'Swap requested' : 'Shift offered'}, {STATUS[pending.status] || pending.status}</div>
          <button className="sm" onClick={cancel}>Cancel</button>
        </div>
      )}
      {canChange && !pending && (
        <div className="cant-wrap" ref={menuRef}>
          {menu && (
            <div className="cant-menu" role="menu">
              <button role="menuitem" onClick={() => { setMenu(false); setModal('swap'); }}>Swap shift</button>
              <button role="menuitem" onClick={() => { setMenu(false); setModal('offer'); }}>Offer shift</button>
            </div>
          )}
          <button className="cant-btn" aria-expanded={menu} onClick={() => setMenu((m) => !m)}>Can&apos;t work</button>
        </div>
      )}

      {modal === 'offer' && <OfferModal shift={shift} onClose={() => setModal(null)} onDone={() => { setModal(null); load(); }} />}
      {modal === 'swap' && <SwapModal shift={shift} onClose={() => setModal(null)} onDone={() => { setModal(null); load(); }} />}
    </div>
  );
}

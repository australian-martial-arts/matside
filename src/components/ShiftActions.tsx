'use client';
// Offer and Swap modals for a staff member's own shift
import { useEffect, useState } from 'react';
import { Field, Modal } from '@/components/ui';
import { useApp } from '@/lib/app';
import { supabase, errMsg } from '@/lib/supabase';
import { fmtDay, fmtTime, localDate } from '@/lib/time';
import type { Shift } from '@/lib/types';

export function shiftWhen(s: Shift | undefined, tz: string) {
  return s ? `${fmtDay(localDate(s.start_at, tz), 'EEE d MMM')}, ${fmtTime(s.start_at, tz)} – ${s.until_required ? 'until required' : fmtTime(s.end_at, tz)}` : 'A shift';
}

export function OfferModal({ shift, onClose, onDone }: { shift: Shift; onClose: () => void; onDone: () => void }) {
  const app = useApp();
  const tz = app.business!.timezone;
  const [to, setTo] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const colleagues = app.members.filter((m) => m.id !== app.me?.id && m.status === 'active' && m.role !== 'advisor');
  const send = async () => {
    setBusy(true);
    const { error } = await supabase.rpc('rs_giveaway_shift', { p_shift: shift.id, p_to: to || null, p_note: note });
    setBusy(false);
    if (error) { app.toast(errMsg(error), 'error'); return; }
    app.toast(to ? 'Asked your colleague' : 'Shift offered to the team');
    onDone();
  };
  return (
    <Modal title="Offer shift" onClose={onClose} footer={<><button onClick={onClose}>Cancel</button><button className="primary" disabled={busy} onClick={send}>Offer shift</button></>}>
      <p>{shiftWhen(shift, tz)}</p>
      <Field label="Offer it to">
        <select value={to} onChange={(e) => setTo(e.target.value)}>
          <option value="">Anyone who can work it</option>
          {colleagues.map((m) => <option key={m.id} value={m.id}>{m.display_name}</option>)}
        </select>
      </Field>
      <Field label="Note (optional)"><input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
    </Modal>
  );
}

export function SwapModal({ shift, onClose, onDone }: { shift: Shift; onClose: () => void; onDone: () => void }) {
  const app = useApp();
  const biz = app.business!;
  const [theirs, setTheirs] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [others, setOthers] = useState<Shift[]>([]);
  useEffect(() => {
    supabase.from('rs_shifts').select('*').eq('business_id', biz.id).not('published_at', 'is', null).not('member_id', 'is', null)
      .neq('member_id', app.me?.id || '').gt('start_at', new Date().toISOString())
      .lt('start_at', new Date(Date.now() + 35 * 864e5).toISOString()).order('start_at').limit(200)
      .then(({ data }) => setOthers((data || []) as Shift[]));
  }, [biz.id, app.me?.id]);
  const name = (id: string | null) => app.members.find((m) => m.id === id)?.display_name || 'A colleague';
  const send = async () => {
    setBusy(true);
    const { error } = await supabase.rpc('rs_swap_shift', { p_mine: shift.id, p_theirs: theirs, p_note: note });
    setBusy(false);
    if (error) { app.toast(errMsg(error), 'error'); return; }
    app.toast('Swap request sent');
    onDone();
  };
  return (
    <Modal title="Swap shift" onClose={onClose} footer={<><button onClick={onClose}>Cancel</button><button className="primary" disabled={busy || !theirs} onClick={send}>Send</button></>}>
      <p>Your shift: {shiftWhen(shift, biz.timezone)}</p>
      <Field label="Swap for">
        <select value={theirs} onChange={(e) => setTheirs(e.target.value)}>
          <option value="">Choose a colleague&apos;s shift…</option>
          {others.map((s) => <option key={s.id} value={s.id}>{name(s.member_id)}: {shiftWhen(s, biz.timezone)}</option>)}
        </select>
      </Field>
      <Field label="Note (optional)"><input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
    </Modal>
  );
}

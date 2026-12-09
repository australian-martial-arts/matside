'use client';
// Lets a staff member add their shifts to Apple, Google or Outlook calendar through a private feed link
import { useEffect, useState } from 'react';
import { ICalendar, IClose, ICopy, IRefresh } from '@/components/Icons';
import { useApp } from '@/lib/app';
import { supabase, supabaseUrl, errMsg } from '@/lib/supabase';

export function CalendarSheet({ onClose }: { onClose: () => void }) {
  const app = useApp();
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const get = async (reset = false) => {
    setBusy(true);
    const { data, error } = await supabase.rpc('rs_my_calendar_token', { p_business: app.business!.id, p_reset: reset });
    setBusy(false);
    if (error) { app.toast(errMsg(error), 'error'); return; }
    setToken(data as string);
    if (reset) app.toast('New link made. The old one has stopped working.');
  };
  useEffect(() => { get(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const https = token ? `${supabaseUrl}/functions/v1/rs-calendar?t=${token}` : '';
  const webcal = https.replace(/^https:/, 'webcal:');
  const google = `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcal)}`;
  const copy = async () => { try { await navigator.clipboard.writeText(https); app.toast('Link copied'); } catch { app.toast('Could not copy the link', 'error'); } };

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label="Add shifts to your calendar" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <button className="icon-btn" aria-label="Close" onClick={onClose}><IClose /></button>
          <h2>Add to calendar</h2><span style={{ width: 38 }} />
        </div>
        <div className="sheet-body">
          <p className="muted" style={{ marginTop: 0 }}>Your published shifts show in your calendar and update by themselves when the roster changes.</p>
          <a className={`btn cal-opt ${token ? '' : 'disabled'}`} href={webcal || undefined}><ICalendar />Apple or Outlook calendar</a>
          <a className={`btn cal-opt ${token ? '' : 'disabled'}`} href={token ? google : undefined} target="_blank" rel="noreferrer"><ICalendar />Google Calendar</a>
          <button className="cal-opt" disabled={!token} onClick={copy}><ICopy />Copy link</button>
          <p className="muted small">Anyone with this link can see your shifts. If you shared it by mistake, make a new one.</p>
          <button className="ghost cal-opt" disabled={busy || !token} onClick={() => get(true)}><IRefresh />Make a new link</button>
        </div>
      </div>
    </div>
  );
}

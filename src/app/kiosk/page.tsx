'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase, errMsg } from '@/lib/supabase';
import { fmtTime } from '@/lib/time';

const LS = 'matside-kiosk-token';
type Info = { device: string; location: string; business: string; timezone: string; take_photos: boolean };
type Who = { name: string; state: 'out' | 'in' | 'break'; since: string | null; next_start: string | null; next_end: string | null; next_until_required: boolean | null };

export default function KioskPage() {
  const [token, setToken] = useState<string | null>(null);
  const [info, setInfo] = useState<Info | null>(null);
  const [err, setErr] = useState('');
  const [pin, setPin] = useState('');
  const [who, setWho] = useState<Who | null>(null);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'bad'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(new Date());
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const resetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const url = new URL(window.location.href);
    const t = url.searchParams.get('t');
    if (t) {
      localStorage.setItem(LS, t);
      url.searchParams.delete('t');
      window.history.replaceState(null, '', url.toString());
    }
    setToken(t || localStorage.getItem(LS));
    const c = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(c);
  }, []);

  useEffect(() => {
    if (!token) return;
    supabase.rpc('rs_kiosk_info', { p_token: token }).then(({ data, error }) => {
      if (error) setErr(errMsg(error)); else setInfo(data as Info);
    });
  }, [token]);

  // Camera for clock-in photos
  useEffect(() => {
    if (!info?.take_photos || !navigator.mediaDevices?.getUserMedia) return;
    navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: 320, height: 240 } })
      .then((s) => { stream.current = s; if (video.current) video.current.srcObject = s; })
      .catch(() => { /* photos are optional */ });
    return () => stream.current?.getTracks().forEach((t) => t.stop());
  }, [info?.take_photos]);

  const snap = (): string | null => {
    const v = video.current;
    if (!v || !v.videoWidth) return null;
    const c = document.createElement('canvas');
    c.width = 240; c.height = Math.round(240 * v.videoHeight / v.videoWidth);
    c.getContext('2d')!.drawImage(v, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.6);
  };

  const reset = useCallback((delay = 0) => {
    if (resetTimer.current) clearTimeout(resetTimer.current);
    resetTimer.current = setTimeout(() => { setPin(''); setWho(null); setMsg(null); }, delay);
  }, []);

  const identify = async (p: string) => {
    setBusy(true); setMsg(null);
    const { data, error } = await supabase.rpc('rs_kiosk_identify', { p_token: token, p_pin: p });
    setBusy(false);
    const d = data as (Who & { error?: string }) | null;
    if (error || d?.error) { setMsg({ kind: 'bad', text: d?.error || errMsg(error) }); setPin(''); reset(3000); return; }
    setWho(d); reset(20000);
  };

  const press = (k: string) => {
    if (busy || who) return;
    if (k === 'clear') return setPin('');
    if (k === 'back') return setPin(pin.slice(0, -1));
    const p = (pin + k).slice(0, 6);
    setPin(p);
  };

  const punch = async (action: 'in' | 'out' | 'break_start' | 'break_end') => {
    setBusy(true);
    const photo = info?.take_photos && (action === 'in' || action === 'out') ? snap() : null;
    const { data, error } = await supabase.rpc('rs_kiosk_punch', { p_token: token, p_pin: pin, p_action: action, p_photo: photo });
    setBusy(false);
    const d = data as { error?: string; name?: string } | null;
    if (error || d?.error) { setMsg({ kind: 'bad', text: d?.error || errMsg(error) }); reset(4000); return; }
    const words = { in: 'clocked in', out: 'clocked out', break_start: 'on a break', break_end: 'back from your break' }[action];
    setWho(null);
    setMsg({ kind: 'ok', text: `Thanks ${who?.name.split(' ')[0]}, you're ${words}.` });
    reset(3500);
  };

  if (!token) return (
    <div className="auth"><div className="card stack" style={{ maxWidth: 440 }}>
      <h2>Kiosk not set up</h2>
      <p className="muted">A manager can create a kiosk link in Settings, under Kiosks, and open it on this tablet.</p>
    </div></div>
  );
  if (err) return <div className="auth"><div className="card"><h2>Kiosk unavailable</h2><p>{err}</p></div></div>;
  if (!info) return <div className="auth"><div className="muted">Starting kiosk…</div></div>;

  const tz = info.timezone;
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'clear', '0', 'back'];
  return (
    <div style={{ minHeight: '100vh', background: 'var(--bg)', color: '#fff', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 20, gap: 18 }}>
      <div style={{ textAlign: 'center' }}>
        <div style={{ color: '#9ca3af' }}>{info.business} · {info.location}</div>
        <div style={{ fontSize: 56, fontWeight: 700, fontVariantNumeric: 'tabular-nums', letterSpacing: '-.02em' }}>{fmtTime(now.toISOString(), tz)}</div>
      </div>
      <video ref={video} autoPlay playsInline muted style={{ width: 120, height: 90, borderRadius: 8, objectFit: 'cover', display: info.take_photos ? 'block' : 'none', background: '#000' }} />
      <div style={{ background: 'var(--panel)', color: 'var(--ink)', borderRadius: 20, border: '1px solid var(--line)', padding: 22, width: '100%', maxWidth: 380, minHeight: 420 }}>
        {msg && <div className={`alert ${msg.kind}`} style={{ marginBottom: 12, fontSize: 16 }}>{msg.text}</div>}
        {who ? (
          <div className="stack" style={{ textAlign: 'center' }}>
            <h2 style={{ fontSize: 22, margin: 0 }}>Hi {who.name}</h2>
            <div className="muted">
              {who.state === 'out' ? (who.next_start ? `Next shift ${fmtTime(who.next_start, tz)} – ${who.next_until_required ? 'until required' : fmtTime(who.next_end!, tz)}` : 'No shift rostered right now')
                : who.state === 'break' ? 'You are on a break' : `Clocked in since ${fmtTime(who.since!, tz)}`}
            </div>
            {who.state === 'out' && <button className="primary big" disabled={busy} onClick={() => punch('in')}>Clock in</button>}
            {who.state === 'in' && <>
              <button className="big" disabled={busy} onClick={() => punch('break_start')}>Start break</button>
              <button className="primary big" disabled={busy} onClick={() => punch('out')}>Clock out</button>
            </>}
            {who.state === 'break' && <button className="primary big" disabled={busy} onClick={() => punch('break_end')}>End break</button>}
            <button className="ghost" onClick={() => reset()}>Not you? Cancel</button>
          </div>
        ) : (
          <>
            <div style={{ textAlign: 'center', marginBottom: 12 }}>
              <div className="muted">Enter your PIN</div>
              <div style={{ fontSize: 34, letterSpacing: 12, height: 46 }}>{pin.replace(/./g, '•') || ' '}</div>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
              {keys.map((k) => (
                <button key={k} className="big" onClick={() => press(k)} style={{ fontSize: k.length > 1 ? 14 : 24, minHeight: 60 }}>
                  {k === 'clear' ? 'Clear' : k === 'back' ? 'Delete' : k}
                </button>
              ))}
            </div>
            <button className="primary big" style={{ width: '100%', marginTop: 12 }} disabled={pin.length < 4 || busy} onClick={() => identify(pin)}>{busy ? 'Checking…' : 'Continue'}</button>
          </>
        )}
      </div>
      <div style={{ color: '#6b7280', fontSize: 12 }}>{info.device}{info.take_photos ? ' · A photo is taken when you clock in or out' : ''}</div>
    </div>
  );
}

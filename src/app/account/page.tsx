'use client';
import { useState } from 'react';
import Link from 'next/link';
import { Shell } from '@/components/Shell';
import { Field } from '@/components/ui';
import { MemberQuals } from '@/components/Quals';
import { InstallCard, PushSettings } from '@/components/Pwa';
import { FestiveToggles } from '@/components/Festive';
import { useEffect } from 'react';
import { useApp } from '@/lib/app';
import { supabase, errMsg } from '@/lib/supabase';

export default function Account() {
  return <Shell><AccountInner /></Shell>;
}

function AccountInner() {
  const app = useApp();
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const priv = app.me ? app.privates[app.me.id] : undefined;
  const [phone, setPhone] = useState(priv?.phone || '');
  const [ename, setEname] = useState(priv?.emergency_name || '');
  const [ephone, setEphone] = useState(priv?.emergency_phone || '');

  const savePw = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true);
    const { error } = await supabase.auth.updateUser({ password: pw });
    setBusy(false);
    if (error) app.toast(errMsg(error), 'error'); else { setPw(''); app.toast('Password saved'); }
  };
  const [pin, setPin] = useState('');
  const [cal, setCal] = useState<string | null>(null);
  const KINDS: [string, string][] = [['roster', 'Roster published or changed'], ['offer', 'Shift offers and swap requests'], ['leave', 'Leave decisions'], ['late', 'Late clock-in reminders'], ['request', 'Requests to approve (managers)'], ['post', 'Announcements to read'], ['qual', 'Qualification expiry'], ['summary', 'End-of-day summary (owners)']];
  const [prefs, setPrefs] = useState<{ email_on: boolean; sms_on: boolean; email_kinds: string[]; sms_kinds: string[] } | null>(null);
  useEffect(() => {
    if (!app.me) return;
    supabase.from('rs_notify_prefs').select('*').eq('member_id', app.me.id).maybeSingle().then(({ data }) =>
      setPrefs(data || { email_on: true, sms_on: true, email_kinds: KINDS.map((k) => k[0]), sms_kinds: ['roster', 'offer', 'late', 'leave'] }));
  }, [app.me]); // eslint-disable-line react-hooks/exhaustive-deps
  const savePrefs = async (next: NonNullable<typeof prefs>) => {
    setPrefs(next);
    if (!app.me) return;
    const { error } = await supabase.from('rs_notify_prefs').upsert({ member_id: app.me.id, business_id: app.me.business_id, ...next, updated_at: new Date().toISOString() });
    if (error) app.toast(errMsg(error), 'error');
  };
  const toggleKind = (field: 'email_kinds' | 'sms_kinds', k: string) => prefs && savePrefs({ ...prefs, [field]: prefs[field].includes(k) ? prefs[field].filter((x) => x !== k) : [...prefs[field], k] });
  const getCal = async (reset = false) => {
    const { data, error } = await supabase.rpc('rs_calendar_token', { p_business: app.business!.id, p_reset: reset });
    if (error) return app.toast(errMsg(error), 'error');
    setCal(`${process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://ptdrcxngaptcgswfbjhg.supabase.co'}/functions/v1/rs-ical?token=${data}`);
  };
  const savePin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!app.me) return;
    const { error } = await supabase.rpc('rs_set_pin', { p_member: app.me.id, p_pin: pin });
    if (error) app.toast(errMsg(error), 'error'); else { setPin(''); app.toast('Kiosk PIN saved'); }
  };
  const saveDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!app.me) return;
    const { error } = await supabase.from('rs_member_private')
      .update({ phone, emergency_name: ename, emergency_phone: ephone }).eq('member_id', app.me.id);
    if (error) app.toast(errMsg(error), 'error'); else { app.toast('Details saved'); app.reload(); }
  };

  return (
    <>
      <div className="page-head"><h1>Preferences</h1></div>
      <InstallCard />
      <div className="grid2" style={{ alignItems: 'start' }}>
        <form className="card stack" onSubmit={savePw}>
          <h2>Password</h2>
          <p className="muted">Signed in as {app.session?.user.email}. Set a password so you can sign in without an email link.</p>
          <Field label="New password"><input type="password" minLength={8} required autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
          <div><button className="primary" disabled={busy}>Save password</button></div>
        </form>
        {app.me && (
          <form className="card stack" onSubmit={savePin}>
            <h2>Kiosk PIN</h2>
            <p className="muted">Use this PIN to clock in on the shared tablet at work.</p>
            <Field label="New PIN (4 to 6 digits)"><input inputMode="numeric" pattern="[0-9]{4,6}" required value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))} /></Field>
            <div><button className="primary">Save PIN</button></div>
          </form>
        )}
        {app.me && (
          <form className="card stack" onSubmit={saveDetails}>
            <h2>My details</h2>
            <Field label="Mobile"><input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
            <Field label="Emergency contact name"><input value={ename} onChange={(e) => setEname(e.target.value)} /></Field>
            <Field label="Emergency contact phone"><input type="tel" value={ephone} onChange={(e) => setEphone(e.target.value)} /></Field>
            <div><button className="primary">Save details</button></div>
          </form>
        )}
      </div>
      {app.me && prefs && (
        <div className="card" style={{ marginTop: 12 }}>
          <h2>Notifications</h2>
          <PushSettings />
          <p className="muted" style={{ marginTop: 12 }}>You always see notifications in the app and as push notifications. Choose what also comes by email and text message.</p>
          <div className="row" style={{ gap: 18, marginBottom: 8 }}>
            <label className="check"><input type="checkbox" checked={prefs.email_on} onChange={(e) => savePrefs({ ...prefs, email_on: e.target.checked })} />Email{app.privates[app.me.id]?.email ? ` (${app.privates[app.me.id]?.email})` : ''}</label>
            <label className="check"><input type="checkbox" checked={prefs.sms_on} onChange={(e) => savePrefs({ ...prefs, sms_on: e.target.checked })} />Text message{app.privates[app.me.id]?.phone ? ` (${app.privates[app.me.id]?.phone})` : ' (add your mobile above)'}</label>
          </div>
          <table className="t">
            <thead><tr><th>Message</th><th style={{ textAlign: 'center' }}>Email</th><th style={{ textAlign: 'center' }}>Text</th></tr></thead>
            <tbody>{KINDS.map(([k, label]) => (
              <tr key={k}><td>{label}</td>
                <td style={{ textAlign: 'center' }}><input type="checkbox" disabled={!prefs.email_on} checked={prefs.email_kinds.includes(k)} onChange={() => toggleKind('email_kinds', k)} aria-label={`Email: ${label}`} /></td>
                <td style={{ textAlign: 'center' }}><input type="checkbox" disabled={!prefs.sms_on} checked={prefs.sms_kinds.includes(k)} onChange={() => toggleKind('sms_kinds', k)} aria-label={`Text: ${label}`} /></td></tr>
            ))}</tbody>
          </table>
        </div>
      )}
      {app.me && (
        <div className="card stack" style={{ marginTop: 12 }}>
          <h2 style={{ margin: 0 }}>Shifts in your calendar</h2>
          <p className="muted" style={{ margin: 0 }}>Subscribe to your published shifts in Google Calendar, Apple Calendar or Outlook. It updates automatically. Keep the link private.</p>
          {cal ? (
            <>
              <input readOnly value={cal} onFocus={(e) => e.target.select()} />
              <div className="row">
                <button onClick={() => { navigator.clipboard.writeText(cal); app.toast('Link copied'); }}>Copy link</button>
                <a className="btn" href={cal.replace(/^https:/, 'webcal:')}>Open in calendar app</a>
                <button className="ghost" onClick={() => { if (confirm('Make a new link? The old one stops working.')) getCal(true); }}>Reset link</button>
              </div>
            </>
          ) : <div><button onClick={() => getCal()}>Get my calendar link</button></div>}
        </div>
      )}
      <div className="card" style={{ marginTop: 12 }}><h2>Festive</h2><p className="muted">Decorate your Home tab.</p><FestiveToggles /></div>
      <div className="card" style={{ marginTop: 12 }}><h2>Appearance</h2><p className="muted" style={{ margin: 0 }}>Matside follows your phone&apos;s light or dark setting.</p></div>
      {app.me && <div className="card" style={{ marginTop: 12 }}><h2>My qualifications</h2><MemberQuals memberId={app.me.id} canVerify={false} /></div>}
      <p className="muted small" style={{ marginTop: 16 }}>
        Need another business? <Link href="/setup/">Set up a new business</Link>.
      </p>
    </>
  );
}

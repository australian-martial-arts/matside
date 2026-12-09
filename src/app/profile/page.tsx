'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Shell, initials } from '@/components/Shell';
import { IBack, ICheck, IMail, IPhone, ICake, IUser } from '@/components/Icons';
import { useApp } from '@/lib/app';
import { supabase, errMsg } from '@/lib/supabase';

export default function ProfilePage() { return <Shell><Profile /></Shell>; }

function Profile() {
  const app = useApp();
  const router = useRouter();
  const me = app.me;
  const priv = me ? app.privates[me.id] : undefined;
  const [name, setName] = useState(me?.display_name || '');
  const [phone, setPhone] = useState(priv?.phone || '');
  const [dob, setDob] = useState(priv?.dob || '');
  const [ename, setEname] = useState(priv?.emergency_name || '');
  const [ephone, setEphone] = useState(priv?.emergency_phone || '');
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!me) return;
    setName(me.display_name); setPhone(priv?.phone || ''); setDob(priv?.dob || ''); setEname(priv?.emergency_name || ''); setEphone(priv?.emergency_phone || '');
  }, [me, priv]);
  if (!me) return <div className="card">Your sign-in isn&apos;t linked to a staff profile in {app.business?.name}.</div>;

  const save = async () => {
    setBusy(true);
    const { error } = await supabase.rpc('rs_update_my_profile', { p_business: app.business!.id, p_name: name, p_phone: phone, p_dob: dob || null, p_emergency_name: ename, p_emergency_phone: ephone });
    if (!error && pin) {
      const r = await supabase.rpc('rs_set_pin', { p_member: me.id, p_pin: pin });
      if (r.error) { setBusy(false); return app.toast(errMsg(r.error), 'error'); }
    }
    setBusy(false);
    if (error) return app.toast(errMsg(error), 'error');
    app.toast('Profile saved'); setPin(''); await app.reload(); router.back();
  };

  return (
    <div className="profile">
      <div className="sub-head">
        <button className="icon-btn" aria-label="Back" onClick={() => router.back()}><IBack /></button>
        <h2>Edit profile</h2>
        <button className="icon-btn accent" aria-label="Save" disabled={busy} onClick={save}><ICheck /></button>
      </div>
      <div className="profile-hero">
        <span className="avatar xl">{initials(name || me.display_name)}</span>
        <h1>{name || me.display_name}</h1>
        {me.job_title && <div className="muted">{me.job_title}</div>}
      </div>
      <div className="form-group-title">General</div>
      <div className="group-card form-rows">
        <label className="form-row"><IUser /><input aria-label="Name" placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} /></label>
        <div className="form-row"><IMail /><span className="muted">{priv?.email || app.session?.user.email}</span></div>
        <label className="form-row"><IPhone /><input type="tel" aria-label="Mobile" placeholder="Mobile" value={phone} onChange={(e) => setPhone(e.target.value)} /></label>
        <label className="form-row"><ICake /><input type="date" aria-label="Date of birth" value={dob || ''} onChange={(e) => setDob(e.target.value)} />{!dob && <span className="muted small ph">Date of birth</span>}</label>
      </div>
      <div className="form-group-title">Kiosk PIN</div>
      <div className="group-card form-rows">
        <label className="form-row"><IPhone /><input inputMode="numeric" aria-label="New kiosk PIN" placeholder="New PIN, 4 to 6 digits" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))} /></label>
      </div>
      <div className="form-group-title">Emergency contact</div>
      <div className="group-card form-rows">
        <label className="form-row"><IUser /><input aria-label="Emergency contact name" placeholder="Emergency contact name" value={ename} onChange={(e) => setEname(e.target.value)} /></label>
        <label className="form-row"><IPhone /><input type="tel" aria-label="Emergency contact mobile" placeholder="Emergency contact mobile" value={ephone} onChange={(e) => setEphone(e.target.value)} /></label>
      </div>
      <button className="primary big" style={{ marginTop: 18, width: '100%' }} disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
    </div>
  );
}

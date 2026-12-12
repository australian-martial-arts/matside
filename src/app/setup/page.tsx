'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { supabase, errMsg } from '@/lib/supabase';
import { useApp } from '@/lib/app';
import { Field, Loading } from '@/components/ui';
import { TIMEZONES } from '@/lib/time';
import { IN_AMAOS } from '@/lib/amaos';

const STARTER: Record<string, { areas: [string, string][] }> = {
  martial: { areas: [['Front desk', '#64748b'], ['Little ones', '#f59e0b'], ['Juniors', '#2563eb'], ['Teens and adults', '#b4232a'], ['Private lessons', '#7c3aed']] },
  generic: { areas: [['Front of house', '#2563eb'], ['Back of house', '#16a34a'], ['Management', '#64748b']] },
  none: { areas: [] },
};

export default function Setup() {
  const app = useApp();
  const router = useRouter();
  const [name, setName] = useState('');
  const [you, setYou] = useState('');
  const [tz, setTz] = useState('Australia/Sydney');
  const [loc, setLoc] = useState('');
  const [starter, setStarter] = useState('martial');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (app.ready && !app.session) router.replace('/login/');
  }, [app.ready, app.session, router]);
  useEffect(() => {
    const n = app.session?.user.user_metadata?.display_name;
    if (n && !you) setYou(n);
  }, [app.session, you]);

  if (!app.ready || !app.session) return <Loading />;

  // Inside AMA OS nobody sets up a new business: this sign-in just isn't linked to a Matside staff profile yet
  if (IN_AMAOS && !app.businesses.length) return (
    <div className="auth">
      <div className="card stack" style={{ maxWidth: 460 }}>
        <div className="brand"><img src={`${process.env.NEXT_PUBLIC_BASE_PATH || ''}/icon-192.png`} alt="" />Matside</div>
        <h2 style={{ margin: 0 }}>Not linked to Matside yet</h2>
        <p className="muted" style={{ margin: 0 }}>
          Your AMA OS sign-in isn&apos;t linked to a Matside staff profile. Matside links it for you when your profile has the same
          email or mobile as AMA OS. Ask Mark or Tate to check your Matside profile, then reload.
        </p>
        <button className="primary big" onClick={() => app.reload()}>Reload</button>
      </div>
    </div>
  );

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr('');
    try {
      const { data: b, error } = await supabase.rpc('rs_create_business', { p_name: name, p_timezone: tz, p_display_name: you });
      if (error) throw error;
      if (loc.trim()) {
        const { data: l, error: le } = await supabase.from('rs_locations').insert({ business_id: b, name: loc.trim(), timezone: tz }).select().single();
        if (le) throw le;
        const areas = STARTER[starter].areas.map(([n, c], i) => ({ business_id: b, location_id: l.id, name: n, colour: c, sort_order: i }));
        if (areas.length) { const { error: ae } = await supabase.from('rs_areas').insert(areas); if (ae) throw ae; }
      }
      localStorage.setItem('matside-business', b as string);
      await app.reload();
      router.replace('/roster/');
    } catch (e2) { setErr(errMsg(e2)); } finally { setBusy(false); }
  };

  return (
    <div className="auth">
      <form className="card stack" onSubmit={create} style={{ maxWidth: 460 }}>
        <div className="brand"><img src={`${process.env.NEXT_PUBLIC_BASE_PATH || ''}/icon-192.png`} alt="" />Matside</div>
        {app.businesses.length === 0 && (
          <div className="alert info">
            If you were invited by your manager, you should see their business here. If not, ask them to check the
            email address on your profile ({app.session.user.email}), then reload.
          </div>
        )}
        <h2 style={{ margin: 0 }}>Set up your business</h2>
        <Field label="Business name"><input required value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Australian Martial Arts" /></Field>
        <Field label="Your name"><input required value={you} onChange={(e) => setYou(e.target.value)} /></Field>
        <Field label="Time zone">
          <select value={tz} onChange={(e) => setTz(e.target.value)}>{TIMEZONES.map((t) => <option key={t}>{t}</option>)}</select>
        </Field>
        <Field label="First location"><input value={loc} onChange={(e) => setLoc(e.target.value)} placeholder="e.g. Marrickville" /></Field>
        {loc.trim() && (
          <Field label="Starter areas">
            <select value={starter} onChange={(e) => setStarter(e.target.value)}>
              <option value="martial">Martial arts academy (front desk, class groups, privates)</option>
              <option value="generic">General (front of house, back of house)</option>
              <option value="none">None, I&apos;ll add my own</option>
            </select>
          </Field>
        )}
        {err && <div className="alert bad">{err}</div>}
        <button className="primary big" disabled={busy}>{busy ? 'Creating…' : 'Create business'}</button>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          {app.businesses.length > 0 ? <a href="#" onClick={(e) => { e.preventDefault(); router.push('/'); }}>Back to app</a> : <a href="#" onClick={(e) => { e.preventDefault(); app.reload(); }}>Reload</a>}
          <a href="#" onClick={async (e) => { e.preventDefault(); await supabase.auth.signOut(); router.replace('/login/'); }}>Sign out</a>
        </div>
      </form>
    </div>
  );
}

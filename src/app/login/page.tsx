'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { supabase, appUrl, errMsg } from '@/lib/supabase';
import { useApp } from '@/lib/app';
import { Field } from '@/components/ui';
import { IN_AMAOS } from '@/lib/amaos';

type Mode = 'signin' | 'link' | 'signup' | 'reset';

export default function Login() {
  const app = useApp();
  const router = useRouter();
  const [mode, setMode] = useState<Mode>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'bad'; text: string } | null>(null);

  useEffect(() => { if (app.ready && app.session) router.replace('/'); }, [app.ready, app.session, router]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setMsg(null);
    try {
      if (mode === 'signin') {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
      } else if (mode === 'link') {
        const { error } = await supabase.auth.signInWithOtp({ email, options: { emailRedirectTo: appUrl('/') } });
        if (error) throw error;
        setMsg({ kind: 'ok', text: 'Check your email for a sign-in link.' });
      } else if (mode === 'signup') {
        const { data, error } = await supabase.auth.signUp({ email, password, options: { emailRedirectTo: appUrl('/setup/') } });
        if (error) throw error;
        if (!data.session) setMsg({ kind: 'ok', text: 'Check your email to confirm your account, then sign in.' });
      } else {
        const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: appUrl('/account/') });
        if (error) throw error;
        setMsg({ kind: 'ok', text: 'If that email has an account, a reset link is on its way.' });
      }
    } catch (err) {
      setMsg({ kind: 'bad', text: errMsg(err) });
    } finally { setBusy(false); }
  };

  // Inside AMA OS there is no separate Matside sign-in: the AMA OS sign-in is used
  if (IN_AMAOS) return (
    <div className="auth">
      <div className="card stack">
        <div className="brand"><img src={`${process.env.NEXT_PUBLIC_BASE_PATH || ''}/icon-192.png`} alt="" />Matside</div>
        <h2 style={{ margin: 0 }}>Sign in to AMA OS</h2>
        <p className="muted" style={{ margin: 0 }}>Matside in AMA OS uses your AMA OS sign-in. Sign in to AMA OS, then open Matside from the menu.</p>
        <a className="btn primary big" href="/" target="_top" style={{ textAlign: 'center' }}>Open AMA OS</a>
      </div>
    </div>
  );

  const titles: Record<Mode, string> = { signin: 'Sign in', link: 'Email me a sign-in link', signup: 'Create an account', reset: 'Reset your password' };

  return (
    <div className="auth">
      <form className="card stack" onSubmit={submit}>
        <div className="brand"><img src={`${process.env.NEXT_PUBLIC_BASE_PATH || ''}/icon-192.png`} alt="" />Matside</div>
        <h2 style={{ margin: 0 }}>{titles[mode]}</h2>
        <Field label="Email"><input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        {(mode === 'signin' || mode === 'signup') && (
          <Field label="Password" hint={mode === 'signup' ? 'At least 8 characters' : undefined}>
            <input type="password" required minLength={mode === 'signup' ? 8 : undefined}
              autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
        )}
        {msg && <div className={`alert ${msg.kind}`}>{msg.text}</div>}
        <button className="primary big" disabled={busy}>{busy ? 'Please wait…' : titles[mode]}</button>
        <div className="row small" style={{ justifyContent: 'space-between' }}>
          {mode !== 'signin' && <a href="#" onClick={(e) => { e.preventDefault(); setMode('signin'); setMsg(null); }}>Sign in with password</a>}
          {mode !== 'link' && <a href="#" onClick={(e) => { e.preventDefault(); setMode('link'); setMsg(null); }}>Email me a link</a>}
          {mode !== 'reset' && mode === 'signin' && <a href="#" onClick={(e) => { e.preventDefault(); setMode('reset'); setMsg(null); }}>Forgot password</a>}
        </div>
        {mode !== 'signup' && (
          <p className="muted small" style={{ margin: 0 }}>
            Setting up a new business? <a href="#" onClick={(e) => { e.preventDefault(); setMode('signup'); setMsg(null); }}>Create an account</a>.
            Staff: use the invite link from your email.
          </p>
        )}
      </form>
    </div>
  );
}

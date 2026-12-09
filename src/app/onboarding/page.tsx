'use client';
import Link from 'next/link';
import { Shell } from '@/components/Shell';
import { useOnboarding } from '@/components/Onboarding';
import { useApp } from '@/lib/app';
import { Loading } from '@/components/ui';

export default function OnboardingPage() {
  return <Shell><Onboarding /></Shell>;
}

function Onboarding() {
  const app = useApp();
  const steps = useOnboarding();
  if (!app.me) return <div className="card">Onboarding is for staff profiles.</div>;
  if (!steps) return <Loading />;
  const required = steps.filter((s) => !s.optional);
  const done = required.filter((s) => s.done).length;
  return (
    <>
      <div className="page-head"><h1>Getting started at {app.business!.name}</h1></div>
      <div className="card" style={{ maxWidth: 640 }}>
        <p>{done === required.length ? 'You’re all set. Thanks!' : `${done} of ${required.length} done. These help your manager roster you and keep everyone safe.`}</p>
        <div className="list">
          {steps.map((s) => (
            <Link key={s.key} href={s.href} className="item" style={{ textDecoration: 'none' }}>
              <span className={`badge ${s.done ? 'ok' : s.optional ? '' : 'warn'}`} style={{ width: 70, textAlign: 'center' }}>{s.done ? 'Done' : s.optional ? 'Optional' : 'To do'}</span>
              <span className="grow" style={{ color: s.done ? 'var(--ink-3)' : undefined }}>{s.label}</span>
              {!s.done && <span className="muted small">Open</span>}
            </Link>
          ))}
        </div>
      </div>
    </>
  );
}

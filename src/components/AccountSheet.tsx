'use client';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { useApp } from '@/lib/app';
import { supabase } from '@/lib/supabase';
import { IN_AMAOS } from '@/lib/amaos';
import { initials } from './Shell';
import { applyUpdate, useUpdateAvailable } from './Pwa';
import { IClose, IGift, ILogout, ISliders, IShield, IChevron } from './Icons';

/** The account menu that slides up when you tap your initials. */
export function AccountSheet({ onClose }: { onClose: () => void }) {
  const app = useApp();
  const router = useRouter();
  const update = useUpdateAvailable();
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  const name = app.me?.display_name || app.session?.user.email || '';
  const go = (href: string) => { onClose(); router.push(href); };
  const signOut = async () => { await supabase.auth.signOut(); router.replace('/login/'); };

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet full" role="dialog" aria-modal="true" aria-label="Account" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <button className="icon-btn" aria-label="Close" onClick={onClose}><IClose /></button>
          <h2>Account</h2>
          <span style={{ width: 38 }} />
        </div>
        <div className="sheet-body">
          {update && (
            <div className="group-card row" style={{ padding: '12px 16px' }}>
              <div className="grow"><strong>Matside update available</strong><div className="small muted">Get the latest improvements</div></div>
              <button className="link-btn" onClick={applyUpdate}>Update</button>
            </div>
          )}
          <div className="group-card">
            <button className="menu-row" onClick={() => go('/profile/')}><span className="avatar sm">{initials(name)}</span><span className="grow">Profile</span><IChevron className="chev" /></button>
          </div>
          <div className="group-card">
            {app.businesses.map((b) => (
              <button key={b.id} className="menu-row" onClick={() => { if (b.id !== app.business?.id) app.setBusinessId(b.id); onClose(); }}>
                <span className="biz-dot">{initials(b.name)}</span><span className="grow" style={{ fontWeight: 650 }}>{b.name}</span>
                {b.id === app.business?.id && app.businesses.length > 1 && <span className="small muted">Current</span>}
              </button>
            ))}
            {app.isAdmin && <button className="menu-row" onClick={() => go('/people/?invite=1')}><IGift /><span className="grow">Invite staff</span></button>}
          </div>
          <div className="plain-rows">
            <button className="menu-row" onClick={() => go('/account/')}><ISliders /><span className="grow">Preferences</span></button>
            {app.isSuper && <button className="menu-row" onClick={() => go('/platform/')}><IShield /><span className="grow">Super admin</span></button>}
            {!IN_AMAOS && <button className="menu-row" onClick={signOut}><ILogout /><span className="grow">Log out</span></button>}
          </div>
          <p className="small muted" style={{ textAlign: 'center', marginTop: 24 }}>Matside build {(process.env.NEXT_PUBLIC_BUILD_ID || 'dev').slice(-6)}</p>
        </div>
      </div>
    </div>
  );
}

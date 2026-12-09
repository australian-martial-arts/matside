'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { useApp } from '@/lib/app';
import { supabase } from '@/lib/supabase';
import { ROLE_LABEL } from '@/lib/types';
import { Loading } from './ui';

type NavItem = { href: string; label: string; short: string; show: boolean; group: 'manage' | 'me'; mobile?: number };

/** Wraps every signed-in page: auth guard, business switcher and navigation. */
export function Shell({ children, need }: { children: ReactNode; need?: 'manager' | 'admin' | 'office' }) {
  const app = useApp();
  const router = useRouter();
  const path = usePathname();
  const [unread, setUnread] = useState(0);

  useEffect(() => {
    if (!app.ready) return;
    if (!app.session) router.replace('/login/');
    else if (!app.businesses.length) router.replace('/setup/');
  }, [app.ready, app.session, app.businesses.length, router]);

  useEffect(() => {
    if (!app.me) return;
    supabase.from('rs_notifications').select('id', { count: 'exact', head: true })
      .eq('member_id', app.me.id).is('read_at', null)
      .then(({ count }) => setUnread(count || 0));
  }, [app.me, path]);

  if (!app.ready || !app.session || !app.business) return <Loading />;

  const office = app.isManager || app.role === 'advisor';
  const allowed = need === 'admin' ? app.isAdmin : need === 'manager' ? app.isManager : need === 'office' ? office : true;

  const staffish = !!app.me && app.role !== 'advisor';
  const all: NavItem[] = [
    { href: '/today/', label: 'Today', short: 'Today', show: app.isManager, group: 'manage', mobile: 1 },
    { href: '/roster/', label: 'Roster', short: 'Roster', show: office, group: 'manage', mobile: 2 },
    { href: '/timesheets/', label: 'Timesheets', short: 'Hours', show: office, group: 'manage' },
    { href: '/requests/', label: 'Requests', short: 'Requests', show: app.isManager, group: 'manage', mobile: 3 },
    { href: '/reports/', label: 'Reports', short: 'Reports', show: office, group: 'manage' },
    { href: '/forecast/', label: 'Forecast', short: 'Forecast', show: app.isManager, group: 'manage' },
    { href: '/people/', label: 'People', short: 'People', show: app.isManager || app.role === 'advisor', group: 'manage' },
    { href: '/qualifications/', label: 'Qualifications', short: 'Quals', show: app.isManager, group: 'manage' },
    { href: '/pay-rules/', label: 'Pay rules', short: 'Pay', show: app.isAdmin, group: 'manage' },
    { href: '/settings/', label: 'Settings', short: 'Settings', show: app.isAdmin || app.role === 'location_manager', group: 'manage' },
    { href: '/me/', label: 'Home', short: 'Me', show: staffish, group: 'me', mobile: 5 },
    { href: '/shifts/', label: 'Shifts and swaps', short: 'Shifts', show: staffish, group: 'me', mobile: app.isManager ? undefined : 6 },
    { href: '/leave/', label: 'Leave and availability', short: 'Leave', show: staffish, group: 'me', mobile: app.isManager ? undefined : 7 },
    { href: '/feed/', label: 'Newsfeed', short: 'Feed', show: true, group: 'me', mobile: 4 },
    { href: '/messages/', label: 'Messages', short: 'Chat', show: !!app.me, group: 'me', mobile: app.isManager ? undefined : 8 },
    { href: '/tasks/', label: 'Tasks', short: 'Tasks', show: true, group: 'me' },
    { href: '/documents/', label: 'Documents', short: 'Docs', show: true, group: 'me' },
  ];
  const nav = all.filter((n) => n.show);

  const active = (href: string) => path === href || path === href.slice(0, -1);
  const signOut = async () => { await supabase.auth.signOut(); router.replace('/login/'); };

  const bizPicker = app.businesses.length > 1 && (
    <select value={app.business.id} onChange={(e) => app.setBusinessId(e.target.value)} aria-label="Business">
      {app.businesses.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
    </select>
  );

  return (
    <div className="shell">
      <aside className="side">
        <div className="brand"><span className="brand-mark" />Matside</div>
        <div className="biz" style={{ padding: '0 4px 10px' }}>
          {bizPicker || <div style={{ color: '#fff', fontWeight: 600, padding: '0 4px' }}>{app.business.name}</div>}
        </div>
        {(['manage', 'me'] as const).map((g) => {
          const items = nav.filter((n) => n.group === g);
          if (!items.length) return null;
          return (
            <div key={g} style={{ display: 'flex', flexDirection: 'column', gap: 2, marginBottom: 10 }}>
              {nav.some((n) => n.group === 'manage') && <div style={{ fontSize: 11, color: '#6b7280', padding: '6px 10px 2px', fontWeight: 600 }}>{g === 'manage' ? 'Manage' : 'My work'}</div>}
              {items.map((n) => (
                <Link key={n.href} href={n.href} className={`nav ${active(n.href) ? 'active' : ''}`}>
                  <span>{n.label}</span>
                  {n.href === '/me/' && unread > 0 && <span className="badge accent">{unread}</span>}
                </Link>
              ))}
            </div>
          );
        })}
        <div className="foot">
          <div>{app.me?.display_name || app.session.user.email}</div>
          <div>{app.role ? ROLE_LABEL[app.role] : ''}</div>
          <Link href="/account/" style={{ color: '#c4c7cf' }}>Account</Link>
          <button className="sm" onClick={signOut}>Sign out</button>
        </div>
      </aside>
      <main className="main">
        <div className="topbar">
          <div className="brand" style={{ color: 'var(--ink)', padding: 0 }}><span className="brand-mark" />{app.business.name}</div>
          <div className="row">
            {bizPicker}
            <Link href="/account/" className="btn sm">Account</Link>
          </div>
        </div>
        {allowed ? children : <div className="card">You don&apos;t have access to this page.</div>}
      </main>
      <nav className="bottom-nav">
        {nav.filter((n) => n.mobile).sort((a, b) => a.mobile! - b.mobile!).slice(0, 5).map((n) => (
          <Link key={n.href} href={n.href} className={active(n.href) ? 'active' : ''}>
            {n.short}{n.href === '/me/' && unread > 0 ? ` (${unread})` : ''}
          </Link>
        ))}
      </nav>
    </div>
  );
}

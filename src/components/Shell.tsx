'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState, type ComponentType, type ReactNode, type SVGProps } from 'react';
import { useApp } from '@/lib/app';
import { supabase, basePath } from '@/lib/supabase';
import { IN_AMAOS, tellAmaOs } from '@/lib/amaos';
import { ROLE_LABEL } from '@/lib/types';
import { Loading } from './ui';
import { PushGate, UpdateBar } from './Pwa';
import { AccountSheet } from './AccountSheet';
import { PlacePicker } from './PlacePicker';
import {
  IBadge, ICalendar, IChart, IChat, IClock, IDoc, IDollar, IHome, IInbox, IMegaphone, IPeople, IPlane, IRoster,
  ISettings, IStar, ISwap, ITeam, IToday, IShield, IChevronDown,
} from './Icons';

type Icon = ComponentType<SVGProps<SVGSVGElement>>;
type NavItem = { href: string; label: string; icon: Icon; show: boolean; group: 'manage' | 'me'; count?: number };

export const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase()).join('') || '?';

/** Wraps every signed-in page: auth guard, business switcher and navigation. */
export function Shell({ children, need }: { children: ReactNode; need?: 'manager' | 'admin' | 'office' | 'super' }) {
  const app = useApp();
  const router = useRouter();
  const path = usePathname();
  const [unread, setUnread] = useState(0);
  const [pending, setPending] = useState(0);
  const [sheet, setSheet] = useState(false);
  const [places, setPlaces] = useState(false);

  useEffect(() => {
    if (!app.ready) return;
    if (!app.session) router.replace('/login/');
    else if (!app.businesses.length) router.replace('/setup/');
  }, [app.ready, app.session, app.businesses.length, router]);

  useEffect(() => { tellAmaOs(path); }, [path]);

  useEffect(() => {
    if (!app.me) return;
    supabase.from('rs_notifications').select('id', { count: 'exact', head: true })
      .eq('member_id', app.me.id).is('read_at', null)
      .then(({ count }) => setUnread(count || 0));
  }, [app.me, path]);
  useEffect(() => {
    if (!app.me) return;
    const ch = supabase.channel(`rs-notif-${app.me.id}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'rs_notifications', filter: `member_id=eq.${app.me.id}` }, (p) => {
        setUnread((n) => n + 1);
        const r = p.new as { title?: string };
        if (r.title && document.visibilityState === 'visible') app.toast(r.title);
      }).subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [app.me]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!app.isManager || !app.business) return;
    Promise.all([
      supabase.from('rs_leave_requests').select('id', { count: 'exact', head: true }).eq('business_id', app.business.id).eq('status', 'pending'),
      supabase.from('rs_shift_requests').select('id', { count: 'exact', head: true }).eq('business_id', app.business.id).eq('status', 'awaiting_manager'),
    ]).then(([a, b]) => setPending((a.count || 0) + (b.count || 0)));
  }, [app.isManager, app.business, path]);

  if (!app.ready || !app.session || !app.business) return <Loading />;

  const office = app.isManager || app.role === 'advisor';
  const allowed = need === 'super' ? app.isSuper : need === 'admin' ? app.isAdmin : need === 'manager' ? app.isManager : need === 'office' ? office : true;
  const staffish = !!app.me && app.role !== 'advisor';

  const all: NavItem[] = [
    { href: '/today/', label: 'Today', icon: IToday, show: app.isManager, group: 'manage' },
    { href: '/roster/', label: 'Roster', icon: IRoster, show: office, group: 'manage' },
    { href: '/timesheets/', label: 'Timesheets', icon: IClock, show: office, group: 'manage' },
    { href: '/requests/', label: 'Requests', icon: IInbox, show: app.isManager, group: 'manage', count: pending },
    { href: '/reports/', label: 'Reports', icon: IChart, show: office, group: 'manage' },
    { href: '/people/', label: 'People', icon: IPeople, show: app.isManager || app.role === 'advisor', group: 'manage' },
    { href: '/qualifications/', label: 'Qualifications', icon: IBadge, show: app.isManager, group: 'manage' },
    { href: '/pay-rules/', label: 'Pay rules', icon: IDollar, show: app.isAdmin, group: 'manage' },
    { href: '/settings/', label: 'Settings', icon: ISettings, show: app.isAdmin || app.role === 'location_manager', group: 'manage' },
    { href: '/me/', label: 'Home', icon: IHome, show: staffish, group: 'me', count: unread },
    { href: '/schedule/', label: 'Schedule', icon: ICalendar, show: true, group: 'me' },
    { href: '/shifts/', label: 'Shifts and swaps', icon: ISwap, show: staffish, group: 'me' },
    { href: '/my-timesheets/', label: 'My timesheets', icon: IClock, show: staffish, group: 'me' },
    { href: '/leave/', label: 'Leave and availability', icon: IPlane, show: staffish, group: 'me' },
    { href: '/team/', label: 'Team', icon: ITeam, show: true, group: 'me' },
    { href: '/feed/', label: 'Newsfeed', icon: IMegaphone, show: true, group: 'me' },
    { href: '/messages/', label: 'Messages', icon: IChat, show: !!app.me, group: 'me' },
    { href: '/tasks/', label: 'Tasks', icon: IStar, show: true, group: 'me' },
    { href: '/documents/', label: 'Documents', icon: IDoc, show: true, group: 'me' },
    { href: '/platform/', label: 'Super admin', icon: IShield, show: app.isSuper, group: 'manage' },
  ];
  const nav = all.filter((n) => n.show);

  // Phone tab bar: four tabs, like the staff app people already know
  const tabs: { href: string; label: string; icon: Icon; match: string[]; badge?: boolean }[] = [
    { href: staffish ? '/me/' : '/today/', label: 'Home', icon: IHome, match: ['/me', '/today', '/shifts', '/leave', '/tasks', '/documents', '/onboarding', '/account', '/requests', '/profile', '/platform'], badge: unread > 0 || pending > 0 },
    { href: '/team/', label: 'Team', icon: ITeam, match: ['/team', '/feed', '/messages', '/people'] },
    { href: office ? '/roster/' : '/schedule/', label: 'Schedule', icon: ICalendar, match: ['/schedule', '/roster'] },
    { href: staffish ? '/my-timesheets/' : '/timesheets/', label: 'Timesheets', icon: IClock, match: ['/my-timesheets', '/timesheets'] },
  ];

  const active = (href: string) => path === href || path === href.slice(0, -1);
  const tabActive = (m: string[]) => m.some((x) => path === x || path.startsWith(x + '/'));
  const signOut = async () => { await supabase.auth.signOut(); router.replace('/login/'); };
  const name = app.me?.display_name || app.session.user.email || '';

  const curLoc = app.locations.find((l) => l.id === app.locationId);
  const TITLES: Record<string, string> = { '/me': 'Home', '/team': 'Team', '/schedule': 'Schedule', '/my-timesheets': 'Timesheets' };
  const tabTitle = TITLES[path.replace(/\/$/, '')] || '';
  const bizPicker = (
    <button className="place-btn" onClick={() => setPlaces(true)} aria-label="Choose business and location">
      <span className="place-biz">{app.business.name}</span>
      <span className="place-loc">{curLoc ? curLoc.name : 'All locations'}</span>
      <IChevronDown className="chev" />
    </button>
  );

  return (
    <div className="shell">
      <aside className="side">
        <div className="brand"><img src={`${basePath}/icon-192.png`} alt="" />Matside{IN_AMAOS && <span className="small muted" style={{ marginLeft: 6, fontWeight: 500 }}>in AMA OS</span>}</div>
        <div className="biz">{bizPicker}</div>
        {(['manage', 'me'] as const).map((g) => {
          const items = nav.filter((n) => n.group === g);
          if (!items.length) return null;
          return (
            <div key={g} className="nav-group">
              {nav.some((n) => n.group === 'manage') && <div className="nav-group-title">{g === 'manage' ? 'Manage' : 'My work'}</div>}
              {items.map((n) => (
                <Link key={n.href} href={n.href} className={`nav ${active(n.href) ? 'active' : ''}`}>
                  <n.icon />
                  <span>{n.label}</span>
                  {!!n.count && <span className="count">{n.count}</span>}
                </Link>
              ))}
            </div>
          );
        })}
        <div className="foot">
          <div className="who"><span className="avatar">{initials(name)}</span><div><div>{name}</div><div className="role small">{app.role ? ROLE_LABEL[app.role] : ''}</div></div></div>
          <div className="links"><button className="sm" onClick={() => setSheet(true)}>Account</button>{!IN_AMAOS && <button className="sm" onClick={signOut}>Sign out</button>}</div>
        </div>
      </aside>
      <main className={`main ${tabTitle ? "has-tab-title" : ""} ${['/shift', '/upcoming', '/privates'].includes(path.replace(/\/$/, '')) ? 'sub-page' : ''}`}>
        <div className={`topbar ${tabTitle ? 'with-title' : ''}`}>
          <div className="biz-title">
            {tabTitle && <h1 className="tb-title">{tabTitle}</h1>}
            {bizPicker}
          </div>
          <button className="avatar as-btn" aria-label="Account" onClick={() => setSheet(true)}>{initials(name)}</button>
        </div>
        <UpdateBar />
        {allowed ? children : <div className="card">You don&apos;t have access to this page.</div>}
      </main>
      {!IN_AMAOS && <PushGate />}
      {sheet && <AccountSheet onClose={() => setSheet(false)} />}
      {places && <PlacePicker onClose={() => setPlaces(false)} />}
      <nav className="bottom-nav" aria-label="Main">
        {tabs.map((t) => (
          <Link key={t.label} href={t.href} className={tabActive(t.match) ? 'active' : ''}>
            <t.icon />{t.label}
            {t.badge && <span className="dot-badge" />}
          </Link>
        ))}
      </nav>
    </div>
  );
}

/** A page title with an optional back button and action, as on the phone app. */
export function PageHead({ title, back, action }: { title: ReactNode; back?: string; action?: ReactNode }) {
  return (
    <div className="page-head">
      <div className="row" style={{ gap: 10 }}>
        {back && <Link href={back} className="btn icon" aria-label="Back" style={{ width: 40, height: 40, padding: 0 }}>
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="m15 6-6 6 6 6" /></svg>
        </Link>}
        <h1>{title}</h1>
      </div>
      {action && <div className="row">{action}</div>}
    </div>
  );
}

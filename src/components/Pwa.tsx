'use client';
import { useEffect, useState } from 'react';
import { basePath } from '@/lib/supabase';
import { useApp } from '@/lib/app';
import { enablePush, isIos, isStandalone, pushSupported, subscribeDevice, sendTestPush } from '@/lib/push';

type BIP = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };
let deferred: BIP | null = null;
const listeners = new Set<() => void>();
const BUILD = process.env.NEXT_PUBLIC_BUILD_ID || 'dev';
let stale = false;
const staleListeners = new Set<() => void>();
function markStale() { if (stale) return; stale = true; staleListeners.forEach((l) => l()); }
/** True once a newer version of Matside has been published. */
export function useUpdateAvailable() {
  const [v, setV] = useState(stale);
  useEffect(() => { const l = () => setV(true); staleListeners.add(l); setV(stale); return () => { staleListeners.delete(l); }; }, []);
  return v;
}
export const applyUpdate = () => location.reload();

/**
 * Registers the service worker, keeps the app up to date, and remembers the install prompt.
 * New versions are picked up within a couple of minutes, or as soon as the app is reopened.
 */
export function PwaRegister() {
  useEffect(() => {
    let reg: ServiceWorkerRegistration | undefined;
    if ('serviceWorker' in navigator && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') {
      navigator.serviceWorker.register(`${basePath}/sw.js`, { scope: `${basePath}/`, updateViaCache: 'none' }).then((r) => { reg = r; }).catch(() => {});
      let reloaded = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => { if (!reloaded && document.visibilityState === 'hidden') { reloaded = true; location.reload(); } });
    }
    const check = async () => {
      reg?.update().catch(() => {});
      try {
        const r = await fetch(`${basePath}/version.json?t=${Date.now()}`, { cache: 'no-store' });
        const { build } = await r.json();
        if (build && BUILD !== 'dev' && build !== BUILD) {
          // Reload straight away if the app isn't on screen, otherwise on the next tap of a link
          if (document.visibilityState === 'hidden') location.reload();
          else markStale();
        }
      } catch { /* offline */ }
    };
    const onVis = () => { if (document.visibilityState === 'visible') check(); };
    const onClick = (e: MouseEvent) => {
      const a = (e.target as HTMLElement)?.closest?.('a');
      if (a && stale && a.href.startsWith(location.origin) && !a.href.includes('#')) { e.preventDefault(); location.href = a.href; }
    };
    document.addEventListener('visibilitychange', onVis);
    document.addEventListener('click', onClick, true);
    const t = setInterval(check, 120000);
    setTimeout(check, 5000);
    const onPrompt = (e: Event) => { e.preventDefault(); deferred = e as BIP; listeners.forEach((l) => l()); };
    window.addEventListener('beforeinstallprompt', onPrompt);
    return () => { window.removeEventListener('beforeinstallprompt', onPrompt); document.removeEventListener('visibilitychange', onVis); document.removeEventListener('click', onClick, true); clearInterval(t); };
  }, []);
  return null;
}

export function useInstall() {
  const [, force] = useState(0);
  const [installed, setInstalled] = useState(false);
  useEffect(() => {
    const l = () => force((x) => x + 1);
    listeners.add(l);
    setInstalled(isStandalone());
    return () => { listeners.delete(l); };
  }, []);
  return {
    installed, canPrompt: !!deferred, ios: isIos(),
    install: async () => { if (!deferred) return; await deferred.prompt(); await deferred.userChoice; deferred = null; force((x) => x + 1); },
  };
}

/** A slim bar shown when a new version is ready. */
export function UpdateBar() {
  const ready = useUpdateAvailable();
  if (!ready) return null;
  return (
    <div className="update-bar" role="status">
      <div className="grow"><strong>Matside update available</strong><div className="small muted">Get the latest improvements</div></div>
      <button className="link-btn" onClick={applyUpdate}>Update</button>
    </div>
  );
}

/** A small card offering to install Matside on this device. */
export function InstallCard({ compact }: { compact?: boolean }) {
  const { installed, canPrompt, ios, install } = useInstall();
  const [hidden, setHidden] = useState(false);
  useEffect(() => { try { setHidden(localStorage.getItem('matside-install-hide') === '1'); } catch { /* ignore */ } }, []);
  if (installed || (compact && hidden) || (!canPrompt && !ios)) return null;
  return (
    <div className="install-card">
      <img src={`${basePath}/icon-192.png`} alt="" width={44} height={44} />
      <div className="grow">
        <strong>Install Matside on this phone</strong>
        <div className="small muted">{ios ? 'Tap the Share button, then Add to Home Screen.' : 'Open it from your home screen like any other app.'}</div>
      </div>
      {canPrompt && <button className="primary sm" onClick={install}>Install</button>}
      {compact && <button className="ghost sm" onClick={() => { setHidden(true); try { localStorage.setItem('matside-install-hide', '1'); } catch { /* ignore */ } }}>Not now</button>}
    </div>
  );
}

/**
 * The first thing staff see: turn on notifications. On iPhone this only works once Matside is on the
 * home screen, so the screen explains that first.
 */
export function PushGate() {
  const app = useApp();
  const me = app.me;
  const [show, setShow] = useState<'ask' | 'install' | null>(null);
  const [busy, setBusy] = useState(false);
  const { canPrompt, install } = useInstall();

  useEffect(() => {
    if (!me || !app.business) return;
    let dismissed = false;
    try { dismissed = localStorage.getItem(`matside-push-${me.id}`) === 'later' && Date.now() - Number(localStorage.getItem(`matside-push-at-${me.id}`) || 0) < 3 * 864e5; } catch { /* ignore */ }
    if (pushSupported()) {
      if (Notification.permission === 'granted') { subscribeDevice(me.id, app.business.id).catch(() => {}); return; }
      if (Notification.permission === 'default' && !dismissed) setShow('ask');
    } else if (isIos() && !isStandalone() && !dismissed) setShow('install');
  }, [me, app.business]);

  if (!show || !me) return null;
  const later = () => { try { localStorage.setItem(`matside-push-${me.id}`, 'later'); localStorage.setItem(`matside-push-at-${me.id}`, String(Date.now())); } catch { /* ignore */ } setShow(null); };
  const turnOn = async () => {
    setBusy(true);
    try {
      const r = await enablePush(me.id, app.business!.id);
      if (r === 'on') { await sendTestPush(me.id); app.toast('Notifications are on'); setShow(null); }
      else if (r === 'denied') { app.toast('Notifications are blocked. Turn them on for Matside in your phone settings.', 'error'); later(); }
    } catch (e) { app.toast((e as Error).message, 'error'); } finally { setBusy(false); }
  };

  return (
    <div className="push-gate" role="dialog" aria-modal="true" aria-label="Turn on notifications">
      <div className="push-gate-inner">
        <div className="push-bell" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="44" height="44" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" /></svg>
        </div>
        {show === 'ask' ? <>
          <h1>Don&apos;t miss a shift</h1>
          <p>Turn on notifications to hear about new rosters, shift offers, swap requests and reminders to clock in, even when Matside is closed.</p>
          <button className="primary big" disabled={busy} onClick={turnOn}>{busy ? 'Turning on…' : 'Turn on notifications'}</button>
          <button className="ghost" onClick={later}>Not now</button>
        </> : <>
          <h1>Add Matside to your home screen</h1>
          <p>On iPhone, notifications work once Matside is installed. It takes a few seconds:</p>
          <ol className="push-steps">
            <li>Tap the <strong>Share</strong> button at the bottom of Safari.</li>
            <li>Choose <strong>Add to Home Screen</strong>, then <strong>Add</strong>.</li>
            <li>Open Matside from your home screen and turn on notifications.</li>
          </ol>
          {canPrompt && <button className="primary big" onClick={install}>Install</button>}
          <button className="ghost" onClick={later}>Not now</button>
        </>}
      </div>
    </div>
  );
}

export function PushSettings() {
  const app = useApp();
  const me = app.me;
  const [state, setState] = useState<'on' | 'off' | 'blocked' | 'unsupported' | 'install'>('off');
  useEffect(() => {
    if (!pushSupported()) { setState(isIos() && !isStandalone() ? 'install' : 'unsupported'); return; }
    setState(Notification.permission === 'granted' ? 'on' : Notification.permission === 'denied' ? 'blocked' : 'off');
  }, []);
  if (!me) return null;
  return (
    <div className="row" style={{ justifyContent: 'space-between' }}>
      <div><strong>Push notifications on this device</strong>
        <div className="muted small">{{ on: 'On', off: 'Off', blocked: 'Blocked in your phone or browser settings', unsupported: 'This browser can’t receive push notifications', install: 'Add Matside to your home screen first (Share, then Add to Home Screen)' }[state]}</div></div>
      <div className="row">
        {state === 'off' && <button className="primary sm" onClick={async () => { const r = await enablePush(me.id, app.business!.id).catch(() => 'unsupported' as const); setState(r === 'on' ? 'on' : r === 'denied' ? 'blocked' : 'unsupported'); if (r === 'on') sendTestPush(me.id); }}>Turn on</button>}
        {state === 'on' && <button className="sm" onClick={async () => { await subscribeDevice(me.id, app.business!.id).catch(() => {}); await sendTestPush(me.id); app.toast('Test sent'); }}>Send test</button>}
      </div>
    </div>
  );
}

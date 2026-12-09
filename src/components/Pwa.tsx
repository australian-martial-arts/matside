'use client';
import { useEffect, useState } from 'react';
import { basePath } from '@/lib/supabase';

type BIP = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };
let deferred: BIP | null = null;
const listeners = new Set<() => void>();

/** Registers the service worker once and remembers the browser's install prompt. */
export function PwaRegister() {
  useEffect(() => {
    if ('serviceWorker' in navigator && location.hostname !== 'localhost') {
      navigator.serviceWorker.register(`${basePath}/sw.js`, { scope: `${basePath}/` }).catch(() => {});
    }
    const onPrompt = (e: Event) => { e.preventDefault(); deferred = e as BIP; listeners.forEach((l) => l()); };
    window.addEventListener('beforeinstallprompt', onPrompt);
    return () => window.removeEventListener('beforeinstallprompt', onPrompt);
  }, []);
  return null;
}

export function useInstall() {
  const [, force] = useState(0);
  const [installed, setInstalled] = useState(false);
  useEffect(() => {
    const l = () => force((x) => x + 1);
    listeners.add(l);
    setInstalled(window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true);
    return () => { listeners.delete(l); };
  }, []);
  const ios = typeof navigator !== 'undefined' && /iphone|ipad|ipod/i.test(navigator.userAgent);
  return {
    installed,
    canPrompt: !!deferred,
    ios,
    install: async () => { if (!deferred) return; await deferred.prompt(); await deferred.userChoice; deferred = null; force((x) => x + 1); },
  };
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

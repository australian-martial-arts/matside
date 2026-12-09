import { supabase, basePath } from './supabase';

export const pushSupported = () => typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
export const isIos = () => typeof navigator !== 'undefined' && /iphone|ipad|ipod/i.test(navigator.userAgent);
export const isStandalone = () => typeof window !== 'undefined' && (window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true);

function b64ToBytes(b64: string) {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

async function registration() {
  const existing = await navigator.serviceWorker.getRegistration(`${basePath}/`);
  return existing || navigator.serviceWorker.register(`${basePath}/sw.js`, { scope: `${basePath}/`, updateViaCache: 'none' });
}

/** Ask for permission (must be called from a tap) and register this device for push. */
export async function enablePush(memberId: string, businessId: string): Promise<'on' | 'denied' | 'unsupported'> {
  if (!pushSupported()) return 'unsupported';
  const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
  if (perm !== 'granted') return 'denied';
  await subscribeDevice(memberId, businessId);
  return 'on';
}

/** Subscribe this device (permission already granted) and save it. */
export async function subscribeDevice(memberId: string, businessId: string) {
  const { data, error } = await supabase.functions.invoke('rs-push-key', { body: {} });
  if (error || !data?.publicKey) throw new Error('Could not get the notification key');
  await registration();
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(data.publicKey) });
  const j = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
  await supabase.from('rs_push_subs').delete().eq('endpoint', j.endpoint);
  const { error: e2 } = await supabase.from('rs_push_subs').insert({ business_id: businessId, member_id: memberId, endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, user_agent: navigator.userAgent.slice(0, 200) });
  if (e2) throw e2;
}

export async function disablePush() {
  if (!pushSupported()) return;
  const reg = await navigator.serviceWorker.getRegistration(`${basePath}/`);
  const sub = await reg?.pushManager.getSubscription();
  if (sub) { await supabase.from('rs_push_subs').delete().eq('endpoint', sub.endpoint); await sub.unsubscribe(); }
}

export async function sendTestPush(memberId: string) {
  return supabase.functions.invoke('rs-push-key', { body: { test: true, member_id: memberId } });
}

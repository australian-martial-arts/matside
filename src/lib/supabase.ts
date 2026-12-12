import { createClient } from '@supabase/supabase-js';
import { IN_AMAOS, inFrame } from './amaos';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://ptdrcxngaptcgswfbjhg.supabase.co';
const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'sb_publishable_YsRY6SlgR7U_ohn_xxQD1A_lrowkIGS';

// Inside AMA OS: AMA OS's own saved sign-in (the default key for this project), so the AMA OS sign-in is the Matside sign-in.
// Shown inside the AMA OS page, the AMA OS page keeps the sign-in fresh and this copy only reads it (one client renewing it).
export const supabase = createClient(url, key, {
  auth: IN_AMAOS
    ? { persistSession: true, autoRefreshToken: !inFrame(), detectSessionInUrl: false, storageKey: 'sb-ptdrcxngaptcgswfbjhg-auth-token' }
    : { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'matside-auth' },
});

// Shown inside AMA OS: when the AMA OS page renews the sign-in, live updates (realtime) switch to the new one too
if (IN_AMAOS && typeof window !== 'undefined' && inFrame()) {
  window.addEventListener('storage', (e) => {
    if (e.key !== 'sb-ptdrcxngaptcgswfbjhg-auth-token') return;
    supabase.auth.getSession().then(({ data }) => { if (data.session) supabase.realtime.setAuth(data.session.access_token); });
  });
}

export const supabaseUrl = url;

// Calls AMA OS (amaos-dash) the way AMA OS's own page does. Only the headers AMA OS accepts are sent: supabase-js
// functions.invoke adds x-client-info, which AMA OS's CORS list doesn't allow, so the browser would block the call.
export async function callAmaOs(body: unknown): Promise<{ status: number; data: Record<string, unknown> | null }> {
  const { data: s } = await supabase.auth.getSession();
  try {
    const r = await fetch(`${url}/functions/v1/amaos-dash`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${s.session?.access_token || ''}`, apikey: key, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    let data: Record<string, unknown> | null = null;
    try { data = await r.json(); } catch { /* not JSON */ }
    return { status: r.status, data };
  } catch {
    return { status: 0, data: null };
  }
}
export const basePath = process.env.NEXT_PUBLIC_BASE_PATH || '';

/** Absolute URL of a page in this app (used for email links). */
export function appUrl(path = '/') {
  if (typeof window === 'undefined') return path;
  return window.location.origin + basePath + path;
}

/** Turn a Supabase/Postgres error into a sentence for the user. */
export function errMsg(e: unknown): string {
  if (!e) return 'Something went wrong';
  if (typeof e === 'string') return e;
  const m = (e as { message?: string }).message || String(e);
  if (/row-level security|permission denied/i.test(m)) return "You don't have permission to do that.";
  return m.replace(/^.*?ERROR:\s*/, '');
}

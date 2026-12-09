import { createClient } from '@supabase/supabase-js';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://ptdrcxngaptcgswfbjhg.supabase.co';
const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'sb_publishable_YsRY6SlgR7U_ohn_xxQD1A_lrowkIGS';

export const supabase = createClient(url, key, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'matside-auth' },
});

export const supabaseUrl = url;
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

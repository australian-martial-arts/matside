// Private lessons (AMA): AMA OS's own private lesson tables, through rs_pv_me / rs_pv_save_month
import { supabase, errMsg } from '@/lib/supabase';

export type PvSlot = { date: string; from: string; to: string; school: string };
export type PvBooking = { id: string; date: string; time: string; mins: number; school: string; type: string; family: string; student: string; mobile: string; price: number; till: number; status: string; notes: string };
export type PvData = {
  ok: boolean; on: boolean; instructor: string | null; active?: boolean; today?: string; months?: string[]; schools?: string[];
  level?: string; prices?: Record<string, number>; avail?: PvSlot[]; books?: PvBooking[]; synced?: string | null; error?: string;
};

export async function loadPrivates(businessId: string): Promise<PvData> {
  const { data, error } = await supabase.rpc('rs_pv_me', { p_business: businessId });
  if (error) return { ok: false, on: false, instructor: null, error: errMsg(error) };
  return data as PvData;
}

export const AMAOS_AVAIL_URL = 'https://ama-os.train-ama.com/#/ihub';

// Saving goes through AMA OS's own "save my availability" action, with this person's own sign-in,
// so AMA OS's checks and audit log apply (AMA OS owns the private lesson tables).
export async function saveAvailability(month: string, slots: PvSlot[]): Promise<{ ok: boolean; saved?: number; error?: string }> {
  const { data, error } = await supabase.functions.invoke('amaos-dash', { body: { act: 'hub', body: { kind: 'myavail', act: 'savepv', month, slots } } });
  if (error) {
    let msg = 'AMA OS could not save this. Try again, or change your times in AMA OS.';
    try { const j = await (error as { context?: Response }).context?.json(); if (j?.error) msg = String(j.error); } catch { /* keep default */ }
    return { ok: false, error: msg };
  }
  const r = data as { ok?: boolean; saved?: number; error?: string };
  return r?.ok ? { ok: true, saved: r.saved } : { ok: false, error: r?.error || 'AMA OS did not save this.' };
}

export const hm12 = (hm: string) => {
  const [h, m] = hm.split(':').map(Number);
  return `${(h % 12) || 12}:${String(m).padStart(2, '0')}${h < 12 ? 'am' : 'pm'}`;
};

// Private lessons (AMA): AMA OS's own private lesson tables, through rs_pv_me / rs_pv_save_month
import { supabase, errMsg, callAmaOs } from '@/lib/supabase';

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
  const { status, data } = await callAmaOs({ act: 'hub', body: { kind: 'myavail', act: 'savepv', month, slots } });
  if (status === 401) return { ok: false, error: 'Sign in again, then save.' };
  if (data?.ok) return { ok: true, saved: Number(data.saved) || undefined };
  return { ok: false, error: data?.error ? String(data.error) : 'AMA OS could not save this. Try again, or change your times in AMA OS.' };
}

export const hm12 = (hm: string) => {
  const [h, m] = hm.split(':').map(Number);
  return `${(h % 12) || 12}:${String(m).padStart(2, '0')}${h < 12 ? 'am' : 'pm'}`;
};

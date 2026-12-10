// Private lessons (AMA): data comes from the hub through the rs-privates function
import { supabase } from '@/lib/supabase';

export type PvSlot = { date: string; from: string; to: string; school: string };
export type PvBooking = { id: string; date: string; time: string; mins: number; school: string; type: string; family: string; student: string; mobile: string; price: number; till: number; status: string; notes: string };
export type PvData = {
  ok: boolean; on: boolean; instructor: string | null; active?: boolean; today?: string; months?: string[]; schools?: string[];
  level?: string; prices?: Record<string, number>; avail?: PvSlot[]; books?: PvBooking[]; synced?: string | null; error?: string;
};

export async function loadPrivates(businessId: string): Promise<PvData> {
  const { data, error } = await supabase.functions.invoke('rs-privates', { body: { business_id: businessId } });
  if (error) return { ok: false, on: false, instructor: null, error: 'Could not load private lessons' };
  return data as PvData;
}

export async function saveAvailability(businessId: string, month: string, slots: PvSlot[]) {
  const { data, error } = await supabase.functions.invoke('rs-privates', { body: { business_id: businessId, act: 'save', month, slots } });
  if (error) {
    let msg = 'Could not save. Try again.';
    try { const j = await (error as { context?: Response }).context?.json(); if (j?.error) msg = j.error; } catch { /* keep default */ }
    return { ok: false, error: msg };
  }
  return data as { ok: boolean; saved: number; error?: string };
}

export const hm12 = (hm: string) => {
  const [h, m] = hm.split(':').map(Number);
  return `${(h % 12) || 12}:${String(m).padStart(2, '0')}${h < 12 ? 'am' : 'pm'}`;
};

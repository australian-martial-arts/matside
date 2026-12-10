// This week's lessons for each shift (AMA curriculum). AMA OS owns the data and works out the programme and week;
// Matside only reads it, through AMA OS's own amaos-dash action with this person's own sign-in. Nothing here writes.
import { supabase } from '@/lib/supabase';

export type Lesson = { id: number; programme: string; week: number; title: string };
export type LessonShift = {
  day: string; label: string; when: string; school: string; area: string;
  progs: string[]; classes: string[]; guess: boolean; week: number; early: boolean; lessons: Lesson[];
};
export type LessonItem = { id: number; programme: string; kind: string; month: number; week: number; title: string; body: string };
export type MyLessons = { ok: true; shifts: LessonShift[] } | { ok: false; off: true } | { ok: false; off?: false; error: string };

export const AMAOS_CURR_URL = 'https://ama-os.train-ama.com/#/curr';

async function call(body: Record<string, unknown>): Promise<Record<string, unknown> & { ok?: boolean; off?: boolean; error?: string }> {
  const { data, error } = await supabase.functions.invoke('amaos-dash', { body });
  if (error) {
    const res = (error as { context?: Response }).context;
    if (res?.status === 401) return { ok: false, error: 'Sign in again to see this week’s lessons.' };
    let j: { error?: string; off?: boolean } | null = null;
    try { j = await res?.json(); } catch { /* not JSON */ }
    if (j?.off) return { ok: false, off: true };
    return { ok: false, error: j?.error ? String(j.error) : 'This week’s lessons could not be loaded.' };
  }
  return (data || { ok: false, error: 'This week’s lessons could not be loaded.' }) as Record<string, unknown> & { ok?: boolean };
}

// Kept in memory for the session; each screen asks again when it opens (and shows the kept copy meanwhile).
let kept: MyLessons | null = null;
let inflight: Promise<MyLessons> | null = null;
export const keptLessons = () => kept;

export function loadMyLessons(): Promise<MyLessons> {
  if (inflight) return inflight;
  inflight = call({ act: 'mscurr', op: 'mine' }).then((r) => {
    const out: MyLessons = r.ok ? { ok: true, shifts: (r.shifts as LessonShift[]) || [] }
      : r.off ? { ok: false, off: true } : { ok: false, error: String(r.error || 'This week’s lessons could not be loaded.') };
    // A failed refresh keeps the last good copy rather than hiding lessons already shown
    if (out.ok || out.off || !kept?.ok) kept = out;
    return kept!;
  }).catch(() => kept || { ok: false as const, error: 'This week’s lessons could not be loaded.' }).finally(() => { inflight = null; });
  return inflight;
}

const items = new Map<number, LessonItem>();
export async function loadLesson(id: number): Promise<{ ok: true; item: LessonItem } | { ok: false; error: string }> {
  const have = items.get(id);
  if (have) return { ok: true, item: have };
  const r = await call({ act: 'mscurr', op: 'get', id });
  if (r.ok && r.item) { items.set(id, r.item as LessonItem); return { ok: true, item: r.item as LessonItem }; }
  if (r.off) return { ok: false, error: 'Lessons are not switched on for you yet.' };
  return { ok: false, error: String(r.error || 'This lesson could not be opened.') };
}

// "9:00am–8:30pm" or "9:00am" -> minutes after midnight of the start
export function startMinutes(text: string): number | null {
  const m = /(\d{1,2}):(\d{2})\s*(am|pm)/i.exec(text);
  if (!m) return null;
  return ((Number(m[1]) % 12) + (m[3].toLowerCase() === 'pm' ? 12 : 0)) * 60 + Number(m[2]);
}

// The AMA OS entry for a Matside shift: same day and same start time
export function lessonsFor(data: MyLessons | null, day: string, startLabel: string): LessonShift | null {
  if (!data?.ok) return null;
  const st = startMinutes(startLabel);
  return data.shifts.find((x) => x.day === day && startMinutes(x.when) === st) || null;
}

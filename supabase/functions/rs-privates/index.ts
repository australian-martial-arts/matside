// Matside: private lessons for AMA's private instructors.
// Reads AMA OS's copy of the hub's private lesson tabs, and saves availability through the hub's own
// 'pvavail' action (run as the staff member, like AMA OS does), so the hub stays the place bookings are made.
import { createClient } from 'npm:@supabase/supabase-js@2';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
const HUB_EXEC = Deno.env.get('HUB_URL') || 'https://script.google.com/macros/s/AKfycby0ZH6268IMypMEv7gjQFRdBxZ0L1jxe7LB780wEya8XRjiOAKf4pbO6MOFOrJVO35J/exec';
const TZ = 'Australia/Sydney';
const SCHOOLS = ['Marrickville', 'Sydenham'];
const TYPES = [{ k: 'grading', t: 'Grading prep', mins: 30 }, { k: 'standard', t: 'Standard private', mins: 45 }, { k: 'extended', t: 'Extended (black belt, competition, catch-up)', mins: 60 }];
const PRICES: Record<string, Record<string, number>> = { head: { 30: 85, 45: 120, 60: 155 }, senior: { 30: 70, 45: 100, 60: 130 }, instructor: { 30: 55, 45: 75, 60: 100 } };
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const json = (d: unknown, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { ...cors, 'Content-Type': 'application/json' } });

type Row = Record<string, unknown>;
const s = (v: unknown) => String(v ?? '').replace(/^'/, '').trim();
const last9 = (v: unknown) => s(v).replace(/\D/g, '').slice(-9);
const first = (v: unknown) => s(v).split(' ')[0].toLowerCase();
const sydDay = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(d);
const ymd = (v: unknown) => { const x = s(v); return /^\d{4}-\d{2}-\d{2}T/.test(x) ? sydDay(new Date(x)) : x.slice(0, 10); };
const hm = (v: unknown) => { const m = /(\d{1,2}):(\d{2})/.exec(s(v)); return m ? ('0' + m[1]).slice(-2) + ':' + m[2] : ''; };
const mins = (t: string) => { const m = /(\d{1,2}):(\d{2})/.exec(t); return m ? Number(m[1]) * 60 + Number(m[2]) : 0; };
const months = () => { const t = sydDay(new Date()), ym = t.slice(0, 7); const [y, m] = ym.split('-').map(Number); return { today: t, list: [ym, m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`] }; };

async function load() {
  const { data, error } = await admin.rpc('rs_privates_mirror');
  if (error) throw new Error('Could not read private lessons');
  const d = data as { inst: Row[]; avail: Row[]; book: Row[]; synced: string | null };
  const inst = d.inst.filter((r) => s(r['Name'])).map((r) => ({ name: s(r['Name']), m9: last9(r['Mobile']), level: (s(r['Level']) || 'instructor').toLowerCase(),
    schools: (s(r['Schools']) || SCHOOLS.join(', ')).split(',').map((x) => x.trim()).filter((x) => SCHOOLS.includes(x)), active: !/^(no|n|false|0)$/i.test(s(r['Active']) || 'yes') }));
  const avail = d.avail.map((r) => ({ inst: s(r['Instructor']), month: s(r['Month']), date: ymd(r['Date']), from: hm(r['From']), to: hm(r['To']), school: s(r['School']) })).filter((a) => a.date && a.from && a.to);
  const book = d.book.map((r) => ({ id: s(r['ID']), inst: s(r['Instructor']), date: ymd(r['Date']), time: hm(r['Start']), mins: Number(s(r['Minutes'])) || 45, school: s(r['School']), type: s(r['Type']),
    family: s(r['Family']), student: s(r['Student']), mobile: s(r['Mobile']), price: Number(s(r['Price'])) || 0, till: Number(s(r['Till'])) || 0, status: s(r['Status']) || 'booked', notes: s(r['Notes']) }));
  return { inst, avail, book, synced: d.synced };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const jwt = (req.headers.get('Authorization') || '').replace('Bearer ', '');
    const { data: u } = await admin.auth.getUser(jwt);
    if (!u?.user) return json({ error: 'Sign in again' }, 401);
    const body = await req.json().catch(() => ({})) as Row;
    const { data: me } = await admin.from('rs_members').select('id, business_id, display_name, role, status').eq('business_id', s(body.business_id)).eq('user_id', u.user.id).neq('status', 'archived').maybeSingle();
    if (!me) return json({ error: 'You are not a member of this business' }, 403);
    const { data: biz } = await admin.from('rs_businesses').select('settings').eq('id', me.business_id).single();
    if ((biz?.settings as Row | null)?.private_lessons !== 'true') return json({ ok: true, on: false });
    const { data: priv } = await admin.from('rs_member_private').select('phone').eq('member_id', me.id).maybeSingle();
    const myM9 = last9(priv?.phone);

    const D = await load();
    const mine = D.inst.find((i) => i.m9 && i.m9 === myM9) || D.inst.find((i) => first(i.name) === first(me.display_name));
    const M = months();

    if (body.act === 'save') {
      if (!mine) return json({ error: 'You are not on the private instructor list. Ask a manager to add you.' }, 403);
      const month = s(body.month);
      if (!M.list.includes(month)) return json({ error: 'You can set this month and next month.' }, 400);
      const slots = (Array.isArray(body.slots) ? body.slots as Row[] : []).slice(0, 120).map((x) => ({ date: s(x.date), from: hm(x.from), to: hm(x.to), school: s(x.school) }))
        .filter((x) => x.date.slice(0, 7) === month && x.from && x.to && mins(x.to) > mins(x.from) && mine.schools.includes(x.school));
      const key = Deno.env.get('AMAOS_SYNC_KEY');
      if (!key) return json({ error: 'Private lessons are not connected yet.' }, 503);
      if (!myM9) return json({ error: 'Add your mobile to your profile first.' }, 400);
      const call = (b: Row) => fetch(HUB_EXEC, { method: 'POST', headers: { 'content-type': 'application/json' }, redirect: 'follow', body: JSON.stringify({ kind: 'amaoswrite', key, who: me.display_name, ...b }), signal: AbortSignal.timeout(100000) });
      const r = await call({ act: 'route', mobile: '0' + myM9, body: { kind: 'pvavail', instructor: mine.name, month, slots } }).catch(() => null);
      const out = r ? await r.json().catch(() => null) as Row | null : null;
      if (!out?.ok) return json({ error: s(out?.error) || 'The hub did not answer. Try again in a minute.' }, 502);
      // Ask the hub to send the updated tab back now (it also does this every few minutes)
      const p = call({ act: 'push', tabs: ['Private availability'] }).then((x) => x.text()).catch(() => '');
      const rt = (globalThis as { EdgeRuntime?: { waitUntil: (p: Promise<unknown>) => void } }).EdgeRuntime; if (rt) rt.waitUntil(p);
      return json({ ok: true, saved: Number(out.saved) || slots.length, slots });
    }

    // list
    if (!mine) return json({ ok: true, on: true, instructor: null });
    return json({
      ok: true, on: true, today: M.today, months: M.list, schools: mine.schools, types: TYPES, level: mine.level, prices: PRICES[mine.level] || PRICES.instructor,
      instructor: mine.name, active: mine.active, synced: D.synced,
      avail: D.avail.filter((a) => a.inst === mine.name && a.date >= M.list[0] + '-01').sort((a, b) => (a.date + a.from).localeCompare(b.date + b.from)),
      books: D.book.filter((b) => b.inst === mine.name && b.date >= M.today && b.status !== 'cancelled').sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time)),
    });
  } catch (e) {
    return json({ error: (e as Error).message }, 500);
  }
});

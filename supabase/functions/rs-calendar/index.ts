// Matside: private calendar feed (iCal) of one staff member's published shifts.
// URL: /functions/v1/rs-calendar?t=<token from rs_cal_tokens>. The token is the only key; staff can reset it in the app.
import { createClient } from 'npm:@supabase/supabase-js@2';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const stamp = (iso: string) => new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
// Fold lines longer than 75 octets as the iCal spec asks
const fold = (line: string) => {
  const out: string[] = []; let cur = '';
  for (const ch of line) {
    if (new TextEncoder().encode(cur + ch).length > 74) { out.push(cur); cur = ' ' + ch; } else cur += ch;
  }
  out.push(cur); return out.join('\r\n');
};


// Sydney wall-clock time to a UTC instant (for private lessons, which the hub stores as local date + time)
function localToUtc(ymd: string, hm: string, tz: string) {
  const [y, mo, d] = ymd.split('-').map(Number), [h, mi] = hm.split(':').map(Number);
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(guess));
  const g = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asLocal = Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'));
  return new Date(guess - (asLocal - guess));
}
const sv = (v: unknown) => String(v ?? '').replace(/^'/, '').trim();
const last9 = (v: unknown) => sv(v).replace(/\D/g, '').slice(-9);

Deno.serve(async (req) => {
  const t = new URL(req.url).searchParams.get('t') || '';
  if (!UUID.test(t)) return new Response('Not found', { status: 404 });
  const { data: tk } = await admin.from('rs_cal_tokens').select('member_id').eq('token', t).maybeSingle();
  if (!tk) return new Response('Not found', { status: 404 });
  const { data: m } = await admin.from('rs_members').select('id, business_id, display_name, status').eq('id', tk.member_id).maybeSingle();
  if (!m || m.status === 'archived') return new Response('Not found', { status: 404 });

  const [{ data: biz }, { data: shifts }, { data: locs }, { data: areas }] = await Promise.all([
    admin.from('rs_businesses').select('name, settings').eq('id', m.business_id).single(),
    admin.from('rs_shifts').select('id, start_at, end_at, until_required, area_id, location_id, notes, break_minutes, published_at, updated_at')
      .eq('member_id', m.id).not('published_at', 'is', null)
      .gte('start_at', new Date(Date.now() - 60 * 864e5).toISOString())
      .lte('start_at', new Date(Date.now() + 180 * 864e5).toISOString()).order('start_at').limit(1000),
    admin.from('rs_locations').select('id, name, address').eq('business_id', m.business_id),
    admin.from('rs_areas').select('id, name').eq('business_id', m.business_id),
  ]);
  const appUrl = ((biz?.settings as Record<string, string> | null)?.app_url) || 'https://australian-martial-arts.github.io/matside';
  const loc = (id: string) => (locs || []).find((l) => l.id === id);
  const area = (id: string) => (areas || []).find((a) => a.id === id)?.name || 'Shift';
  const now = stamp(new Date().toISOString());

  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Matside//Shifts//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    `X-WR-CALNAME:${esc(`${biz?.name || 'Work'} shifts`)}`, 'REFRESH-INTERVAL;VALUE=DURATION:PT1H', 'X-PUBLISHED-TTL:PT1H'];
  for (const s of shifts || []) {
    const l = loc(s.location_id);
    const place = `${biz?.name || ''} ${l?.name || ''}`.trim();
    const desc = [s.until_required ? 'Until required' : '', s.break_minutes ? `${s.break_minutes} minute break` : '', s.notes || '', `${appUrl}/shift/?id=${s.id}`].filter(Boolean).join('\n');
    lines.push('BEGIN:VEVENT', `UID:${s.id}@matside`, `DTSTAMP:${now}`, `LAST-MODIFIED:${stamp(s.updated_at || s.published_at)}`,
      `DTSTART:${stamp(s.start_at)}`, `DTEND:${stamp(s.end_at)}`,
      `SUMMARY:${esc(`${area(s.area_id)} · ${l?.name || place}`)}`, `LOCATION:${esc(l?.address || place)}`,
      `DESCRIPTION:${esc(desc)}`, `URL:${appUrl}/shift/?id=${s.id}`, 'END:VEVENT');
  }
  // AMA private lessons booked through the hub (read from AMA OS's copy)
  if ((biz?.settings as Record<string, string> | null)?.private_lessons === 'true') {
    const [{ data: pv }, { data: priv }] = await Promise.all([admin.rpc('rs_privates_mirror'), admin.from('rs_member_private').select('phone').eq('member_id', m.id).maybeSingle()]);
    const d = pv as { inst: Record<string, unknown>[]; book: Record<string, unknown>[] } | null;
    const m9 = last9(priv?.phone), fn = sv(m.display_name).split(' ')[0].toLowerCase();
    const inst = d?.inst.find((r) => m9 && last9(r['Mobile']) === m9) || d?.inst.find((r) => sv(r['Name']).split(' ')[0].toLowerCase() === fn);
    const tz = 'Australia/Sydney';
    if (inst) for (const b of d!.book) {
      if (sv(b['Instructor']) !== sv(inst['Name']) || sv(b['Status']) === 'cancelled') continue;
      const rawDate = sv(b['Date']), date = /^\d{4}-\d{2}-\d{2}T/.test(rawDate) ? new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date(rawDate)) : rawDate.slice(0, 10);
      const tm = /(\d{1,2}):(\d{2})/.exec(sv(b['Start'])); if (!tm || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
      const start = localToUtc(date, ('0' + tm[1]).slice(-2) + ':' + tm[2], tz), end = new Date(start.getTime() + (Number(sv(b['Minutes'])) || 45) * 60000);
      if (start.getTime() < Date.now() - 60 * 864e5) continue;
      lines.push('BEGIN:VEVENT', `UID:${sv(b['ID'])}@matside-private`, `DTSTAMP:${now}`, `DTSTART:${stamp(start.toISOString())}`, `DTEND:${stamp(end.toISOString())}`,
        `SUMMARY:${esc(`Private lesson · ${sv(b['Student'])}`)}`, `LOCATION:${esc(`${biz?.name || ''} ${sv(b['School'])}`.trim())}`,
        `DESCRIPTION:${esc([sv(b['Type']), sv(b['Family']) ? `Family: ${sv(b['Family'])}` : '', sv(b['Notes'])].filter(Boolean).join('\n'))}`, 'END:VEVENT');
    }
  }
  lines.push('END:VCALENDAR');
  return new Response(lines.map(fold).join('\r\n') + '\r\n', {
    headers: { 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': 'inline; filename="shifts.ics"', 'Cache-Control': 'private, max-age=900' },
  });
});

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
  lines.push('END:VCALENDAR');
  return new Response(lines.map(fold).join('\r\n') + '\r\n', {
    headers: { 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': 'inline; filename="shifts.ics"', 'Cache-Control': 'private, max-age=900' },
  });
});

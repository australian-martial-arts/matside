// Matside: check a clock-in photo shows the business logo before the clock-in is accepted.
// Uses Claude (ANTHROPIC_API_KEY secret) to compare the photo with the logo uploaded in Settings.
// Without a key, photos are allowed and marked "unchecked" for managers to review.
import { createClient } from 'npm:@supabase/supabase-js@2';

const url = Deno.env.get('SUPABASE_URL')!;
const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const json = (d: unknown, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { ...cors, 'Content-Type': 'application/json' } });

async function sha256(s: string) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
}
const split = (dataUrl: string) => { const m = /^data:(image\/[a-z+]+);base64,(.+)$/i.exec(dataUrl); return m ? { media_type: m[1].toLowerCase(), data: m[2] } : null; };

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const jwt = (req.headers.get('Authorization') || '').replace('Bearer ', '');
    const { data: u } = await admin.auth.getUser(jwt);
    if (!u?.user) return json({ error: 'Sign in again' }, 401);
    const { photo, location_id } = await req.json();
    if (typeof photo !== 'string' || !split(photo) || photo.length > 400000) return json({ error: 'That photo could not be read' }, 400);

    const { data: loc } = await admin.from('rs_locations').select('id, business_id, name, photo_logo').eq('id', location_id).maybeSingle();
    if (!loc) return json({ error: 'Unknown location' }, 400);
    const { data: me } = await admin.from('rs_members').select('id').eq('business_id', loc.business_id).eq('user_id', u.user.id).neq('status', 'archived').maybeSingle();
    if (!me) return json({ error: 'You are not a member of this business' }, 403);
    const { data: biz } = await admin.from('rs_businesses').select('name, settings').eq('id', loc.business_id).single();
    const logo = (biz?.settings as Record<string, string> | null)?.photo_logo_ref || null;

    let result = 'unchecked'; let reason: string | null = 'No logo uploaded or no Anthropic key';
    // The Anthropic key saved in Supabase secrets (ANTHROPIC_API_KEY or similar)
    const names = Object.keys(Deno.env.toObject());
    const keyName = ['ANTHROPIC_API_KEY', 'ANTHROPIC_KEY', 'CLAUDE_API_KEY'].find((n) => names.includes(n))
      || names.find((k) => /anthropic/i.test(k) && /key/i.test(k)) || names.find((k) => /claude/i.test(k) && /api.?key/i.test(k));
    const key = keyName ? Deno.env.get(keyName)?.trim() : undefined;
    if (key && logo && split(logo)) {
      const r = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
        body: JSON.stringify({
          model: Deno.env.get('PHOTO_CHECK_MODEL') || 'claude-haiku-5-5',
          max_tokens: 120,
          messages: [{ role: 'user', content: [
            { type: 'text', text: `Image 1 is the ${biz?.name || 'business'} logo. Image 2 is a staff member's clock-in photo.` },
            { type: 'image', source: { type: 'base64', ...split(logo)! } },
            { type: 'image', source: { type: 'base64', ...split(photo)! } },
            { type: 'text', text: 'Is the logo from image 1 clearly visible as a real physical object in image 2 (for example on a wall, sign, banner or uniform)? Answer false if the logo is only shown on a phone, tablet, laptop or monitor screen, or on a printed photo held up to the camera. Reply with only JSON: {"visible": true or false, "reason": "short reason"}' },
          ] }],
        }),
      });
      if (r.ok) {
        const out = await r.json();
        const text = (out?.content || []).map((c: { text?: string }) => c.text || '').join('');
        const m = text.match(/\{[\s\S]*\}/);
        let visible = false;
        try { const j = JSON.parse(m ? m[0] : '{}'); visible = j.visible === true; reason = j.reason || null; } catch { reason = 'Could not read the check'; }
        if (!visible) {
          await admin.from('rs_photo_checks').insert({ member_id: me.id, photo_sha: await sha256(photo), result: 'fail', reason });
          return json({ ok: false, reason: 'The AMA logo isn\'t in the photo. Stand so the logo on the wall is behind you and try again.' });
        }
        result = 'pass';
      } else {
        reason = `Logo check unavailable (${r.status}, using ${keyName})`; // fall through as unchecked so staff aren't locked out
      }
    }
    await admin.from('rs_photo_checks').insert({ member_id: me.id, photo_sha: await sha256(photo), result, reason });
    return json({ ok: true, result });
  } catch (e) {
    return json({ error: (e as Error).message }, 500);
  }
});

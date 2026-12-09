'use client';
import { useEffect, useState } from 'react';
import { Shell } from '@/components/Shell';
import { Field, Modal } from '@/components/ui';
import { useApp } from '@/lib/app';
import { PERMS, type Perms } from '@/lib/perms';
import { supabase, errMsg, appUrl } from '@/lib/supabase';
import { TIMEZONES } from '@/lib/time';
import type { Area, LeaveType, Location } from '@/lib/types';
import { EMPLOYMENT_LABEL } from '@/lib/types';
import { MYOB_DEFAULTS } from '@/lib/myob';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const COLOURS = ['#b4232a', '#2563eb', '#16a34a', '#f59e0b', '#7c3aed', '#0891b2', '#db2777', '#64748b'];

export default function SettingsPage() {
  return <Shell><Settings /></Shell>;
}

function Settings() {
  const app = useApp();
  const biz = app.business!;
  const [form, setForm] = useState({ name: biz.name, abn: biz.abn || '', timezone: biz.timezone, week_start: biz.week_start, pay_period: biz.pay_period });
  const [loc, setLoc] = useState<Partial<Location> | null>(null);
  const [area, setArea] = useState<Partial<Area> | null>(null);
  const [locating, setLocating] = useState(false);
  const [leaveTypes, setLeaveTypes] = useState<LeaveType[]>([]);
  const [lt, setLt] = useState<Partial<LeaveType> | null>(null);
  const settings = (biz.settings || {}) as Record<string, unknown>;
  const [kiosks, setKiosks] = useState<{ id: string; name: string; location_id: string; take_photos: boolean; last_seen: string | null; revoked: boolean }[]>([]);
  const [newKiosk, setNewKiosk] = useState<{ location_id: string; name: string; link?: string } | null>(null);
  const loadKiosks = () => supabase.from('rs_kiosk_devices').select('id, name, location_id, take_photos, last_seen, revoked').eq('business_id', biz.id).order('created_at')
    .then(({ data }) => setKiosks((data || []) as typeof kiosks));
  useEffect(() => { loadKiosks(); }, [biz.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const createKiosk = async () => {
    if (!newKiosk?.location_id) return;
    const { data, error } = await supabase.rpc('rs_create_kiosk', { p_location: newKiosk.location_id, p_name: newKiosk.name });
    if (error) return app.toast(errMsg(error), 'error');
    setNewKiosk({ ...newKiosk, link: appUrl(`/kiosk/?t=${data}`) }); loadKiosks();
  };
  const updKiosk = async (id: string, patch: Record<string, unknown>) => {
    const { error } = await supabase.from('rs_kiosk_devices').update(patch).eq('id', id);
    if (error) app.toast(errMsg(error), 'error'); else loadKiosks();
  };
  const [qts, setQts] = useState<{ id: string; name: string; expires: boolean; required_area_ids: string[]; remind_days: number; archived: boolean }[]>([]);
  const [qt, setQt] = useState<{ id?: string; name: string; expires: boolean; required_area_ids: string[]; remind_days: number; archived?: boolean } | null>(null);
  const loadQts = () => supabase.from('rs_qual_types').select('*').eq('business_id', biz.id).order('name').then(({ data }) => setQts((data || []) as typeof qts));
  useEffect(() => { loadQts(); }, [biz.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const saveQt = async () => {
    if (!qt?.name.trim()) return app.toast('Name is required', 'error');
    const row = { business_id: biz.id, name: qt.name.trim(), expires: qt.expires, required_area_ids: qt.required_area_ids, remind_days: qt.remind_days, archived: !!qt.archived };
    const { error } = qt.id ? await supabase.from('rs_qual_types').update(row).eq('id', qt.id) : await supabase.from('rs_qual_types').insert(row);
    if (error) return app.toast(errMsg(error), 'error');
    setQt(null); loadQts();
  };
  const [hooks, setHooks] = useState<{ id: string; url: string; events: string[]; secret: string; active: boolean }[]>([]);
  const loadHooks = () => { if (app.isAdmin) supabase.from('rs_webhooks').select('*').eq('business_id', biz.id).then(({ data }) => setHooks((data || []) as typeof hooks)); };
  useEffect(() => { loadHooks(); }, [biz.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const addHook = async () => {
    const url = prompt('Webhook URL (must start with https://)');
    if (!url) return;
    const { error } = await supabase.from('rs_webhooks').insert({ business_id: biz.id, url: url.trim() });
    if (error) app.toast(/check/i.test(error.message) ? 'The URL must start with https://' : errMsg(error), 'error'); else loadHooks();
  };
  const [outbox, setOutbox] = useState<{ id: string; channel: string; to_name: string | null; subject: string | null; body: string; status: string; error: string | null; created_at: string }[]>([]);
  useEffect(() => { if (app.isAdmin) supabase.from('rs_outbox').select('id, channel, to_name, subject, body, status, error, created_at').eq('business_id', biz.id).order('created_at', { ascending: false }).limit(15).then(({ data }) => setOutbox(data || [])); }, [biz.id, app.isAdmin]);
  const myobMap = (settings.myob_categories || {}) as Record<string, string>;
  const tpl = app.templates.find((t) => t.is_default);
  const myobKeys: [string, string][] = [['ordinary', 'Ordinary hours'], ['ph', 'Public holiday'], ['ot1', 'Overtime, first hours'], ['ot2', 'Overtime, after that'], ['min', 'Minimum engagement top-up'],
    ...((tpl?.rules?.penalties || []) as { id: string; name: string }[]).map((p) => [p.id, p.name] as [string, string]),
    ...((tpl?.rules?.allowances || []) as { id: string; name: string }[]).map((a) => [`allow-${a.id}`, a.name] as [string, string])];
  const num = (k: string, d: string) => String(settings[k] ?? d);

  useEffect(() => {
    supabase.from('rs_leave_types').select('*').eq('business_id', biz.id).order('sort_order').then(({ data }) => setLeaveTypes((data || []) as LeaveType[]));
  }, [biz.id, lt]);

  const setSetting = async (k: string, v: unknown) => {
    const { error } = await supabase.from('rs_businesses').update({ settings: { ...settings, [k]: v } }).eq('id', biz.id);
    if (error) return app.toast(errMsg(error), 'error');
    app.reload();
  };
  const saveLt = async () => {
    if (!lt?.name?.trim()) return app.toast('Name is required', 'error');
    const row = { business_id: biz.id, name: lt.name.trim(), paid: lt.paid ?? true, accrues_per_hour: Number(lt.accrues_per_hour) || 0,
      applies_to: lt.applies_to?.length ? lt.applies_to : ['full_time', 'part_time'], requires_document: !!lt.requires_document,
      allow_negative: !!lt.allow_negative, archived: !!lt.archived, sort_order: lt.sort_order ?? leaveTypes.length };
    const { error } = lt.id ? await supabase.from('rs_leave_types').update(row).eq('id', lt.id) : await supabase.from('rs_leave_types').insert(row);
    if (error) return app.toast(errMsg(error), 'error');
    setLt(null);
  };

  useEffect(() => { setForm({ name: biz.name, abn: biz.abn || '', timezone: biz.timezone, week_start: biz.week_start, pay_period: biz.pay_period }); }, [biz]);

  if (!app.isAdmin && app.role !== 'location_manager') return <div className="card">You don&apos;t have access to settings.</div>;

  const saveBiz = async (e: React.FormEvent) => {
    e.preventDefault();
    const { error } = await supabase.from('rs_businesses').update({ ...form, abn: form.abn || null }).eq('id', biz.id);
    if (error) return app.toast(errMsg(error), 'error');
    app.toast('Business settings saved'); app.reload();
  };

  const saveLoc = async () => {
    if (!loc?.name?.trim()) return app.toast('Name is required', 'error');
    const row = {
      business_id: biz.id, name: loc.name.trim(), address: loc.address || null,
      lat: loc.lat ?? null, lng: loc.lng ?? null, geofence_m: loc.geofence_m || null,
      phone_clock_in: loc.phone_clock_in !== false, phone_clock_out: loc.phone_clock_out !== false,
      photo_clock_in: !!loc.photo_clock_in, photo_clock_out: !!loc.photo_clock_out, photo_logo: !!loc.photo_logo,
    };
    if ((row.geofence_m && (row.lat == null || row.lng == null))) return app.toast('Set the coordinates to use a geofence', 'error');
    const { error } = loc.id ? await supabase.from('rs_locations').update(row).eq('id', loc.id) : await supabase.from('rs_locations').insert(row);
    if (error) return app.toast(errMsg(error), 'error');
    setLoc(null); app.reload();
  };
  const archiveLoc = async () => {
    if (!loc?.id) return;
    const { error } = await supabase.from('rs_locations').update({ archived: !loc.archived }).eq('id', loc.id);
    if (error) return app.toast(errMsg(error), 'error');
    setLoc(null); app.reload();
  };
  // Look up a street address (OpenStreetMap, from this browser)
  const geocode = async (address: string): Promise<{ lat: number; lng: number } | null> => {
    const r = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=au&q=${encodeURIComponent(address + ', Australia')}`, { headers: { Accept: 'application/json' } });
    const j = await r.json().catch(() => []);
    return j?.[0] ? { lat: Number(Number(j[0].lat).toFixed(6)), lng: Number(Number(j[0].lon).toFixed(6)) } : null;
  };
  const findFromAddress = async () => {
    if (!loc?.address) return app.toast('Add the address first', 'error');
    setLocating(true);
    const g = await geocode(loc.address).catch(() => null);
    setLocating(false);
    if (!g) return app.toast('Could not find that address. Stand at the location and use your current location instead.', 'error');
    setLoc((l) => ({ ...l, ...g, geofence_m: l?.geofence_m || 150 }));
  };
  const [geoAll, setGeoAll] = useState(false);
  const findAllFromAddress = async () => {
    setGeoAll(true);
    let ok = 0; const missed: string[] = [];
    for (const l of app.locations.filter((x) => !x.archived && x.address)) {
      const g = await geocode(l.address!).catch(() => null);
      if (g) { const { error } = await supabase.from('rs_locations').update({ ...g, geofence_m: l.geofence_m || 150 }).eq('id', l.id); if (!error) ok++; else missed.push(l.name); }
      else missed.push(l.name);
      await new Promise((r) => setTimeout(r, 1100)); // the lookup service allows one request a second
    }
    setGeoAll(false);
    app.toast(missed.length ? `Set ${ok}. Couldn't find: ${missed.join(', ')}` : `GPS set for ${ok} locations (150 m radius)`, missed.length ? 'error' : undefined);
    app.reload();
  };
  const hereNow = () => {
    if (!navigator.geolocation) return app.toast('This device cannot share its location', 'error');
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (p) => { setLocating(false); setLoc((l) => ({ ...l, lat: Number(p.coords.latitude.toFixed(6)), lng: Number(p.coords.longitude.toFixed(6)), geofence_m: l?.geofence_m || 150 })); },
      (e) => { setLocating(false); app.toast(e.message || 'Could not get your location', 'error'); },
      { enableHighAccuracy: true, timeout: 15000 },
    );
  };

  const saveArea = async () => {
    if (!area?.name?.trim() || !area.location_id) return app.toast('Name and location are required', 'error');
    const row = { business_id: biz.id, location_id: area.location_id, name: area.name.trim(), colour: area.colour || COLOURS[1], cost_centre: area.cost_centre || null, sort_order: area.sort_order ?? 0 };
    const { error } = area.id ? await supabase.from('rs_areas').update(row).eq('id', area.id) : await supabase.from('rs_areas').insert(row);
    if (error) return app.toast(errMsg(error), 'error');
    setArea(null); app.reload();
  };
  const archiveArea = async () => {
    if (!area?.id) return;
    const { error } = await supabase.from('rs_areas').update({ archived: !area.archived }).eq('id', area.id);
    if (error) return app.toast(errMsg(error), 'error');
    setArea(null); app.reload();
  };

  const myLocs = app.locations.filter((l) => app.managedLocationIds.includes(l.id));

  return (
    <>
      <div className="page-head"><h1>Settings</h1></div>
      <div className="stack">
        {app.isAdmin && (
          <form className="card stack" onSubmit={saveBiz}>
            <h2>Business</h2>
            <div className="grid2">
              <Field label="Business name"><input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
              <Field label="ABN"><input value={form.abn} onChange={(e) => setForm({ ...form, abn: e.target.value })} /></Field>
              <Field label="Time zone"><select value={form.timezone} onChange={(e) => setForm({ ...form, timezone: e.target.value })}>{TIMEZONES.map((t) => <option key={t}>{t}</option>)}</select></Field>
              <Field label="Week starts on"><select value={form.week_start} onChange={(e) => setForm({ ...form, week_start: Number(e.target.value) })}>{DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}</select></Field>
              <Field label="Pay period"><select value={form.pay_period} onChange={(e) => setForm({ ...form, pay_period: e.target.value as typeof form.pay_period })}>
                <option value="weekly">Weekly</option><option value="fortnightly">Fortnightly</option><option value="monthly">Monthly</option></select></Field>
            </div>
            <div><button className="primary">Save business settings</button></div>
          </form>
        )}

        {app.isAdmin && (
          <div className="card stack">
            <h2 style={{ margin: 0 }}>What staff can do</h2>
            <div className="toggle-list">
              {PERMS.map((p) => {
                const cur = (settings.perms || {}) as Perms;
                return (
                  <label key={p.key} className="toggle-row">
                    <span className="grow">{p.label}</span>
                    <input type="checkbox" className="switch" checked={cur[p.key] !== false}
                      onChange={(e) => setSetting('perms', { ...cur, [p.key]: e.target.checked })} />
                  </label>
                );
              })}
            </div>
            <p className="muted small" style={{ margin: 0 }}>The default for everyone. Change it for one person in People.</p>
            <label className="check"><input type="checkbox" checked={settings.staff_see_team !== false && settings.staff_see_team !== 'false'} onChange={(e) => setSetting('staff_see_team', e.target.checked ? 'true' : 'false')} />Staff can see the team roster for their locations</label>
            <label className="check"><input type="checkbox" checked={settings.auto_approve_claims === 'true'} onChange={(e) => setSetting('auto_approve_claims', e.target.checked ? 'true' : 'false')} />Open shift claims are approved automatically (first eligible person gets it)</label>
            <label className="check"><input type="checkbox" checked={settings.auto_approve_swaps === 'true'} onChange={(e) => setSetting('auto_approve_swaps', e.target.checked ? 'true' : 'false')} />Shift offers and swaps between eligible staff are approved automatically</label>
          </div>
        )}

        {app.isAdmin && (
          <div className="card stack">
            <h2 style={{ margin: 0 }}>Attendance</h2>
            <div className="row" style={{ gap: 12 }}>
              {typeof settings.photo_logo_ref === 'string' && <img src={settings.photo_logo_ref} alt="Logo" style={{ width: 56, height: 56, objectFit: 'contain', borderRadius: 10, background: '#fff', padding: 4 }} />}
              <div className="grow"><strong>Logo for clock-in photos</strong><div className="muted small">Shown on the camera so staff know what to include</div></div>
              <label className="btn sm" style={{ cursor: 'pointer' }}>
                {settings.photo_logo_ref ? 'Change' : 'Upload'}
                <input type="file" accept="image/*" hidden onChange={async (e) => {
                  const f = e.target.files?.[0]; if (!f) return;
                  const img = new Image(); img.src = URL.createObjectURL(f); await img.decode();
                  const sc = Math.min(1, 320 / Math.max(img.width, img.height));
                  const c = document.createElement('canvas'); c.width = Math.round(img.width * sc); c.height = Math.round(img.height * sc);
                  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
                  setSetting('photo_logo_ref', c.toDataURL('image/png'));
                }} />
              </label>
            </div>
            <label className="check"><input type="checkbox" checked={settings.auto_approve_timesheets === 'true'} onChange={(e) => setSetting('auto_approve_timesheets', e.target.checked ? 'true' : 'false')} />
              Auto-approve timesheets that match the roster within
              <input className="inline" type="number" min={0} max={60} style={{ width: 64 }} defaultValue={num('auto_approve_tolerance', '10')} onBlur={(e) => setSetting('auto_approve_tolerance', e.target.value)} /> minutes</label>
            <label className="check"><input type="checkbox" checked={settings.shift_reminders !== 'false'} onChange={(e) => setSetting('shift_reminders', e.target.checked ? 'true' : 'false')} />
              Remind staff of their shift
              <input className="inline" type="number" min={10} max={240} style={{ width: 64 }} defaultValue={num('shift_reminder_min', '60')} onBlur={(e) => setSetting('shift_reminder_min', e.target.value)} /> minutes before it starts</label>
            <label className="check"><input type="checkbox" checked={settings.late_alerts !== 'false'} onChange={(e) => setSetting('late_alerts', e.target.checked ? 'true' : 'false')} />
              Alert managers when someone hasn&apos;t clocked in
              <input className="inline" type="number" min={1} max={120} style={{ width: 64 }} defaultValue={num('late_alert_min', '10')} onBlur={(e) => setSetting('late_alert_min', e.target.value)} /> minutes after their start</label>
            <div className="row">
              <span>Break rule: at least</span>
              <input className="inline" type="number" min={0} style={{ width: 64 }} defaultValue={num('break_min_minutes', '30')} onBlur={(e) => setSetting('break_min_minutes', e.target.value)} />
              <span>minutes of break after</span>
              <input className="inline" type="number" min={0} step="0.5" style={{ width: 64 }} defaultValue={num('break_after_hours', '5')} onBlur={(e) => setSetting('break_after_hours', e.target.value)} />
              <span>hours of work (0 to turn off)</span>
            </div>
          </div>
        )}

        {app.isAdmin && (
          <div className="card stack">
            <h2 style={{ margin: 0 }}>Notifications and integrations</h2>
            <label className="check"><input type="checkbox" checked={settings.daily_summary !== 'false'} onChange={(e) => setSetting('daily_summary', e.target.checked ? 'true' : 'false')} />Send administrators an end-of-day summary at 9pm (hours, late arrivals, no-shows, things waiting)</label>
            <div>
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <strong>Webhooks</strong>
                <button className="sm" onClick={addHook}>Add webhook</button>
              </div>
              <p className="muted small">Matside sends a signed JSON POST when shifts are published, timesheets approved or leave approved. Verify the X-Matside-Signature header (HMAC-SHA256 of the body with the secret).</p>
              {hooks.map((h) => (
                <div key={h.id} className="item small" style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '6px 0' }}>
                  <div className="grow" style={{ wordBreak: 'break-all' }}>{h.url}<div className="muted">Secret: <code>{h.secret}</code> · {h.events.join(', ')}</div></div>
                  <button className="sm" onClick={async () => { await supabase.from('rs_webhooks').update({ active: !h.active }).eq('id', h.id); loadHooks(); }}>{h.active ? 'Pause' : 'Resume'}</button>
                  <button className="sm ghost" onClick={async () => { if (confirm('Delete webhook?')) { await supabase.from('rs_webhooks').delete().eq('id', h.id); loadHooks(); } }}>Delete</button>
                </div>
              ))}
            </div>
          </div>
        )}

        {app.isAdmin && (
          <div className="card">
            <h2>MYOB payroll</h2>
            <table className="t"><thead><tr><th>Matside pay item</th><th>MYOB payroll category</th></tr></thead>
              <tbody>{myobKeys.map(([k, label]) => (
                <tr key={k}><td>{label}</td><td><input defaultValue={myobMap[k] || MYOB_DEFAULTS[k] || label} onBlur={(e) => setSetting('myob_categories', { ...myobMap, [k]: e.target.value.trim() })} /></td></tr>
              ))}</tbody></table>
          </div>
        )}

        {app.isAdmin && (
          <div className="card">
            <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
              <h2 style={{ margin: 0 }}>Email and text messages</h2>
              <label className="check small"><input type="checkbox" checked={settings.deliver_messages !== 'false'} onChange={(e) => setSetting('deliver_messages', e.target.checked ? 'true' : 'false')} />Send through GoHighLevel</label>
            </div>
            {outbox.length === 0 ? <p className="muted small">Nothing sent yet.</p> : (
              <div className="table-wrap"><table className="t"><thead><tr><th>When</th><th>To</th><th>Type</th><th>Message</th><th>Status</th></tr></thead>
                <tbody>{outbox.map((o) => (
                  <tr key={o.id}><td className="nowrap small">{new Date(o.created_at).toLocaleString('en-AU', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</td><td>{o.to_name}</td><td>{o.channel === 'sms' ? 'Text' : 'Email'}</td>
                    <td className="small" style={{ maxWidth: 320, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{o.subject || o.body}</td>
                    <td><span className={`badge ${o.status === 'sent' ? 'ok' : o.status === 'failed' ? 'bad' : o.status === 'test' ? 'info' : 'warn'}`} title={o.error || ''}>{o.status}</span></td></tr>
                ))}</tbody></table></div>
            )}
          </div>
        )}

        {(app.isAdmin || app.role === 'location_manager') && (
          <div className="card">
            <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
              <h2 style={{ margin: 0 }}>Kiosks</h2>
              <button onClick={() => setNewKiosk({ location_id: myLocs[0]?.id || '', name: '' })} disabled={!myLocs.length}>Add kiosk</button>
            </div>
            {kiosks.length === 0 && <div className="muted small">No kiosks yet.</div>}
            <div className="list">
              {kiosks.map((k) => (
                <div key={k.id} className="item" style={{ opacity: k.revoked ? 0.5 : 1 }}>
                  <div className="grow"><strong>{k.name}</strong>
                    <div className="muted small">{app.locations.find((l) => l.id === k.location_id)?.name} · {k.last_seen ? `last used ${new Date(k.last_seen).toLocaleString('en-AU')}` : 'not used yet'}</div></div>
                  <label className="check small"><input type="checkbox" checked={k.take_photos} onChange={(e) => updKiosk(k.id, { take_photos: e.target.checked })} />Photos</label>
                  <button className="sm" onClick={() => updKiosk(k.id, { revoked: !k.revoked })}>{k.revoked ? 'Turn on' : 'Turn off'}</button>
                </div>
              ))}
            </div>
          </div>
        )}

        {app.isAdmin && (
          <div className="card">
            <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
              <h2 style={{ margin: 0 }}>Qualifications</h2>
              <div className="row">
                {!qts.length && <button onClick={async () => {
                  const rows = ['Working with Children Check', 'First aid (HLTAID011)', 'CPR (HLTAID009)', 'Coaching accreditation'].map((n) => ({ business_id: biz.id, name: n, expires: true }));
                  const { error } = await supabase.from('rs_qual_types').insert(rows); if (error) app.toast(errMsg(error), 'error'); else loadQts();
                }}>Add common ones</button>}
                <button onClick={() => setQt({ name: '', expires: true, required_area_ids: [], remind_days: 30 })}>Add qualification</button>
              </div>
            </div>
            <div className="list">
              {qts.map((q) => (
                <div key={q.id} className="item" style={{ opacity: q.archived ? 0.5 : 1 }}>
                  <div className="grow"><strong>{q.name}</strong><div className="muted small">{q.expires ? `Expires; reminder ${q.remind_days} days before` : 'No expiry'}{q.required_area_ids.length ? ` · required for ${q.required_area_ids.map((a) => app.areas.find((x) => x.id === a)?.name).filter(Boolean).join(', ')}` : ''}</div></div>
                  <button className="sm" onClick={() => setQt(q)}>Edit</button>
                </div>
              ))}
            </div>
          </div>
        )}

        {app.isAdmin && (
          <div className="card">
            <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
              <h2 style={{ margin: 0 }}>Leave types</h2>
              <button onClick={() => setLt({ paid: true, accrues_per_hour: 0, applies_to: ['full_time', 'part_time'] })}>Add leave type</button>
            </div>
            <div className="list">
              {leaveTypes.map((t) => (
                <div key={t.id} className="item" style={{ opacity: t.archived ? 0.5 : 1 }}>
                  <div className="grow"><strong>{t.name}</strong>
                    <div className="muted small">{t.paid ? 'Paid' : 'Unpaid'}{t.accrues_per_hour > 0 ? ` · accrues ${(t.accrues_per_hour * 38).toFixed(2)} h per 38 h worked` : ''}{t.requires_document ? ' · document required' : ''} · {t.applies_to.map((a) => EMPLOYMENT_LABEL[a]).join(', ')}</div></div>
                  <button className="sm" onClick={() => setLt(t)}>Edit</button>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="card">
          <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
            <h2 style={{ margin: 0 }}>Locations and areas</h2>
            {app.isAdmin && app.locations.some((l) => !l.archived && l.address && l.lat == null) && <button onClick={findAllFromAddress} disabled={geoAll}>{geoAll ? 'Finding…' : 'Set GPS from addresses'}</button>}
            {app.isAdmin && <button onClick={() => setLoc({ geofence_m: null })}>Add location</button>}
          </div>
          {myLocs.length === 0 && <div className="empty">No locations yet.</div>}
          {myLocs.map((l) => (
            <div key={l.id} style={{ borderTop: '1px solid var(--line-2)', padding: '12px 0', opacity: l.archived ? 0.55 : 1 }}>
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <div>
                  <strong>{l.name}</strong> {l.archived && <span className="badge">Archived</span>}
                  <div className="muted small">
                    {l.address || 'No address'} · {l.geofence_m ? `Within ${l.geofence_m} m` : 'No GPS limit'}{l.phone_clock_in === false ? ' · Tablet start only' : ''}{l.phone_clock_out === false ? ' · Tablet end only' : ''}{l.photo_clock_in || l.photo_clock_out ? (l.photo_logo ? ' · Photo with logo' : ' · Photo') : ''}
                  </div>
                </div>
                <div className="row">
                  <button className="sm" onClick={() => setArea({ location_id: l.id, colour: COLOURS[app.areas.filter((a) => a.location_id === l.id).length % COLOURS.length], sort_order: app.areas.filter((a) => a.location_id === l.id).length })}>Add area</button>
                  <button className="sm" onClick={() => setLoc(l)}>Edit</button>
                </div>
              </div>
              <div className="row" style={{ marginTop: 8 }}>
                {app.areas.filter((a) => a.location_id === l.id).map((a) => (
                  <button key={a.id} className="sm" onClick={() => setArea(a)} style={{ opacity: a.archived ? 0.5 : 1 }}>
                    <span className="dot" style={{ background: a.colour }} />{a.name}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>

      {loc && (
        <Modal title={loc.id ? `Edit ${loc.name}` : 'Add location'} onClose={() => setLoc(null)}
          footer={<>
            {loc.id && app.isAdmin && <button className="danger" style={{ marginRight: 'auto' }} onClick={archiveLoc}>{loc.archived ? 'Restore' : 'Archive'}</button>}
            <button onClick={() => setLoc(null)}>Cancel</button><button className="primary" onClick={saveLoc}>Save</button>
          </>}>
          <Field label="Name"><input value={loc.name || ''} onChange={(e) => setLoc({ ...loc, name: e.target.value })} placeholder="e.g. Marrickville" /></Field>
          <Field label="Address"><input value={loc.address || ''} onChange={(e) => setLoc({ ...loc, address: e.target.value })} /></Field>
          <h3 style={{ marginTop: 6 }}>Clock-in geofence</h3>
          
          <div className="grid2">
            <Field label="Latitude"><input type="number" step="0.000001" value={loc.lat ?? ''} onChange={(e) => setLoc({ ...loc, lat: e.target.value === '' ? null : Number(e.target.value) })} /></Field>
            <Field label="Longitude"><input type="number" step="0.000001" value={loc.lng ?? ''} onChange={(e) => setLoc({ ...loc, lng: e.target.value === '' ? null : Number(e.target.value) })} /></Field>
            <Field label="Radius (metres)" hint="Leave empty to allow clocking in from anywhere">
              <input type="number" min={20} max={5000} step={10} value={loc.geofence_m ?? ''} onChange={(e) => setLoc({ ...loc, geofence_m: e.target.value === '' ? null : Number(e.target.value) })} />
            </Field>
            <div className="row" style={{ alignSelf: 'end' }}>
              <button type="button" onClick={findFromAddress} disabled={locating}>Find from address</button>
              <button type="button" onClick={hereNow} disabled={locating}>{locating ? 'Locating…' : 'Use my current location'}</button>
            </div>
          </div>
          <div className="toggle-list">
            {([
              ['phone_clock_in', 'Staff can start shifts from their phone', true],
              ['phone_clock_out', 'Staff can end shifts from their phone', true],
              ['photo_clock_in', 'Photo needed to start a shift', false],
              ['photo_clock_out', 'Photo needed to end a shift', false],
              ...((loc.photo_clock_in || loc.photo_clock_out) ? [['photo_logo', 'AMA logo must be in the photo', false] as const] : []),
            ] as const).map(([k, label, def]) => (
              <label key={k} className="toggle-row">
                <span className="grow">{label}</span>
                <input type="checkbox" className="switch" checked={loc[k] === undefined || loc[k] === null ? def : !!loc[k]} onChange={(e) => setLoc({ ...loc, [k]: e.target.checked })} />
              </label>
            ))}
          </div>
        </Modal>
      )}

      {qt && (
        <Modal title={qt.id ? `Edit ${qt.name}` : 'Add qualification'} onClose={() => setQt(null)}
          footer={<>{qt.id && <button style={{ marginRight: 'auto' }} onClick={() => setQt({ ...qt, archived: !qt.archived })}>{qt.archived ? 'Restore' : 'Archive'}</button>}<button onClick={() => setQt(null)}>Cancel</button><button className="primary" onClick={saveQt}>Save</button></>}>
          <Field label="Name"><input value={qt.name} onChange={(e) => setQt({ ...qt, name: e.target.value })} /></Field>
          <label className="check"><input type="checkbox" checked={qt.expires} onChange={(e) => setQt({ ...qt, expires: e.target.checked })} />Has an expiry date</label>
          {qt.expires && <Field label="Remind this many days before expiry"><input type="number" min={1} value={qt.remind_days} onChange={(e) => setQt({ ...qt, remind_days: Number(e.target.value) })} /></Field>}
          <div>
            <div className="small" style={{ fontWeight: 500, color: 'var(--ink-2)', marginBottom: 6 }}>Required to work in</div>
            <div className="row">{app.areas.filter((a) => !a.archived).map((a) => (
              <label key={a.id} className="check small"><input type="checkbox" checked={qt.required_area_ids.includes(a.id)} onChange={() => setQt({ ...qt, required_area_ids: qt.required_area_ids.includes(a.id) ? qt.required_area_ids.filter((x) => x !== a.id) : [...qt.required_area_ids, a.id] })} />{a.name} <span className="muted">({app.locations.find((l) => l.id === a.location_id)?.name})</span></label>
            ))}</div>
          </div>
          {qt.archived && <div className="alert info">Archived. Save to apply.</div>}
        </Modal>
      )}

      {newKiosk && (
        <Modal title="Add kiosk" onClose={() => setNewKiosk(null)} footer={newKiosk.link ? <button className="primary" onClick={() => setNewKiosk(null)}>Done</button> : <><button onClick={() => setNewKiosk(null)}>Cancel</button><button className="primary" onClick={createKiosk}>Create kiosk link</button></>}>
          {newKiosk.link ? (
            <>
              <div className="alert ok">Kiosk created. Open this link on the tablet. It is shown only once, so copy it now.</div>
              <input readOnly value={newKiosk.link} onFocus={(e) => e.target.select()} />
              <button onClick={() => { navigator.clipboard.writeText(newKiosk.link!); app.toast('Link copied'); }}>Copy link</button>
            </>
          ) : (
            <>
              <Field label="Location"><select value={newKiosk.location_id} onChange={(e) => setNewKiosk({ ...newKiosk, location_id: e.target.value })}>{myLocs.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></Field>
              <Field label="Name"><input value={newKiosk.name} onChange={(e) => setNewKiosk({ ...newKiosk, name: e.target.value })} placeholder="e.g. Front desk iPad" /></Field>
            </>
          )}
        </Modal>
      )}

      {lt && (
        <Modal title={lt.id ? `Edit ${lt.name}` : 'Add leave type'} onClose={() => setLt(null)}
          footer={<>{lt.id && <button style={{ marginRight: 'auto' }} onClick={() => { setLt({ ...lt, archived: !lt.archived }); }}>{lt.archived ? 'Restore' : 'Archive'}</button>}
            <button onClick={() => setLt(null)}>Cancel</button><button className="primary" onClick={saveLt}>Save</button></>}>
          <Field label="Name"><input value={lt.name || ''} onChange={(e) => setLt({ ...lt, name: e.target.value })} /></Field>
          <label className="check"><input type="checkbox" checked={lt.paid ?? true} onChange={(e) => setLt({ ...lt, paid: e.target.checked })} />Paid (uses a balance)</label>
          <Field label="Hours accrued per 38 hours worked" hint="Annual leave 2.92, personal leave 1.46">
            <input type="number" step="0.01" min={0} value={((Number(lt.accrues_per_hour) || 0) * 38).toFixed(2)} onChange={(e) => setLt({ ...lt, accrues_per_hour: Number(e.target.value) / 38 })} />
          </Field>
          <div>
            <div className="small" style={{ fontWeight: 500, color: 'var(--ink-2)', marginBottom: 6 }}>Available to</div>
            <div className="row">{Object.entries(EMPLOYMENT_LABEL).map(([k, v]) => (
              <label key={k} className="check"><input type="checkbox" checked={(lt.applies_to || []).includes(k)} onChange={() => setLt({ ...lt, applies_to: (lt.applies_to || []).includes(k) ? lt.applies_to!.filter((x) => x !== k) : [...(lt.applies_to || []), k] })} />{v}</label>
            ))}</div>
          </div>
          <label className="check"><input type="checkbox" checked={!!lt.requires_document} onChange={(e) => setLt({ ...lt, requires_document: e.target.checked })} />Requires a supporting document</label>
          <label className="check"><input type="checkbox" checked={!!lt.allow_negative} onChange={(e) => setLt({ ...lt, allow_negative: e.target.checked })} />Allow negative balances</label>
          {lt.archived && <div className="alert info">Archived. Save to apply.</div>}
        </Modal>
      )}

      {area && (
        <Modal title={area.id ? `Edit ${area.name}` : 'Add area'} onClose={() => setArea(null)}
          footer={<>
            {area.id && <button className="danger" style={{ marginRight: 'auto' }} onClick={archiveArea}>{area.archived ? 'Restore' : 'Archive'}</button>}
            <button onClick={() => setArea(null)}>Cancel</button><button className="primary" onClick={saveArea}>Save</button>
          </>}>
          <Field label="Name"><input value={area.name || ''} onChange={(e) => setArea({ ...area, name: e.target.value })} placeholder="e.g. Juniors" /></Field>
          <Field label="Location">
            <select value={area.location_id} onChange={(e) => setArea({ ...area, location_id: e.target.value })}>
              {myLocs.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          </Field>
          <div className="grid2">
            <Field label="Cost centre (optional)"><input value={area.cost_centre || ''} onChange={(e) => setArea({ ...area, cost_centre: e.target.value })} /></Field>
            <Field label="Order"><input type="number" value={area.sort_order ?? 0} onChange={(e) => setArea({ ...area, sort_order: Number(e.target.value) })} /></Field>
          </div>
          <div>
            <div className="small" style={{ fontWeight: 500, color: 'var(--ink-2)', marginBottom: 6 }}>Colour</div>
            <div className="row">
              {COLOURS.map((c) => (
                <button key={c} type="button" aria-label={c} onClick={() => setArea({ ...area, colour: c })}
                  style={{ width: 30, height: 30, minHeight: 30, padding: 0, background: c, borderRadius: 6, border: area.colour === c ? '3px solid var(--ink)' : '1px solid var(--line)' }} />
              ))}
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}

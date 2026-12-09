'use client';
import { useEffect, useState } from 'react';
import { Shell } from '@/components/Shell';
import { Field, Modal } from '@/components/ui';
import { useApp } from '@/lib/app';
import { supabase, errMsg } from '@/lib/supabase';
import { TIMEZONES } from '@/lib/time';
import type { Area, Location } from '@/lib/types';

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

        <div className="card">
          <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
            <h2 style={{ margin: 0 }}>Locations and areas</h2>
            {app.isAdmin && <button onClick={() => setLoc({ geofence_m: null })}>Add location</button>}
          </div>
          <p className="muted small">Areas are the parts of a location you roster, such as front desk, class groups or private lessons.</p>
          {myLocs.length === 0 && <div className="empty">No locations yet.</div>}
          {myLocs.map((l) => (
            <div key={l.id} style={{ borderTop: '1px solid var(--line-2)', padding: '12px 0', opacity: l.archived ? 0.55 : 1 }}>
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <div>
                  <strong>{l.name}</strong> {l.archived && <span className="badge">Archived</span>}
                  <div className="muted small">
                    {l.address || 'No address'} · {l.geofence_m ? `Clock-in limited to ${l.geofence_m} m` : 'No geofence'}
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
          <p className="muted small" style={{ marginTop: -6 }}>Staff can only clock in or out within this distance. Stand at the location and tap &quot;Use my current location&quot;.</p>
          <div className="grid2">
            <Field label="Latitude"><input type="number" step="0.000001" value={loc.lat ?? ''} onChange={(e) => setLoc({ ...loc, lat: e.target.value === '' ? null : Number(e.target.value) })} /></Field>
            <Field label="Longitude"><input type="number" step="0.000001" value={loc.lng ?? ''} onChange={(e) => setLoc({ ...loc, lng: e.target.value === '' ? null : Number(e.target.value) })} /></Field>
            <Field label="Radius (metres)" hint="Leave empty to allow clocking in from anywhere">
              <input type="number" min={20} max={5000} step={10} value={loc.geofence_m ?? ''} onChange={(e) => setLoc({ ...loc, geofence_m: e.target.value === '' ? null : Number(e.target.value) })} />
            </Field>
            <div style={{ alignSelf: 'end' }}><button type="button" onClick={hereNow} disabled={locating}>{locating ? 'Locating…' : 'Use my current location'}</button></div>
          </div>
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

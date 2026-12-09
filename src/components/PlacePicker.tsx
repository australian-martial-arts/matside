'use client';
import { useState } from 'react';
import { useApp } from '@/lib/app';
import { IBuilding, IClose, IPin, ISearch } from './Icons';
import { initials } from './Shell';

/** Opened from the business name at the top: pick the business (if more than one) and the location. */
export function PlacePicker({ onClose }: { onClose: () => void }) {
  const app = useApp();
  const [q, setQ] = useState('');
  const me = app.me;
  const mine = me && (app.memberLocations[me.id] || []).length ? app.memberLocations[me.id] : null;
  const locs = app.locations.filter((l) => !l.archived && (app.isAdmin || app.isManager || !mine || mine.includes(l.id)));
  const shown = locs.filter((l) => !q || l.name.toLowerCase().includes(q.toLowerCase()));
  const pick = (id: string) => { app.setLocationId(id); onClose(); };
  const count = (id: string) => Object.values(app.memberLocations).filter((ls) => ls.includes(id)).length;

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label="Choose location" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <button className="icon-btn" aria-label="Close" onClick={onClose}><IClose /></button>
          <h2>{app.business!.name}</h2><span style={{ width: 38 }} />
        </div>
        {locs.length > 6 && <div style={{ padding: '0 16px 8px' }}><label className="search-box"><ISearch /><input autoFocus placeholder="Search locations" value={q} onChange={(e) => setQ(e.target.value)} /></label></div>}
        <div className="sheet-body" style={{ gap: 0 }}>
          {app.businesses.length > 1 && (
            <>
              <div className="place-sec">Business</div>
              {app.businesses.map((b) => (
                <button key={b.id} className={`loc-item ${b.id === app.business?.id ? 'on' : ''}`} onClick={() => { if (b.id !== app.business?.id) app.setBusinessId(b.id); onClose(); }}>
                  <span className="loc-ic biz">{initials(b.name)}</span><span className="grow">{b.name}</span>{b.id === app.business?.id && <span className="tick">&#10003;</span>}
                </button>
              ))}
              <div className="place-sec">Location</div>
            </>
          )}
          {locs.length > 1 && !q && (
            <button className={`loc-item ${!app.locationId ? 'on' : ''}`} onClick={() => pick('')}>
              <span className="loc-ic"><IBuilding /></span><span className="grow">All locations</span>{!app.locationId && <span className="tick">&#10003;</span>}
            </button>
          )}
          {shown.map((l) => (
            <button key={l.id} className={`loc-item ${app.locationId === l.id ? 'on' : ''}`} onClick={() => pick(l.id)}>
              <span className="loc-ic"><IPin /></span>
              <span className="grow"><span style={{ display: 'block' }}>{l.name}</span>{l.address && <span className="muted small" style={{ display: 'block', fontWeight: 400 }}>{l.address}</span>}</span>
              <span className="muted small">{count(l.id) || ''}</span>
              {app.locationId === l.id && <span className="tick">&#10003;</span>}
            </button>
          ))}
          {!locs.length && <p className="muted">No locations yet.</p>}
        </div>
      </div>
    </div>
  );
}

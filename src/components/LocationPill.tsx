'use client';
import { useState } from 'react';
import { IChevronDown, IClose, IPin, ISearch, IBack, IChevron } from './Icons';

type Loc = { id: string; name: string };

/** Deputy-style location switcher: a pill that opens a searchable list. */
export function LocationPill({ locations, value, onChange, allowAll, businessName }: {
  locations: Loc[]; value: string; onChange: (id: string) => void; allowAll?: boolean; businessName?: string;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const current = locations.find((l) => l.id === value);
  const label = current ? current.name : allowAll ? 'All locations' : locations[0]?.name || 'No locations';
  const items = locations.filter((l) => !q || l.name.toLowerCase().includes(q.toLowerCase()));
  if (!locations.length) return null;
  const pick = (id: string) => { onChange(id); setOpen(false); setQ(''); };
  return (
    <>
      <button className="loc-pill" onClick={() => setOpen(true)} disabled={locations.length < 2 && !allowAll} aria-label={`Location: ${label}`}>
        <IPin /><span className="loc-pill-name">{businessName && current ? <><span className="loc-pill-biz">{businessName} </span>{label}</> : label}</span>
        {(locations.length > 1 || allowAll) && <IChevronDown className="chev" />}
      </button>
      {open && (
        <div className="sheet-backdrop" onClick={() => setOpen(false)}>
          <div className="sheet" role="dialog" aria-modal="true" aria-label="Choose location" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-head">
              <button className="icon-btn" aria-label="Close" onClick={() => setOpen(false)}><IClose /></button>
              <h2>Location</h2><span style={{ width: 38 }} />
            </div>
            {locations.length > 6 && <div style={{ padding: '0 16px 8px' }}><label className="search-box"><ISearch /><input autoFocus placeholder="Search locations" value={q} onChange={(e) => setQ(e.target.value)} /></label></div>}
            <div className="sheet-body" style={{ gap: 0 }}>
              {allowAll && !q && (
                <button className={`loc-item ${!value ? 'on' : ''}`} onClick={() => pick('')}><span className="loc-ic"><IPin /></span><span className="grow">All locations</span>{!value && <span className="tick">&#10003;</span>}</button>
              )}
              {items.map((l) => (
                <button key={l.id} className={`loc-item ${value === l.id ? 'on' : ''}`} onClick={() => pick(l.id)}>
                  <span className="loc-ic"><IPin /></span><span className="grow">{l.name}</span>{value === l.id && <span className="tick">&#10003;</span>}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/** Deputy-style "< 7 Dec – 13 Dec >" date control. */
export function DateNav({ label, onPrev, onNext, onToday }: { label: string; onPrev: () => void; onNext: () => void; onToday: () => void }) {
  return (
    <div className="date-nav">
      <button aria-label="Previous" onClick={onPrev}><IBack /></button>
      <button className="date-nav-label" onClick={onToday} title="Go to today">{label}</button>
      <button aria-label="Next" onClick={onNext}><IChevron /></button>
    </div>
  );
}

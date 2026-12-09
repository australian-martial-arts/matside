'use client';
import { useEffect, type ReactNode } from 'react';

export function Modal({ title, onClose, children, footer, wide }: {
  title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean;
}) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title} style={wide ? { maxWidth: 760 } : undefined}>
        <div className="mh"><h2 style={{ margin: 0 }}>{title}</h2><button className="ghost" onClick={onClose} aria-label="Close">Close</button></div>
        <div className="mb">{children}</div>
        {footer && <div className="mf">{footer}</div>}
      </div>
    </div>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="field">
      {label}
      {children}
      {hint && <span className="muted small" style={{ fontWeight: 400 }}>{hint}</span>}
    </label>
  );
}

export function Stat({ k, v }: { k: string; v: ReactNode }) {
  return <div className="stat"><div className="k">{k}</div><div className="v">{v}</div></div>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

export function Loading() {
  return <div className="empty">Loading…</div>;
}

export function StatusBadge({ s }: { s: 'open' | 'pending' | 'approved' | 'rejected' }) {
  const m = { open: ['info', 'Clocked in'], pending: ['warn', 'Pending'], approved: ['ok', 'Approved'], rejected: ['bad', 'Rejected'] }[s];
  return <span className={`badge ${m[0]}`}>{m[1]}</span>;
}

export function LeaveBadge({ s }: { s: 'pending' | 'approved' | 'declined' | 'cancelled' }) {
  const m = { pending: ['warn', 'Pending'], approved: ['ok', 'Approved'], declined: ['bad', 'Declined'], cancelled: ['', 'Cancelled'] }[s];
  return <span className={`badge ${m[0]}`}>{m[1]}</span>;
}


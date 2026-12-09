'use client';
import type { PayResult } from '@/lib/pay';
import { fmtHours, fmtMoney } from '@/lib/time';

/** Plain-English breakdown of how a shift's pay was worked out. */
export function PayBreakdown({ pay, compact }: { pay: PayResult; compact?: boolean }) {
  if (!pay.lines.length) return <div className="muted small">{pay.notes[0] || 'No pay worked out yet.'}</div>;
  return (
    <div style={{ background: 'var(--bg-2)', border: '1px solid var(--line-2)', borderRadius: 12, padding: compact ? 8 : 12 }}>
      {!compact && <h3 style={{ marginBottom: 6 }}>How this pay was worked out</h3>}
      <table className="t" style={{ fontSize: 12 }}>
        <tbody>
          {pay.lines.map((l, i) => (
            <tr key={i}>
              <td style={{ padding: '5px 6px' }}><strong>{l.label}</strong><div className="muted">{l.explain}</div></td>
              <td className="right nowrap" style={{ padding: '5px 6px' }}>{l.hours ? `${fmtHours(l.hours)} h × ${fmtMoney(l.rate)}` : ''}</td>
              <td className="right nowrap" style={{ padding: '5px 6px' }}><strong>{fmtMoney(l.amount)}</strong></td>
            </tr>
          ))}
          <tr><td style={{ padding: '6px' }}><strong>Total</strong></td><td className="right" style={{ padding: '6px' }}>{fmtHours(pay.hours)} h</td><td className="right" style={{ padding: '6px' }}><strong>{fmtMoney(pay.amount)}</strong></td></tr>
        </tbody>
      </table>
      {pay.notes.length > 0 && <div className="muted small" style={{ marginTop: 6 }}>{pay.notes.join(' · ')}</div>}
      <div className="muted small" style={{ marginTop: 4 }}>Gross pay before tax and super. Worked out from the pay rules set by your employer.</div>
    </div>
  );
}

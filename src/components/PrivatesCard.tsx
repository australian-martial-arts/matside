'use client';
// Home card for AMA private instructors: next booked lesson and a link to set availability
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { IChevron, IStar } from '@/components/Icons';
import { useApp } from '@/lib/app';
import { fmtDay } from '@/lib/time';
import { hm12, loadPrivates, type PvData } from '@/lib/privates';

export function PrivatesCard() {
  const app = useApp();
  const biz = app.business!;
  const on = (biz.settings as Record<string, unknown> | null)?.private_lessons === 'true';
  const [d, setD] = useState<PvData | null>(null);
  useEffect(() => { if (on) loadPrivates(biz.id).then(setD); }, [on, biz.id]);
  if (!on || !d?.ok || !d.instructor) return null;
  const books = d.books || [];
  const next = books[0];
  const nextMonth = d.months?.[1];
  const nextSet = (d.avail || []).some((a) => a.date.startsWith(nextMonth || '-'));
  return (
    <div className="card" style={{ marginBottom: 14 }}>
      <div className="card-title"><span className="tile amber"><IStar /></span><h2>Private lessons</h2></div>
      {next ? (
        <Link href="/privates/" className="shift-line" style={{ display: 'block', color: 'inherit' }}>
          <div className="when">{fmtDay(next.date, 'EEE d MMM')}, {hm12(next.time)}</div>
          <div className="where">{next.student} · {next.type} · {next.school}</div>
        </Link>
      ) : <div className="muted" style={{ padding: '10px 0' }}>No private lessons booked.</div>}
      <Link href="/privates/" className="linkrow">Booked lessons{books.length > 0 && <span className="pill-count" style={{ marginLeft: 'auto' }}>{books.length}</span>}<IChevron className="chev" style={{ marginLeft: books.length ? 6 : 'auto' }} /></Link>
      <Link href="/privates/" className="linkrow">Set availability{!nextSet && nextMonth && <span className="badge warn" style={{ marginLeft: 'auto' }}>{fmtDay(`${nextMonth}-01`, 'MMMM')} not set</span>}<IChevron className="chev" style={{ marginLeft: !nextSet && nextMonth ? 6 : 'auto' }} /></Link>
    </div>
  );
}

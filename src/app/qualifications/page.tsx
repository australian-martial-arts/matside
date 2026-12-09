'use client';
import { useEffect, useState } from 'react';
import { Shell } from '@/components/Shell';
import { Empty, Modal } from '@/components/ui';
import { MemberQuals, qualStatus, type MemberQual, type QualType } from '@/components/Quals';
import { useApp } from '@/lib/app';
import { supabase } from '@/lib/supabase';

export default function QualificationsPage() {
  return <Shell need="manager"><Qualifications /></Shell>;
}

function Qualifications() {
  const app = useApp();
  const biz = app.business!;
  const [types, setTypes] = useState<QualType[]>([]);
  const [quals, setQuals] = useState<MemberQual[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [onlyIssues, setOnlyIssues] = useState(false);

  useEffect(() => {
    Promise.all([
      supabase.from('rs_qual_types').select('*').eq('business_id', biz.id).eq('archived', false).order('name'),
      supabase.from('rs_member_quals').select('*').eq('business_id', biz.id),
    ]).then(([t, q]) => { setTypes((t.data || []) as QualType[]); setQuals((q.data || []) as MemberQual[]); });
  }, [biz.id, open]);

  const staff = app.members.filter((m) => m.status !== 'archived' && m.role !== 'advisor');
  const latest = (mid: string, tid: string) => quals.filter((q) => q.member_id === mid && q.type_id === tid).sort((a, b) => (b.expires_on || '9').localeCompare(a.expires_on || '9'))[0];
  const required = (mid: string, t: QualType) => t.required_area_ids.length > 0 && (
    (app.memberAreas[mid] || []).some((a) => t.required_area_ids.includes(a)) || true);
  const rows = staff.filter((m) => !onlyIssues || types.some((t) => { const s = qualStatus(latest(m.id, t.id), t, biz.timezone); return s.cls === 'bad' || s.cls === 'warn' ? (s.label !== 'Missing' || required(m.id, t)) : false; }));

  return (
    <>
      <div className="page-head">
        <h1>Qualifications</h1>
        <label className="check"><input type="checkbox" checked={onlyIssues} onChange={(e) => setOnlyIssues(e.target.checked)} />Only show problems</label>
      </div>
      {!types.length ? <div className="card"><Empty>No qualification types yet. {app.isAdmin ? 'Add them in Settings (for example Working with Children Check, First aid).' : ''}</Empty></div> : (
        <div className="card flush table-wrap">
          <table className="t">
            <thead><tr><th>Staff</th>{types.map((t) => <th key={t.id}>{t.name}{t.required_area_ids.length ? ' *' : ''}</th>)}</tr></thead>
            <tbody>
              {rows.map((m) => (
                <tr key={m.id} className="click" onClick={() => setOpen(m.id)}>
                  <td><strong>{m.display_name}</strong></td>
                  {types.map((t) => {
                    const st = qualStatus(latest(m.id, t.id), t, biz.timezone);
                    const show = st.label !== 'Missing' || t.required_area_ids.length > 0;
                    return <td key={t.id}>{show ? <span className={`badge ${st.cls}`}>{st.label}</span> : <span className="muted">—</span>}</td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted small" style={{ padding: '8px 12px', margin: 0 }}>* Required to work in some areas. Staff without it can&apos;t claim those shifts, and the roster warns you.</p>
        </div>
      )}
      {open && (
        <Modal title={app.members.find((m) => m.id === open)?.display_name || 'Qualifications'} onClose={() => setOpen(null)} wide>
          <MemberQuals memberId={open} canVerify />
        </Modal>
      )}
    </>
  );
}

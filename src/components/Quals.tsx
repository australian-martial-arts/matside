'use client';
import { useCallback, useEffect, useState } from 'react';
import { Field, Modal } from './ui';
import { useApp } from '@/lib/app';
import { supabase, errMsg } from '@/lib/supabase';
import { fmtDay, today } from '@/lib/time';

export type QualType = { id: string; business_id: string; name: string; expires: boolean; required_area_ids: string[]; remind_days: number; archived: boolean };
export type MemberQual = { id: string; business_id: string; member_id: string; type_id: string; number: string | null; issued_on: string | null; expires_on: string | null; file_path: string | null; verified_by: string | null; verified_at: string | null };

export function qualStatus(q: MemberQual | undefined, t: QualType, tz: string): { label: string; cls: string } {
  if (!q) return { label: 'Missing', cls: 'bad' };
  if (!t.expires || !q.expires_on) return { label: q.verified_by ? 'Verified' : 'Uploaded', cls: q.verified_by ? 'ok' : 'info' };
  const d = today(tz);
  if (q.expires_on < d) return { label: 'Expired', cls: 'bad' };
  const soon = new Date(new Date(d).getTime() + t.remind_days * 864e5).toISOString().slice(0, 10);
  if (q.expires_on <= soon) return { label: `Expires ${fmtDay(q.expires_on, 'd MMM')}`, cls: 'warn' };
  return { label: q.verified_by ? 'Verified' : 'Current', cls: 'ok' };
}

export async function openFile(path: string, toast: (m: string, k?: 'ok' | 'error') => void) {
  const { data, error } = await supabase.storage.from('rs-files').createSignedUrl(path, 300);
  if (error) toast(errMsg(error), 'error'); else window.open(data.signedUrl, '_blank');
}

/** List and edit one member's qualifications. Used on the Account page and in People. */
export function MemberQuals({ memberId, canVerify }: { memberId: string; canVerify: boolean }) {
  const app = useApp();
  const biz = app.business!;
  const [types, setTypes] = useState<QualType[]>([]);
  const [quals, setQuals] = useState<MemberQual[]>([]);
  const [edit, setEdit] = useState<(Partial<MemberQual> & { file?: File | null }) | null>(null);

  const load = useCallback(async () => {
    const [t, q] = await Promise.all([
      supabase.from('rs_qual_types').select('*').eq('business_id', biz.id).eq('archived', false).order('name'),
      supabase.from('rs_member_quals').select('*').eq('member_id', memberId),
    ]);
    setTypes((t.data || []) as QualType[]); setQuals((q.data || []) as MemberQual[]);
  }, [biz.id, memberId]);
  useEffect(() => { load(); }, [load]);

  const save = async () => {
    if (!edit?.type_id) return app.toast('Choose a qualification', 'error');
    let path = edit.file_path || null;
    if (edit.file) {
      path = `${biz.id}/${memberId}/quals/${Date.now()}-${edit.file.name.replace(/[^\w.-]+/g, '_')}`;
      const { error } = await supabase.storage.from('rs-files').upload(path, edit.file);
      if (error) return app.toast(errMsg(error), 'error');
    }
    const row = { business_id: biz.id, member_id: memberId, type_id: edit.type_id, number: edit.number || null, issued_on: edit.issued_on || null, expires_on: edit.expires_on || null, file_path: path,
      ...(canVerify ? {} : { verified_by: null, verified_at: null }) };
    const { error } = edit.id ? await supabase.from('rs_member_quals').update(row).eq('id', edit.id) : await supabase.from('rs_member_quals').insert(row);
    if (error) return app.toast(errMsg(error), 'error');
    setEdit(null); load();
  };
  const verify = async (q: MemberQual) => {
    const { error } = await supabase.from('rs_member_quals').update({ verified_by: app.me?.id || null, verified_at: new Date().toISOString() }).eq('id', q.id);
    if (error) app.toast(errMsg(error), 'error'); else load();
  };
  const remove = async () => {
    if (!edit?.id || !confirm('Remove this qualification?')) return;
    const { error } = await supabase.from('rs_member_quals').delete().eq('id', edit.id);
    if (error) app.toast(errMsg(error), 'error'); else { setEdit(null); load(); }
  };

  if (!types.length) return <p className="muted small">No qualifications are tracked yet.{app.isAdmin ? ' Add types in Settings.' : ''}</p>;
  return (
    <div>
      <div className="list">
        {types.map((t) => {
          const q = quals.filter((x) => x.type_id === t.id).sort((a, b) => (b.expires_on || '').localeCompare(a.expires_on || ''))[0];
          const st = qualStatus(q, t, biz.timezone);
          return (
            <div key={t.id} className="item">
              <div className="grow"><strong>{t.name}</strong>
                <div className="muted small">{q ? [q.number, q.expires_on ? `expires ${fmtDay(q.expires_on, 'd MMM yyyy')}` : 'no expiry'].filter(Boolean).join(' · ') : t.required_area_ids.length ? 'Required for some areas' : 'Optional'}</div></div>
              <span className={`badge ${st.cls}`}>{st.label}</span>
              {q?.file_path && <button className="sm" onClick={() => openFile(q.file_path!, app.toast)}>View</button>}
              {q && canVerify && !q.verified_by && <button className="sm" onClick={() => verify(q)}>Verify</button>}
              <button className="sm" onClick={() => setEdit(q ? { ...q, file: null } : { type_id: t.id, file: null })}>{q ? 'Update' : 'Add'}</button>
            </div>
          );
        })}
      </div>
      {edit && (
        <Modal title="Qualification" onClose={() => setEdit(null)} footer={<>{edit.id && <button className="danger" style={{ marginRight: 'auto' }} onClick={remove}>Remove</button>}<button onClick={() => setEdit(null)}>Cancel</button><button className="primary" onClick={save}>Save</button></>}>
          <Field label="Qualification"><select value={edit.type_id} onChange={(e) => setEdit({ ...edit, type_id: e.target.value })}>{types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>
          <Field label="Number or reference"><input value={edit.number || ''} onChange={(e) => setEdit({ ...edit, number: e.target.value })} /></Field>
          <div className="grid2">
            <Field label="Issued"><input type="date" value={edit.issued_on || ''} onChange={(e) => setEdit({ ...edit, issued_on: e.target.value })} /></Field>
            <Field label="Expires"><input type="date" value={edit.expires_on || ''} onChange={(e) => setEdit({ ...edit, expires_on: e.target.value })} /></Field>
          </div>
          <Field label="Certificate (photo or PDF)"><input type="file" accept="image/*,.pdf" onChange={(e) => setEdit({ ...edit, file: e.target.files?.[0] || null })} /></Field>
          {!canVerify && <p className="muted small">Your manager will check and verify it.</p>}
        </Modal>
      )}
    </div>
  );
}

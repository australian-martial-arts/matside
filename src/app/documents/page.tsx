'use client';
import { useCallback, useEffect, useState } from 'react';
import { Shell } from '@/components/Shell';
import { Empty, Field, Modal } from '@/components/ui';
import { openFile } from '@/components/Quals';
import { useApp } from '@/lib/app';
import { supabase, errMsg } from '@/lib/supabase';
import { fmtDay, localDate } from '@/lib/time';

type Doc = { id: string; title: string; file_path: string; file_name: string | null; location_id: string | null; managers_only: boolean; share_new_hires: boolean; requires_ack: boolean; created_at: string };

export default function DocumentsPage() {
  return <Shell><Documents /></Shell>;
}

function Documents() {
  const app = useApp();
  const biz = app.business!;
  const [docs, setDocs] = useState<Doc[]>([]);
  const [acks, setAcks] = useState<{ document_id: string; member_id: string }[]>([]);
  const [up, setUp] = useState<{ title: string; file: File | null; location_id: string; managers_only: boolean; share_new_hires: boolean; requires_ack: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const { data } = await supabase.from('rs_documents').select('*').eq('business_id', biz.id).order('created_at', { ascending: false });
    const list = (data || []) as Doc[];
    setDocs(list);
    if (list.length) { const { data: a } = await supabase.from('rs_document_acks').select('document_id, member_id').in('document_id', list.map((d) => d.id)); setAcks(a || []); }
  }, [biz.id]);
  useEffect(() => { load(); }, [load]);

  const upload = async () => {
    if (!up?.file || !up.title.trim()) return app.toast('Add a title and choose a file', 'error');
    setBusy(true);
    const folder = up.managers_only ? 'managers' : 'library';
    const path = `${biz.id}/${folder}/${Date.now()}-${up.file.name.replace(/[^\w.-]+/g, '_')}`;
    const { error } = await supabase.storage.from('rs-files').upload(path, up.file);
    if (error) { setBusy(false); return app.toast(errMsg(error), 'error'); }
    const { error: e2 } = await supabase.from('rs_documents').insert({ business_id: biz.id, title: up.title.trim(), file_path: path, file_name: up.file.name,
      location_id: up.location_id || null, managers_only: up.managers_only, share_new_hires: up.share_new_hires, requires_ack: up.requires_ack, created_by: app.me?.id || null });
    setBusy(false);
    if (e2) return app.toast(errMsg(e2), 'error');
    setUp(null); load();
  };
  const remove = async (d: Doc) => {
    if (!confirm(`Delete "${d.title}"?`)) return;
    await supabase.storage.from('rs-files').remove([d.file_path]);
    const { error } = await supabase.from('rs_documents').delete().eq('id', d.id);
    if (error) app.toast(errMsg(error), 'error'); else load();
  };
  const ack = async (d: Doc) => {
    if (!app.me) return;
    const { error } = await supabase.from('rs_document_acks').insert({ document_id: d.id, member_id: app.me.id });
    if (error && !/duplicate/i.test(error.message)) app.toast(errMsg(error), 'error'); else load();
  };

  const activeStaff = app.members.filter((m) => m.status === 'active' && m.user_id && m.role !== 'advisor');

  return (
    <>
      <div className="page-head">
        <h1>Documents</h1>
        {app.isManager && <button className="primary" onClick={() => setUp({ title: '', file: null, location_id: '', managers_only: false, share_new_hires: false, requires_ack: false })}>Upload document</button>}
      </div>
      <div className="card flush">
        {docs.length === 0 ? <Empty>No documents yet. Policies, handbooks and how-to guides go here.</Empty> : (
          <div className="list" style={{ padding: '0 14px' }}>
            {docs.map((d) => {
              const mine = acks.some((a) => a.document_id === d.id && a.member_id === app.me?.id);
              const count = acks.filter((a) => a.document_id === d.id).length;
              return (
                <div key={d.id} className="item">
                  <div className="grow">
                    <strong>{d.title}</strong>
                    <div className="muted small">{[d.location_id ? app.locations.find((l) => l.id === d.location_id)?.name : 'All locations', d.managers_only && 'Managers only', d.share_new_hires && 'Shared with new staff', fmtDay(localDate(d.created_at, biz.timezone), 'd MMM yyyy')].filter(Boolean).join(' · ')}</div>
                  </div>
                  <button className="sm" onClick={() => openFile(d.file_path, app.toast)}>Open</button>
                  {d.requires_ack && app.me && (mine ? <span className="badge ok">Read</span> : <button className="sm primary" onClick={() => ack(d)}>I&apos;ve read this</button>)}
                  {d.requires_ack && app.isManager && <span className="muted small nowrap">{count}/{activeStaff.length} read</span>}
                  {app.isManager && <button className="sm ghost" onClick={() => remove(d)}>Delete</button>}
                </div>
              );
            })}
          </div>
        )}
      </div>
      {up && (
        <Modal title="Upload document" onClose={() => setUp(null)} footer={<><button onClick={() => setUp(null)}>Cancel</button><button className="primary" onClick={upload} disabled={busy}>{busy ? 'Uploading…' : 'Upload'}</button></>}>
          <Field label="Title"><input value={up.title} onChange={(e) => setUp({ ...up, title: e.target.value })} placeholder="e.g. Child safe policy" /></Field>
          <Field label="File"><input type="file" onChange={(e) => setUp({ ...up, file: e.target.files?.[0] || null, title: up.title || (e.target.files?.[0]?.name.replace(/\.[^.]+$/, '') ?? '') })} /></Field>
          <Field label="Location"><select value={up.location_id} onChange={(e) => setUp({ ...up, location_id: e.target.value })}><option value="">All locations</option>{app.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></Field>
          <label className="check"><input type="checkbox" checked={up.managers_only} onChange={(e) => setUp({ ...up, managers_only: e.target.checked })} />Managers only</label>
          <label className="check"><input type="checkbox" checked={up.share_new_hires} onChange={(e) => setUp({ ...up, share_new_hires: e.target.checked })} />Include in new staff onboarding</label>
          <label className="check"><input type="checkbox" checked={up.requires_ack} onChange={(e) => setUp({ ...up, requires_ack: e.target.checked })} />Staff must confirm they&apos;ve read it</label>
        </Modal>
      )}
    </>
  );
}

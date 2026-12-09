'use client';
import { useCallback, useEffect, useState } from 'react';
import { Shell } from '@/components/Shell';
import { Empty, Field, Modal } from '@/components/ui';
import { useApp } from '@/lib/app';
import { supabase, errMsg } from '@/lib/supabase';
import { fmtDateTime } from '@/lib/time';
import type { Post } from '@/lib/types';

export default function FeedPage() {
  return <Shell><Feed /></Shell>;
}

function Feed() {
  const app = useApp();
  const biz = app.business!;
  const [posts, setPosts] = useState<Post[]>([]);
  const [reads, setReads] = useState<{ post_id: string; member_id: string }[]>([]);
  const [draft, setDraft] = useState<{ body: string; location_id: string; audience_role: string; requires_ack: boolean; pinned: boolean } | null>(null);
  const [showReaders, setShowReaders] = useState<Post | null>(null);

  const load = useCallback(async () => {
    const { data } = await supabase.from('rs_posts').select('*').eq('business_id', biz.id).order('pinned', { ascending: false }).order('created_at', { ascending: false }).limit(50);
    const list = (data || []) as Post[];
    setPosts(list);
    if (list.length) {
      const { data: r } = await supabase.from('rs_post_reads').select('post_id, member_id').in('post_id', list.map((p) => p.id));
      setReads(r || []);
    }
  }, [biz.id]);
  useEffect(() => { load(); }, [load]);

  const name = (id: string | null) => app.members.find((m) => m.id === id)?.display_name || 'Someone';
  const read = (p: Post) => !!app.me && reads.some((r) => r.post_id === p.id && r.member_id === app.me!.id);

  const ack = async (p: Post) => {
    if (!app.me) return;
    const { error } = await supabase.from('rs_post_reads').insert({ post_id: p.id, member_id: app.me.id });
    if (error && !/duplicate/i.test(error.message)) return app.toast(errMsg(error), 'error');
    load();
  };
  const publish = async () => {
    if (!draft?.body.trim() || !app.me) return;
    const { error } = await supabase.from('rs_posts').insert({
      business_id: biz.id, author_id: app.me.id, body: draft.body.trim(), location_id: draft.location_id || null,
      audience_role: draft.audience_role || null, requires_ack: draft.requires_ack, pinned: draft.pinned,
    });
    if (error) return app.toast(errMsg(error), 'error');
    setDraft(null); app.toast('Posted'); load();
  };
  const remove = async (p: Post) => {
    if (!confirm('Delete this post?')) return;
    const { error } = await supabase.from('rs_posts').delete().eq('id', p.id);
    if (error) app.toast(errMsg(error), 'error'); else load();
  };
  const togglePin = async (p: Post) => {
    const { error } = await supabase.from('rs_posts').update({ pinned: !p.pinned }).eq('id', p.id);
    if (error) app.toast(errMsg(error), 'error'); else load();
  };

  const audienceLabel = (p: Post) => [p.location_id ? app.locations.find((l) => l.id === p.location_id)?.name : 'Everyone', p.audience_role === 'managers' ? 'managers only' : p.audience_role === 'staff' ? 'staff' : ''].filter(Boolean).join(' · ');
  const expected = (p: Post) => app.members.filter((m) => m.status === 'active' && m.user_id && m.id !== p.author_id
    && (!p.location_id || !(app.memberLocations[m.id] || []).length || app.memberLocations[m.id].includes(p.location_id))
    && (p.audience_role !== 'managers' || ['system_admin', 'location_manager', 'supervisor'].includes(m.role)));

  return (
    <>
      <div className="page-head">
        <h1>Newsfeed</h1>
        {app.isManager && app.me && <button className="primary" onClick={() => setDraft({ body: '', location_id: '', audience_role: '', requires_ack: false, pinned: false })}>New post</button>}
      </div>
      <div className="stack" style={{ maxWidth: 720 }}>
        {posts.length === 0 && <div className="card"><Empty>No announcements yet.</Empty></div>}
        {posts.map((p) => {
          const readers = reads.filter((r) => r.post_id === p.id);
          const exp = expected(p);
          return (
            <div key={p.id} className="card" style={p.pinned ? { borderColor: 'var(--accent)' } : undefined}>
              <div className="row" style={{ justifyContent: 'space-between', marginBottom: 6 }}>
                <div><strong>{name(p.author_id)}</strong> <span className="muted small">{fmtDateTime(p.created_at, biz.timezone)} · {audienceLabel(p)}</span></div>
                <div className="row">
                  {p.pinned && <span className="badge accent">Pinned</span>}
                  {p.requires_ack && <span className="badge info">Read confirmation</span>}
                </div>
              </div>
              <div style={{ whiteSpace: 'pre-wrap' }}>{p.body}</div>
              <div className="row" style={{ marginTop: 10 }}>
                {p.requires_ack && app.me && p.author_id !== app.me.id && (read(p) ? <span className="badge ok">You confirmed you read this</span> : <button className="primary sm" onClick={() => ack(p)}>I&apos;ve read this</button>)}
                {app.isManager && p.requires_ack && <button className="sm ghost" onClick={() => setShowReaders(p)}>{readers.length} of {exp.length} confirmed</button>}
                <span className="grow" />
                {(app.isAdmin || p.author_id === app.me?.id) && <>
                  <button className="sm ghost" onClick={() => togglePin(p)}>{p.pinned ? 'Unpin' : 'Pin'}</button>
                  <button className="sm ghost" onClick={() => remove(p)}>Delete</button>
                </>}
              </div>
            </div>
          );
        })}
      </div>

      {draft && (
        <Modal title="New post" onClose={() => setDraft(null)} footer={<><button onClick={() => setDraft(null)}>Cancel</button><button className="primary" onClick={publish} disabled={!draft.body.trim()}>Post</button></>}>
          <Field label="Message"><textarea rows={5} value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} placeholder="e.g. Grading this Saturday: all instructors please arrive by 8:30am." /></Field>
          <div className="grid2">
            <Field label="Location">
              <select value={draft.location_id} onChange={(e) => setDraft({ ...draft, location_id: e.target.value })}>
                <option value="">All locations</option>
                {app.locations.filter((l) => !l.archived).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
              </select>
            </Field>
            <Field label="Who">
              <select value={draft.audience_role} onChange={(e) => setDraft({ ...draft, audience_role: e.target.value })}>
                <option value="">Everyone</option><option value="staff">Staff</option><option value="managers">Managers only</option>
              </select>
            </Field>
          </div>
          <label className="check"><input type="checkbox" checked={draft.requires_ack} onChange={(e) => setDraft({ ...draft, requires_ack: e.target.checked })} />Ask people to confirm they&apos;ve read it (sends a notification)</label>
          <label className="check"><input type="checkbox" checked={draft.pinned} onChange={(e) => setDraft({ ...draft, pinned: e.target.checked })} />Pin to the top</label>
        </Modal>
      )}
      {showReaders && (
        <Modal title="Read confirmations" onClose={() => setShowReaders(null)}>
          <div className="list">
            {expected(showReaders).map((m) => {
              const r = reads.some((x) => x.post_id === showReaders.id && x.member_id === m.id);
              return <div key={m.id} className="item"><div className="grow">{m.display_name}</div>{r ? <span className="badge ok">Read</span> : <span className="badge">Not yet</span>}</div>;
            })}
          </div>
        </Modal>
      )}
    </>
  );
}

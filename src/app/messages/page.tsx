'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Shell } from '@/components/Shell';
import { Empty, Field, Modal } from '@/components/ui';
import { useApp } from '@/lib/app';
import { supabase, errMsg } from '@/lib/supabase';
import { fmtDateTime } from '@/lib/time';

type Channel = { id: string; kind: 'group' | 'direct' | 'location' | 'today'; name: string | null; location_id: string | null; created_at: string };
type Msg = { id: string; channel_id: string; author_id: string | null; body: string; created_at: string };

export default function MessagesPage() {
  return <Shell><Messages /></Shell>;
}

function Messages() {
  const app = useApp();
  const biz = app.business!;
  const me = app.me;
  const [channels, setChannels] = useState<Channel[]>([]);
  const [members, setMembers] = useState<{ channel_id: string; member_id: string; last_read_at: string }[]>([]);
  const [latest, setLatest] = useState<Record<string, string>>({});
  const [active, setActive] = useState<string | null>(null);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState('');
  const [newChat, setNewChat] = useState<{ mode: 'direct' | 'group'; name: string; picks: string[] } | null>(null);
  const bottom = useRef<HTMLDivElement>(null);

  const loadChannels = useCallback(async () => {
    await supabase.rpc('rs_ensure_channels', { p_business: biz.id });
    const [c, m] = await Promise.all([
      supabase.from('rs_channels').select('*').eq('business_id', biz.id),
      supabase.from('rs_channel_members').select('channel_id, member_id, last_read_at'),
    ]);
    const list = (c.data || []) as Channel[];
    setChannels(list);
    setMembers(m.data || []);
    if (list.length) {
      const { data } = await supabase.from('rs_messages').select('channel_id, created_at').in('channel_id', list.map((x) => x.id)).order('created_at', { ascending: false }).limit(500);
      const l: Record<string, string> = {};
      for (const r of (data || []) as { channel_id: string; created_at: string }[]) if (!l[r.channel_id]) l[r.channel_id] = r.created_at;
      setLatest(l);
    }
  }, [biz.id]);
  useEffect(() => { loadChannels(); }, [loadChannels]);
  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    const c = sp.get('c'), dm = sp.get('dm');
    if (c) setActive(c);
    else if (dm) supabase.rpc('rs_start_direct', { p_other: dm }).then(({ data }) => { if (data) { setActive(data as string); loadChannels(); } });
    else if (sp.get('new')) setNewChat({ mode: 'direct', name: '', picks: [] });
  }, [loadChannels]);

  const loadMsgs = useCallback(async (cid: string) => {
    const { data } = await supabase.from('rs_messages').select('*').eq('channel_id', cid).order('created_at', { ascending: false }).limit(200);
    setMsgs(((data || []) as Msg[]).reverse());
    await supabase.rpc('rs_mark_read', { p_channel: cid });
    setTimeout(() => bottom.current?.scrollIntoView(), 50);
  }, []);
  useEffect(() => { if (active) loadMsgs(active); }, [active, loadMsgs]);

  useEffect(() => {
    const ch = supabase.channel(`rs-msg-${biz.id}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'rs_messages', filter: `business_id=eq.${biz.id}` }, (p) => {
        const m = p.new as Msg;
        setLatest((l) => ({ ...l, [m.channel_id]: m.created_at }));
        if (m.channel_id === active) {
          setMsgs((x) => (x.some((y) => y.id === m.id) ? x : [...x, m]));
          supabase.rpc('rs_mark_read', { p_channel: m.channel_id });
          setTimeout(() => bottom.current?.scrollIntoView({ behavior: 'smooth' }), 50);
        }
      }).subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [biz.id, active]);

  if (!me) return <div className="card">You need a staff profile in {biz.name} to use messages.</div>;

  const name = (id: string | null) => app.members.find((m) => m.id === id)?.display_name || 'Someone';
  const title = (c: Channel) => {
    if (c.kind === 'direct') return name(members.find((m) => m.channel_id === c.id && m.member_id !== me.id)?.member_id || null);
    return c.name || 'Group';
  };
  const unread = (c: Channel) => {
    const lr = members.find((m) => m.channel_id === c.id && m.member_id === me.id)?.last_read_at;
    return !!latest[c.id] && (!lr || latest[c.id] > lr) && c.id !== active;
  };
  const order = { today: 0, location: 1, group: 2, direct: 3 };
  const sorted = [...channels].sort((a, b) => (latest[b.id] || '').localeCompare(latest[a.id] || '') || order[a.kind] - order[b.kind]);

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim() || !active) return;
    const body = text.trim();
    setText('');
    const { data, error } = await supabase.from('rs_messages').insert({ channel_id: active, business_id: biz.id, author_id: me.id, body }).select().single();
    if (error) { app.toast(errMsg(error), 'error'); setText(body); return; }
    setMsgs((x) => (x.some((y) => y.id === data.id) ? x : [...x, data as Msg]));
    setTimeout(() => bottom.current?.scrollIntoView({ behavior: 'smooth' }), 50);
  };

  const start = async () => {
    if (!newChat) return;
    let cid: string | null = null;
    if (newChat.mode === 'direct') {
      if (!newChat.picks[0]) return;
      const { data, error } = await supabase.rpc('rs_start_direct', { p_other: newChat.picks[0] });
      if (error) return app.toast(errMsg(error), 'error');
      cid = data as string;
    } else {
      const { data, error } = await supabase.rpc('rs_create_group', { p_business: biz.id, p_name: newChat.name, p_members: newChat.picks });
      if (error) return app.toast(errMsg(error), 'error');
      cid = data as string;
    }
    setNewChat(null); await loadChannels(); setActive(cid);
  };

  const activeCh = channels.find((c) => c.id === active);
  const others = app.members.filter((m) => m.id !== me.id && m.status === 'active' && m.user_id);

  return (
    <>
      <div className="page-head">
        <h1>Messages</h1>
        <div className="row">
          <button onClick={() => setNewChat({ mode: 'direct', name: '', picks: [] })}>New message</button>
          <button onClick={() => setNewChat({ mode: 'group', name: '', picks: [] })}>New group</button>
        </div>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: active ? 'minmax(0, 260px) 1fr' : '1fr', gap: 12 }} className="msg-grid">
        <div className={`card flush ${active ? 'hide-mobile' : ''}`}>
          {sorted.length === 0 && <Empty>No conversations yet.</Empty>}
          {sorted.map((c) => (
            <div key={c.id} onClick={() => setActive(c.id)} style={{ padding: '11px 14px', borderBottom: '1px solid var(--line-2)', cursor: 'pointer', background: c.id === active ? 'var(--line-2)' : undefined, display: 'flex', alignItems: 'center', gap: 8 }}>
              <div className="grow">
                <div style={{ fontWeight: unread(c) ? 700 : 500 }}>{title(c)}</div>
                <div className="muted small">{c.kind === 'today' ? 'Everyone rostered today' : c.kind === 'location' ? 'Location team' : c.kind === 'group' ? 'Group' : 'Direct message'}</div>
              </div>
              {unread(c) && <span className="dot" style={{ background: 'var(--accent)', borderRadius: 99 }} />}
            </div>
          ))}
        </div>
        {active && activeCh && (
          <div className="card flush" style={{ display: 'flex', flexDirection: 'column', height: 'calc(100vh - 170px)', minHeight: 360 }}>
            <div className="row" style={{ padding: '10px 14px', borderBottom: '1px solid var(--line)' }}>
              <button className="sm show-mobile" onClick={() => setActive(null)}>Back</button>
              <strong>{title(activeCh)}</strong>
            </div>
            <div style={{ flex: 1, overflowY: 'auto', padding: 14, display: 'flex', flexDirection: 'column', gap: 8 }}>
              {msgs.length === 0 && <Empty>No messages yet. Say hello.</Empty>}
              {msgs.map((m) => {
                const mine = m.author_id === me.id;
                return (
                  <div key={m.id} style={{ alignSelf: mine ? 'flex-end' : 'flex-start', maxWidth: '78%' }}>
                    {!mine && activeCh.kind !== 'direct' && <div className="muted small">{name(m.author_id)}</div>}
                    <div style={{ background: mine ? 'var(--accent)' : 'var(--panel-2)', color: mine ? '#fff' : 'var(--ink)', padding: '8px 12px', borderRadius: 12, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{m.body}</div>
                    <div className="muted" style={{ fontSize: 10, textAlign: mine ? 'right' : 'left' }}>{fmtDateTime(m.created_at, biz.timezone)}</div>
                  </div>
                );
              })}
              <div ref={bottom} />
            </div>
            <form onSubmit={send} className="row" style={{ padding: 10, borderTop: '1px solid var(--line)', flexWrap: 'nowrap' }}>
              <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Write a message" maxLength={4000} />
              <button className="primary" disabled={!text.trim()}>Send</button>
            </form>
          </div>
        )}
      </div>

      {newChat && (
        <Modal title={newChat.mode === 'direct' ? 'New message' : 'New group'} onClose={() => setNewChat(null)}
          footer={<><button onClick={() => setNewChat(null)}>Cancel</button><button className="primary" onClick={start} disabled={!newChat.picks.length || (newChat.mode === 'group' && !newChat.name.trim())}>Start</button></>}>
          {newChat.mode === 'group' && <Field label="Group name"><input value={newChat.name} onChange={(e) => setNewChat({ ...newChat, name: e.target.value })} placeholder="e.g. Grading team" /></Field>}
          <div className="list" style={{ maxHeight: 340, overflowY: 'auto' }}>
            {others.map((m) => (
              <label key={m.id} className="item check" style={{ cursor: 'pointer' }}>
                <input type={newChat.mode === 'direct' ? 'radio' : 'checkbox'} name="pick" checked={newChat.picks.includes(m.id)}
                  onChange={() => setNewChat({ ...newChat, picks: newChat.mode === 'direct' ? [m.id] : newChat.picks.includes(m.id) ? newChat.picks.filter((x) => x !== m.id) : [...newChat.picks, m.id] })} />
                {m.display_name} <span className="muted small">{m.job_title}</span>
              </label>
            ))}
          </div>
        </Modal>
      )}
    </>
  );
}

'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Shell, initials } from '@/components/Shell';
import { Empty } from '@/components/ui';
import { IChevron, IPlus, ISearch } from '@/components/Icons';
import { useApp } from '@/lib/app';
import { supabase } from '@/lib/supabase';
import { fmtDay, localDate, today } from '@/lib/time';
import type { Post } from '@/lib/types';

type Channel = { id: string; kind: 'group' | 'direct' | 'location' | 'today'; name: string | null };
type Filter = 'all' | 'unread' | 'direct' | 'group';

export default function TeamPage() {
  return <Shell><Team /></Shell>;
}

function Team() {
  const app = useApp();
  const biz = app.business!;
  const me = app.me;
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [post, setPost] = useState<Post | null>(null);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [members, setMembers] = useState<{ channel_id: string; member_id: string; last_read_at: string }[]>([]);
  const [last, setLast] = useState<Record<string, { body: string; created_at: string; author_id: string | null }>>({});

  const load = useCallback(async () => {
    await supabase.rpc('rs_ensure_channels', { p_business: biz.id });
    const [p, c, m] = await Promise.all([
      supabase.from('rs_posts').select('*').eq('business_id', biz.id).order('pinned', { ascending: false }).order('created_at', { ascending: false }).limit(1),
      supabase.from('rs_channels').select('id, kind, name').eq('business_id', biz.id),
      supabase.from('rs_channel_members').select('channel_id, member_id, last_read_at'),
    ]);
    setPost(((p.data || []) as Post[])[0] || null);
    const list = (c.data || []) as Channel[];
    setChannels(list); setMembers(m.data || []);
    if (list.length) {
      const { data } = await supabase.from('rs_messages').select('channel_id, body, created_at, author_id').in('channel_id', list.map((x) => x.id)).order('created_at', { ascending: false }).limit(400);
      const l: Record<string, { body: string; created_at: string; author_id: string | null }> = {};
      for (const r of (data || []) as { channel_id: string; body: string; created_at: string; author_id: string | null }[]) if (!l[r.channel_id]) l[r.channel_id] = r;
      setLast(l);
    }
  }, [biz.id]);
  useEffect(() => { load(); }, [load]);

  const name = (id: string | null) => app.members.find((m) => m.id === id)?.display_name || 'Someone';
  const title = (c: Channel) => c.kind === 'direct' ? name(members.find((m) => m.channel_id === c.id && m.member_id !== me?.id)?.member_id || null) : (c.name || 'Group');
  const unread = (c: Channel) => {
    const lr = members.find((m) => m.channel_id === c.id && m.member_id === me?.id)?.last_read_at;
    return !!last[c.id] && (!lr || last[c.id].created_at > lr) && last[c.id].author_id !== me?.id;
  };
  const shown = useMemo(() => channels
    .filter((c) => filter === 'all' || (filter === 'unread' ? unread(c) : filter === 'direct' ? c.kind === 'direct' : c.kind !== 'direct'))
    .filter((c) => !q || title(c).toLowerCase().includes(q.toLowerCase()) || (last[c.id]?.body || '').toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => (last[b.id]?.created_at || '').localeCompare(last[a.id]?.created_at || '')),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [channels, filter, q, last, members]);
  const people = q ? app.members.filter((m) => m.status !== 'archived' && m.display_name.toLowerCase().includes(q.toLowerCase())).slice(0, 6) : [];
  const when = (iso: string) => localDate(iso, biz.timezone) === today(biz.timezone) ? new Date(iso).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit', timeZone: biz.timezone }) : fmtDay(localDate(iso, biz.timezone), 'd/M/yyyy');

  return (
    <div style={{ maxWidth: 760 }}>
      <div className="page-head">
        <h1>Team</h1>
        {me && <Link href="/messages/?new=1" className="btn icon" aria-label="New message" style={{ width: 40, height: 40, padding: 0 }}><IPlus width={20} height={20} /></Link>}
      </div>
      <div className="search" style={{ marginBottom: 16 }}><ISearch /><input placeholder="Search people, messages, and posts" value={q} onChange={(e) => setQ(e.target.value)} /></div>

      {people.length > 0 && (
        <div className="card" style={{ marginBottom: 14 }}>
          <h2>People</h2>
          {people.map((m) => (
            <Link key={m.id} href={me && m.id !== me.id ? `/messages/?dm=${m.id}` : '/team/'} className="linkrow"><span className="avatar">{initials(m.display_name)}</span>{m.display_name}<span className="muted small">{m.job_title}</span><IChevron className="chev" /></Link>
          ))}
        </div>
      )}

      <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}><h2 style={{ margin: 0 }}>News feed</h2><Link href="/feed/" style={{ fontWeight: 600 }}>See all</Link></div>
      <Link href="/feed/" className="card" style={{ display: 'block', color: 'inherit', marginBottom: 22 }}>
        {post ? (
          <div className="row" style={{ alignItems: 'flex-start', flexWrap: 'nowrap' }}>
            <span className="avatar">{initials(name(post.author_id))}</span>
            <div className="grow" style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{post.body}</div>
          </div>
        ) : <span className="muted">No posts yet.</span>}
      </Link>

      <h2>Messages</h2>
      <div className="chips" style={{ marginBottom: 12 }}>
        {(['all', 'unread', 'direct', 'group'] as Filter[]).map((f) => (
          <button key={f} className={filter === f ? 'on' : ''} onClick={() => setFilter(f)}>{{ all: 'All', unread: 'Unread', direct: 'DM', group: 'Groups' }[f]}</button>
        ))}
      </div>
      <div className="card flush">
        {shown.length === 0 && <Empty>{filter === 'unread' ? 'You’re all caught up.' : 'No conversations yet.'}</Empty>}
        {shown.map((c) => (
          <Link key={c.id} href={`/messages/?c=${c.id}`} className="row" style={{ padding: '12px 16px', borderBottom: '1px solid var(--line-2)', color: 'inherit', flexWrap: 'nowrap' }}>
            <span className="avatar lg">{c.kind === 'direct' ? initials(title(c)) : initials(title(c).replace(/team$/i, ''))}</span>
            <div className="grow">
              <div className="row" style={{ flexWrap: 'nowrap' }}>
                <strong className="grow" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: unread(c) ? 750 : 600 }}>{title(c)}</strong>
                {c.kind === 'location' && <span className="muted small">(Location)</span>}
                {last[c.id] && <span className="muted small nowrap">{when(last[c.id].created_at)}</span>}
              </div>
              <div className="muted small" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{last[c.id] ? `${last[c.id].author_id === me?.id ? 'You' : name(last[c.id].author_id)}: ${last[c.id].body}` : c.kind === 'today' ? 'Everyone rostered on today' : 'No messages yet'}</div>
            </div>
            {unread(c) && <span style={{ width: 10, height: 10, borderRadius: 99, background: 'var(--accent)', flex: 'none' }} />}
          </Link>
        ))}
      </div>
    </div>
  );
}

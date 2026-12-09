'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Shell } from '@/components/Shell';
import { Field, Modal, Stat } from '@/components/ui';
import { DateNav } from '@/components/LocationPill';
import { initials } from '@/components/Shell';
import { ISearch } from '@/components/Icons';
import { useApp } from '@/lib/app';
import { supabase, errMsg } from '@/lib/supabase';
import { addDays, fmtDay, fmtHours, fmtMoney, fmtTime, localDate, localTime, paidHours, range, startOfWeek, today, zoned } from '@/lib/time';
import { blocksFor, shiftWarnings } from '@/lib/roster';
import type { Area, Availability, LeaveRequest, Shift } from '@/lib/types';

type GroupBy = 'week' | 'area' | 'staff';
type Editing = {
  id?: string; date: string; start: string; end: string; break_minutes: number; area_id: string;
  member_id: string | null; notes: string; until_required: boolean; published: boolean; inProgress: boolean;
};

export default function RosterPage() {
  return <Shell need="office"><Roster /></Shell>;
}

function Roster() {
  const app = useApp();
  const biz = app.business!;
  const tz = biz.timezone;
  const [days, setDays] = useState<1 | 7 | 14>(7);
  const [start, setStart] = useState(() => startOfWeek(today(tz), biz.week_start));
  const [groupBy, setGroupByState] = useState<GroupBy>(() => { try { return (localStorage.getItem('matside-roster-view') as GroupBy) || 'week'; } catch { return 'week'; } });
  const setGroupBy = (g: GroupBy) => { setGroupByState(g); try { localStorage.setItem('matside-roster-view', g); } catch { /* ignore */ } };
  const [staffQ, setStaffQ] = useState('');
  const [pendingLeave, setPendingLeave] = useState(0);
  const locFilter = app.locationId;
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [dropKey, setDropKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [leave, setLeave] = useState<LeaveRequest[]>([]);
  const [avail, setAvail] = useState<Availability[]>([]);
  const [leaveNames, setLeaveNames] = useState<Record<string, string>>({});
  const [qualTypes, setQualTypes] = useState<{ id: string; name: string; expires: boolean; required_area_ids: string[] }[]>([]);
  const [memberQuals, setMemberQuals] = useState<{ member_id: string; type_id: string; expires_on: string | null }[]>([]);

  const dates = useMemo(() => range(start, days), [start, days]);
  const fromIso = zoned(start, '00:00', tz);
  const toIso = zoned(addDays(start, days), '00:00', tz);
  const weekStartIso = zoned(startOfWeek(start, biz.week_start), '00:00', tz);
  const weekEndIso = zoned(addDays(startOfWeek(start, biz.week_start), 7), '00:00', tz);

  const visibleLocations = app.locations.filter((l) => !l.archived && (app.isAdmin || app.role === 'advisor' || app.managedLocationIds.includes(l.id)));
  const locs = visibleLocations.filter((l) => !locFilter || l.id === locFilter);
  const areasFor = (locId: string) => app.areas.filter((a) => a.location_id === locId && !a.archived);
  const canEditArea = (areaId: string) => app.managedAreaIds.includes(areaId);
  const editableAreas = app.areas.filter((a) => !a.archived && canEditArea(a.id) && (!locFilter || a.location_id === locFilter));


  const load = useCallback(async () => {
    setLoading(true);
    // Load a little either side so rest-gap warnings work at the edges
    const { data, error } = await supabase.from('rs_shifts').select('*').eq('business_id', biz.id)
      .gte('start_at', new Date(new Date(fromIso).getTime() - 2 * 864e5).toISOString())
      .lt('start_at', new Date(new Date(toIso).getTime() + 864e5).toISOString())
      .order('start_at');
    if (error) app.toast(errMsg(error), 'error');
    setShifts((data || []) as Shift[]);
    setLoading(false);
    const [l, a, t, qt, mq] = await Promise.all([
      supabase.from('rs_leave_requests').select('*').eq('business_id', biz.id).eq('status', 'approved').lte('start_date', addDays(start, days)).gte('end_date', addDays(start, -1)),
      supabase.from('rs_availability').select('*').eq('business_id', biz.id),
      supabase.from('rs_leave_types').select('id, name').eq('business_id', biz.id),
      supabase.from('rs_qual_types').select('id, name, expires, required_area_ids').eq('business_id', biz.id).eq('archived', false),
      supabase.from('rs_member_quals').select('member_id, type_id, expires_on').eq('business_id', biz.id),
    ]);
    const pl = await supabase.from('rs_leave_requests').select('id', { count: 'exact', head: true }).eq('business_id', biz.id).eq('status', 'pending').lte('start_date', addDays(start, days)).gte('end_date', start);
    setPendingLeave(pl.count || 0);
    setQualTypes(qt.data || []);
    setMemberQuals(mq.data || []);
    setLeave((l.data || []) as LeaveRequest[]);
    setAvail((a.data || []) as Availability[]);
    setLeaveNames(Object.fromEntries((t.data || []).map((x: { id: string; name: string }) => [x.id, x.name.toLowerCase()])));
  }, [biz.id, fromIso, toIso, app, start, days]);
  useEffect(() => { load(); }, [load]);

  // Award-aware cost per shift (weekly overtime counted across each person's shifts)
  const shiftPay = useMemo(() => {
    const out = new Map<string, number>();
    if (!app.canSeePay) return out;
    const byMember = new Map<string, Shift[]>();
    for (const s of shifts) if (s.member_id) (byMember.get(s.member_id) || byMember.set(s.member_id, []).get(s.member_id)!).push(s);
    for (const [mid, list] of byMember) {
      const res = app.payBlocks(mid, list.map((s) => ({ id: s.id, start: s.start_at, end: s.end_at, break_minutes: s.break_minutes })));
      for (const [id, r] of res) out.set(id, r.amount);
    }
    return out;
  }, [shifts, app]);
  const shiftCost = (s: { id?: string; member_id: string | null }) => (s.id ? shiftPay.get(s.id) || 0 : 0);

  const inRange = shifts.filter((s) => s.start_at >= fromIso && s.start_at < toIso && (!locFilter || s.location_id === locFilter));
  const unpublished = inRange.filter((s) => s.has_unpublished_changes && canEditArea(s.area_id));
  const totalHours = inRange.reduce((h, s) => h + paidHours(s.start_at, s.end_at, s.break_minutes), 0);
  const totalCost = inRange.reduce((c, s) => c + shiftCost(s), 0);
  const openCount = inRange.filter((s) => !s.member_id).length;

  const memberName = (id: string | null) => (id ? app.members.find((m) => m.id === id)?.display_name || 'Unknown' : 'Open shift');
  const areaById = (id: string) => app.areas.find((a) => a.id === id);

  const rosterMembers = app.members.filter((m) => m.status !== 'archived' && m.role !== 'advisor' && (
    !locFilter || (app.memberLocations[m.id] || []).includes(locFilter) || !(app.memberLocations[m.id] || []).length
    || inRange.some((s) => s.member_id === m.id)));

  const missingQuals = (memberId: string | null, areaId: string, date: string) => memberId ? qualTypes
    .filter((q) => q.required_area_ids.includes(areaId) && !memberQuals.some((m) => m.member_id === memberId && m.type_id === q.id && (!q.expires || !m.expires_on || m.expires_on >= date)))
    .map((q) => q.name) : [];
  const blocks = (memberId: string | null, date: string) => (memberId ? blocksFor(memberId, date, tz, leave, avail, leaveNames) : []);
  const warningsFor = (s: Shift) => {
    const w = shiftWarnings(s, shifts, {
      member: app.members.find((m) => m.id === s.member_id), memberLocationIds: s.member_id ? app.memberLocations[s.member_id] : [],
      weekStartIso, weekEndIso, locationId: s.location_id, blocks: blocks(s.member_id, localDate(s.start_at, tz)),
    });
    const mq = missingQuals(s.member_id, s.area_id, localDate(s.start_at, tz));
    return mq.length ? [...w, `Missing or expired: ${mq.join(', ')}`] : w;
  };

  // ---------- editing ----------
  const openNew = (date: string, opts: { area_id?: string; member_id?: string | null }) => {
    const area_id = opts.area_id || editableAreas[0]?.id;
    if (!area_id) { app.toast('Add an area in Settings first', 'error'); return; }
    if (!canEditArea(area_id)) return;
    setEditing({ date, start: '16:00', end: '20:00', break_minutes: 0, area_id, member_id: opts.member_id ?? null, notes: '', until_required: false, published: false, inProgress: false });
  };
  const openEdit = (s: Shift) => {
    const now = new Date().toISOString();
    setEditing({
      id: s.id, date: localDate(s.start_at, tz), start: localTime(s.start_at, tz), end: localTime(s.end_at, tz),
      break_minutes: s.break_minutes, area_id: s.area_id, member_id: s.member_id, notes: s.notes || '',
      until_required: s.until_required, published: !!s.published_at, inProgress: s.start_at <= now && s.end_at > now,
    });
  };
  const toTimes = (e: Editing) => {
    const startIso = zoned(e.date, e.start, tz);
    let endIso = zoned(e.date, e.end, tz);
    if (endIso <= startIso) endIso = zoned(addDays(e.date, 1), e.end, tz); // overnight
    return { start_at: startIso, end_at: endIso };
  };
  const save = async (andPublish = false) => {
    if (!editing) return;
    setBusy(true);
    const row = {
      business_id: biz.id, area_id: editing.area_id, location_id: areaById(editing.area_id)!.location_id,
      member_id: editing.member_id, break_minutes: editing.break_minutes || 0, notes: editing.notes.trim() || null,
      until_required: editing.until_required, ...toTimes(editing),
    };
    const { data: saved, error } = editing.id
      ? await supabase.from('rs_shifts').update(row).eq('id', editing.id).select('id').single()
      : await supabase.from('rs_shifts').insert(row).select('id').single();
    if (error) { setBusy(false); return app.toast(errMsg(error), 'error'); }
    if (andPublish && saved) {
      const p = await supabase.rpc('rs_publish_shift', { p_shift: saved.id });
      if (p.error) { setBusy(false); return app.toast(errMsg(p.error), 'error'); }
      app.toast(editing.member_id ? `Published. ${memberName(editing.member_id)} has been told.` : 'Published');
    }
    setBusy(false);
    setEditing(null);
    load();
  };
  /** Publish one shift straight from the roster */
  const publishOne = async (id: string) => {
    const { error } = await supabase.rpc('rs_publish_shift', { p_shift: id });
    if (error) return app.toast(errMsg(error), 'error');
    app.toast('Published'); load();
  };
  const remove = async () => {
    if (!editing?.id) return;
    if (editing.published && !confirm('This shift has been published. Delete it anyway?')) return;
    const { error } = await supabase.from('rs_shifts').delete().eq('id', editing.id);
    if (error) return app.toast(errMsg(error), 'error');
    setEditing(null); load();
  };
  const offer = async () => {
    if (!editing?.id) return;
    const s = shifts.find((x) => x.id === editing.id);
    if (!s) return;
    const candidates = app.members.filter((m) => m.status === 'active' && m.user_id && m.role !== 'advisor'
      && (!(app.memberLocations[m.id] || []).length || app.memberLocations[m.id].includes(s.location_id)));
    if (!confirm(`Offer this shift to eligible staff at this location? The first to accept gets it.`)) return;
    const { data, error } = await supabase.rpc('rs_offer_shift', { p_shift: s.id, p_members: candidates.map((m) => m.id) });
    if (error) return app.toast(errMsg(error), 'error');
    app.toast(`Offered to ${data} staff member${data === 1 ? '' : 's'}`); setEditing(null); load();
  };
  const endNow = async () => {
    if (!editing?.id) return;
    const { error } = await supabase.rpc('rs_end_shift_now', { p_shift: editing.id });
    if (error) return app.toast(errMsg(error), 'error');
    app.toast('Shift ended'); setEditing(null); load();
  };

  // ---------- drag and drop ----------
  const onDrop = async (shiftId: string, date: string, target: { area_id?: string; member_id?: string | null }) => {
    setDropKey(null);
    const s = shifts.find((x) => x.id === shiftId);
    if (!s || !canEditArea(s.area_id)) return;
    const area_id = target.area_id ?? s.area_id;
    if (!canEditArea(area_id)) return app.toast("You can't roster that area", 'error');
    const dur = new Date(s.end_at).getTime() - new Date(s.start_at).getTime();
    const startIso = zoned(date, localTime(s.start_at, tz), tz);
    const patch = {
      area_id, location_id: areaById(area_id)!.location_id,
      member_id: target.member_id !== undefined ? target.member_id : s.member_id,
      start_at: startIso, end_at: new Date(new Date(startIso).getTime() + dur).toISOString(),
    };
    setShifts((list) => list.map((x) => (x.id === s.id ? { ...x, ...patch } : x)));
    const { error } = await supabase.from('rs_shifts').update(patch).eq('id', s.id);
    if (error) app.toast(errMsg(error), 'error');
    load();
  };

  // ---------- bulk actions ----------
  const publish = async () => {
    setBusy(true);
    const { data, error } = await supabase.rpc('rs_publish', { p_business: biz.id, p_from: fromIso, p_to: toIso, p_location: locFilter || null });
    setBusy(false);
    if (error) return app.toast(errMsg(error), 'error');
    app.toast(`Published ${data} shift${data === 1 ? '' : 's'}. Staff have been notified.`);
    load();
  };
  const autofill = async () => {
    const open = inRange.filter((s) => !s.member_id && canEditArea(s.area_id));
    if (!open.length) return app.toast('No open shifts to fill in this view');
    if (!confirm(`Fill ${open.length} open shift${open.length === 1 ? '' : 's'} automatically? Matside picks eligible staff who are available, not on leave, qualified and under 38 hours, preferring people who asked for those times, then fewer hours, then lower cost.`)) return;
    setBusy(true);
    const { data, error } = await supabase.rpc('rs_autofill', { p_business: biz.id, p_from: fromIso, p_to: toIso, p_location: locFilter || null });
    setBusy(false);
    if (error) return app.toast(errMsg(error), 'error');
    app.toast(`Filled ${data} of ${open.length}. Review, then publish.`); load();
  };
  const copyPrevious = async () => {
    const prevFrom = zoned(addDays(start, -days), '00:00', tz);
    const { data, error } = await supabase.from('rs_shifts').select('*').eq('business_id', biz.id).gte('start_at', prevFrom).lt('start_at', fromIso);
    if (error) return app.toast(errMsg(error), 'error');
    const src = ((data || []) as Shift[]).filter((s) => canEditArea(s.area_id) && (!locFilter || s.location_id === locFilter));
    if (!src.length) return app.toast('Nothing to copy from the previous period', 'error');
    const existing = new Set(inRange.map((s) => `${s.member_id}|${s.area_id}|${s.start_at}`));
    const rows = src.map((s) => {
      const st = zoned(addDays(localDate(s.start_at, tz), days), localTime(s.start_at, tz), tz);
      const dur = new Date(s.end_at).getTime() - new Date(s.start_at).getTime();
      return {
        business_id: biz.id, location_id: s.location_id, area_id: s.area_id, member_id: s.member_id,
        start_at: st, end_at: new Date(new Date(st).getTime() + dur).toISOString(),
        break_minutes: s.break_minutes, notes: s.notes, until_required: s.until_required,
      };
    }).filter((r) => !existing.has(`${r.member_id}|${r.area_id}|${r.start_at}`));
    if (!rows.length) return app.toast('Those shifts are already here');
    if (!confirm(`Copy ${rows.length} shift${rows.length === 1 ? '' : 's'} from the previous period as drafts?`)) return;
    const { error: ie } = await supabase.from('rs_shifts').insert(rows);
    if (ie) return app.toast(errMsg(ie), 'error');
    app.toast(`Copied ${rows.length} shifts`); load();
  };

  // ---------- rendering ----------
  const cellShifts = (date: string, f: (s: Shift) => boolean) =>
    inRange.filter((s) => localDate(s.start_at, tz) === date && f(s)).sort((a, b) => a.start_at.localeCompare(b.start_at));

  const shiftCard = (s: Shift, showArea: boolean) => {
    const a = areaById(s.area_id);
    const editable = canEditArea(s.area_id);
    return (
      <div key={s.id} className={`shift ${s.published_at ? '' : 'draft'} ${s.member_id ? '' : 'open'}`} style={{ ['--c' as string]: a?.colour }}
        draggable={editable} onDragStart={(e) => { e.dataTransfer.setData('text/plain', s.id); e.dataTransfer.effectAllowed = 'move'; }}
        onClick={(e) => { e.stopPropagation(); if (editable) openEdit(s); }}>
        <div className="tm">{fmtTime(s.start_at, tz)} – {s.until_required ? 'until required' : fmtTime(s.end_at, tz)}</div>
        <div className="who">{showArea ? a?.name : memberName(s.member_id)}</div>
        <div className="flags">
          {!s.published_at && <span className="flag d">Draft</span>}
          {s.published_at && s.has_unpublished_changes && <span className="flag d">Changed</span>}
          {s.published_at && !s.has_unpublished_changes && s.member_id && s.confirmed_at && <span className="flag">Seen</span>}
        </div>
      </div>
    );
  };

  const cell = ({ date, k, match, target, showArea, defaultArea }: {
    date: string; k: string; match: (s: Shift) => boolean; target: { area_id?: string; member_id?: string | null }; showArea: boolean; defaultArea?: string;
  }) => {
    const list = cellShifts(date, match);
    const editable = target.area_id ? canEditArea(target.area_id) : editableAreas.length > 0;
    return (
      <div key={k} className={`cell ${dropKey === k ? 'drop' : ''} ${editable ? '' : 'ro'}`}
        onClick={() => editable && openNew(date, { area_id: target.area_id || defaultArea, member_id: target.member_id })}
        onDragOver={(e) => { if (editable) { e.preventDefault(); setDropKey(k); } }}
        onDragLeave={() => setDropKey((x) => (x === k ? null : x))}
        onDrop={(e) => { e.preventDefault(); const id = e.dataTransfer.getData('text/plain'); if (id) onDrop(id, date, target); }}>
        {target.member_id && blocks(target.member_id, date).map((b, i) => (
          <div key={i} className="small" style={{ background: b.kind === 'leave' ? 'var(--warn-soft)' : 'var(--line-2)', color: b.kind === 'leave' ? 'var(--warn)' : 'var(--ink-2)', borderRadius: 4, padding: '2px 6px', fontSize: 11 }}>{b.label}</div>
        ))}
        {list.map((s) => shiftCard(s, showArea))}
        {editable && <div className="add">+ Add</div>}
      </div>
    );
  };

  const todayStr = today(tz);
  const cols = `minmax(150px, 190px) repeat(${days}, minmax(${days === 1 ? 260 : 130}px, 1fr))`;
  const dayTotals = dates.map((d) => {
    const l = inRange.filter((s) => localDate(s.start_at, tz) === d);
    return { h: l.reduce((h, s) => h + paidHours(s.start_at, s.end_at, s.break_minutes), 0), c: l.reduce((c, s) => c + shiftCost(s), 0) };
  });
  const periodLabel = days === 1 ? fmtDay(start, 'EEEE d MMMM yyyy') : `${fmtDay(start, 'd MMM')} – ${fmtDay(addDays(start, days - 1), 'd MMM yyyy')}`;
  const firstAreaOfLoc = (locId?: string) => editableAreas.find((a) => !locId || a.location_id === locId)?.id;

  // ---------- Deputy-style week: one column per day, every shift stacked by start time ----------
  const nowIso = new Date().toISOString();
  const weekStats = (() => {
    let unavailable = 0;
    for (const m of rosterMembers) for (const d of dates) if (blocks(m.id, d).some((b) => b.kind !== 'leave')) unavailable++;
    const leaveApproved = new Set(leave.filter((l) => l.end_date >= start && l.start_date <= addDays(start, days - 1)).map((l) => l.id)).size;
    return {
      empty: dates.filter((d) => !inRange.some((x) => localDate(x.start_at, tz) === d)).length,
      unpublished: inRange.filter((x) => !x.published_at || x.has_unpublished_changes).length,
      published: inRange.filter((x) => x.published_at && !x.has_unpublished_changes).length,
      confirm: inRange.filter((x) => x.published_at && x.member_id && !x.confirmed_at && x.start_at > nowIso).length,
      open: inRange.filter((x) => !x.member_id).length,
      leaveApproved, leavePending: pendingLeave, unavailable,
    };
  })();
  const memberHours = (id: string) => inRange.filter((x) => x.member_id === id).reduce((t, x) => t + paidHours(x.start_at, x.end_at, x.break_minutes), 0);
  const sideMembers = rosterMembers.filter((m) => !staffQ || m.display_name.toLowerCase().includes(staffQ.toLowerCase()));

  const weekCard = (x: Shift) => {
    const a = areaById(x.area_id);
    const editable = canEditArea(x.area_id);
    const locked = x.end_at < nowIso;
    const cls = ['dshift', !x.published_at ? 'draft' : x.has_unpublished_changes ? 'changed' : '', !x.member_id ? 'open' : '', locked ? 'locked' : ''].join(' ');
    return (
      <div key={x.id} className={cls} style={{ ['--c' as string]: a?.colour }}
        draggable={editable && !locked} onDragStart={(e) => { e.dataTransfer.setData('text/plain', x.id); e.dataTransfer.effectAllowed = 'move'; }}
        onClick={(e) => { e.stopPropagation(); if (editable) openEdit(x); }}>
        <div className="tm">{fmtTime(x.start_at, tz).replace(':00', '')} – {x.until_required ? 'late' : fmtTime(x.end_at, tz).replace(':00', '')}</div>
        <div className="who">{x.member_id ? memberName(x.member_id) : 'Open shift'}</div>
        <div className="role">{locs.length > 1 && !locFilter ? `${app.locations.find((l) => l.id === x.location_id)?.name}: ` : ''}{a?.name}</div>
        <div className="tags">
          {(!x.published_at || x.has_unpublished_changes) && editable && <button type="button" className="tag pub-btn" onClick={(e) => { e.stopPropagation(); publishOne(x.id); }}>Publish</button>}
          {!x.published_at && <span className="tag draft">Draft</span>}
          {x.published_at && x.has_unpublished_changes && <span className="tag draft">Changed</span>}
          {!x.member_id && <span className="tag open">Open</span>}
          {locked && <span className="tag lock" title="This shift has finished">Locked</span>}
        </div>
      </div>
    );
  };

  const weekView = (
    <div className="dweek">
      <aside className="dweek-side">
        <label className="search-box sm"><ISearch /><input placeholder="Search" value={staffQ} onChange={(e) => setStaffQ(e.target.value)} /></label>
        <div className="dweek-people">
          <div className="dperson" draggable={editableAreas.length > 0} onDragStart={(e) => { e.dataTransfer.setData('text/member', 'open'); }}>
            <span className="avatar sm open-av">+</span><div className="grow"><div>Open shifts</div><div className="sub">{weekStats.open} this {days === 7 ? 'week' : 'period'}</div></div>
          </div>
          {sideMembers.map((m) => (
            <div key={m.id} className="dperson" draggable={editableAreas.length > 0} onDragStart={(e) => { e.dataTransfer.setData('text/member', m.id); }}
              title="Drag onto a day to roster them">
              <span className="avatar sm">{initials(m.display_name)}</span>
              <div className="grow"><div className="nm">{m.display_name}</div><div className="sub">{fmtHours(memberHours(m.id))} h</div></div>
            </div>
          ))}
        </div>
      </aside>
      <div className={`dweek-grid ${days <= 7 ? 'fit' : ''}`} style={{ gridTemplateColumns: `repeat(${days}, minmax(${days === 1 ? 300 : 168}px, 1fr))`, ['--days' as string]: days, opacity: loading ? 0.6 : 1 }}>
        {dates.map((d) => <div key={`h${d}`} className={`dday-hd ${d === todayStr ? 'today' : ''}`}>{fmtDay(d, 'EEE d')}</div>)}
        {dates.map((d) => {
          const list = cellShifts(d, () => true);
          const k = `day|${d}`;
          const editable = editableAreas.length > 0;
          return (
            <div key={k} className={`dday ${dropKey === k ? 'drop' : ''} ${d === todayStr ? 'today' : ''}`}
              onClick={() => editable && openNew(d, { area_id: firstAreaOfLoc(locFilter) })}
              onDragOver={(e) => { if (editable) { e.preventDefault(); setDropKey(k); } }}
              onDragLeave={() => setDropKey((x) => (x === k ? null : x))}
              onDrop={(e) => {
                e.preventDefault(); setDropKey(null);
                const mem = e.dataTransfer.getData('text/member');
                if (mem) { openNew(d, { member_id: mem === 'open' ? null : mem, area_id: firstAreaOfLoc(locFilter || (mem !== 'open' ? app.memberLocations[mem]?.[0] : undefined)) }); return; }
                const id = e.dataTransfer.getData('text/plain'); if (id) onDrop(id, d, {});
              }}>
              {list.map(weekCard)}
              {editable && <div className="add">+ Add shift</div>}
            </div>
          );
        })}
      </div>
      <div className="dweek-foot">
        <span><i className="lgd lg-empty" />{weekStats.empty} empty</span>
        <span><i className="lgd unpub" />{weekStats.unpublished} unpublished</span>
        <span><i className="lgd pub" />{weekStats.published} published</span>
        <span><i className="lgd open" />{weekStats.open} open shift{weekStats.open === 1 ? '' : 's'}</span>
        <span><i className="lgd leave" />{weekStats.leaveApproved} leave approved</span>
        <span><i className="lgd pend" />{weekStats.leavePending} leave pending</span>
        <span><i className="lgd unav" />{weekStats.unavailable} unavailable</span>
      </div>
    </div>
  );

  return (
    <>
      <div className="page-head">
        <h1>Roster</h1>
        {app.isManager && (
          <div className="row">
            {openCount > 0 && <button onClick={autofill} disabled={busy}>Auto-fill open shifts</button>}
            <button onClick={copyPrevious} disabled={busy}>Copy previous {days === 1 ? 'day' : days === 7 ? 'week' : 'fortnight'}</button>
            <button className="primary" onClick={publish} disabled={busy || !unpublished.length}>
              {unpublished.length ? `Publish ${unpublished.length} change${unpublished.length === 1 ? '' : 's'}` : 'All published'}
            </button>
          </div>
        )}
      </div>

      <div className="stats">
        <Stat k="Shifts" v={inRange.length} />
        <Stat k="Hours" v={fmtHours(totalHours)} />
        {app.canSeePay && <Stat k="Wage cost (pay rules)" v={fmtMoney(totalCost)} />}
        <Stat k="Open shifts" v={openCount} />
        <Stat k="Unpublished" v={unpublished.length} />
      </div>

      <div className="roster-toolbar">
        <DateNav label={periodLabel} onPrev={() => setStart(addDays(start, -days))} onNext={() => setStart(addDays(start, days))}
          onToday={() => setStart(days === 1 ? todayStr : startOfWeek(todayStr, biz.week_start))} />
        <select className="inline view-pill" value={`${groupBy}:${days}`} aria-label="View" onChange={(e) => {
          const [g, n] = e.target.value.split(':'); const nd = Number(n) as 1 | 7 | 14;
          setGroupBy(g as GroupBy); setDays(nd); setStart(nd === 1 ? (dates.includes(todayStr) ? todayStr : start) : startOfWeek(start, biz.week_start));
        }}>
          <option value="week:7">Week</option>
          <option value="area:7">Week by area</option>
          <option value="staff:7">Week by team member</option>
          <option value="week:14">Fortnight</option>
          <option value="area:1">Day by area</option>
          <option value="staff:1">Day by team member</option>
        </select>
        <span className="grow" />
        <button className="icon-btn" aria-label="Refresh" title="Refresh" onClick={load}><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 5v6h-6" /></svg></button>
      </div>

      {!visibleLocations.length ? (
        <div className="card empty">No locations yet. {app.isAdmin ? 'Add one in Settings.' : 'Ask an administrator to assign you a location.'}</div>
      ) : groupBy === 'week' ? weekView : (
        <div className="rgrid" style={{ gridTemplateColumns: cols, opacity: loading ? 0.6 : 1 }}>
          <div className="corner">{groupBy === 'staff' ? 'Staff' : 'Area'}</div>
          {dates.map((d) => <div key={d} className={`hd ${d === todayStr ? 'today' : ''}`}>{fmtDay(d)}</div>)}

          {groupBy === 'area' && locs.map((l) => {
            const areas = areasFor(l.id);
            return [
              locs.length > 1 && <div key={`g-${l.id}`} className="group">{l.name}</div>,
              ...(areas.length ? areas : [null]).map((a: Area | null) => a ? [
                <div key={`r-${a.id}`} className="rowhd"><div className="row" style={{ gap: 6 }}><span className="dot" style={{ background: a.colour }} />{a.name}</div></div>,
                ...dates.map((d) => cell({ k: `${a.id}|${d}`, date: d, match: (s) => s.area_id === a.id, target: { area_id: a.id }, showArea: false })),
              ] : [<div key={`none-${l.id}`} className="rowhd muted" style={{ gridColumn: '1 / -1' }}>No areas at {l.name} yet. Add some in Settings.</div>]),
            ];
          })}

          {groupBy === 'staff' && [
            <div key="r-open" className="rowhd"><strong>Open shifts</strong><div className="sub">Unassigned</div></div>,
            ...dates.map((d) => cell({ k: `open|${d}`, date: d, match: (s) => !s.member_id, target: { member_id: null }, showArea: true, defaultArea: firstAreaOfLoc(locFilter) })),
            ...rosterMembers.flatMap((m) => {
              const h = inRange.filter((s) => s.member_id === m.id).reduce((t, s) => t + paidHours(s.start_at, s.end_at, s.break_minutes), 0);
              return [
                <div key={`r-${m.id}`} className="rowhd"><div>{m.display_name}</div><div className="sub">{fmtHours(h)} h{m.job_title ? ` · ${m.job_title}` : ''}</div></div>,
                ...dates.map((d) => cell({ k: `${m.id}|${d}`, date: d, match: (s) => s.member_id === m.id, target: { member_id: m.id }, showArea: true, defaultArea: firstAreaOfLoc(locFilter || app.memberLocations[m.id]?.[0]) })),
              ];
            }),
          ]}

          <div className="foot" style={{ position: 'sticky', left: 0, zIndex: 2 }}>Totals</div>
          {dayTotals.map((t, i) => (
            <div key={i} className="foot">{fmtHours(t.h)} h{app.canSeePay ? ` · ${fmtMoney(t.c)}` : ''}</div>
          ))}
        </div>
      )}

      {editing && (
        <ShiftEditor editing={editing} setEditing={setEditing} onSave={save}
          needsPublish onDelete={remove} onEndNow={endNow} busy={busy}
          warnings={shiftWarnings({ id: editing.id, member_id: editing.member_id, area_id: editing.area_id, break_minutes: editing.break_minutes || 0, until_required: editing.until_required, ...toTimes(editing) }, shifts, {
            member: app.members.find((m) => m.id === editing.member_id), memberLocationIds: editing.member_id ? app.memberLocations[editing.member_id] : [],
            weekStartIso, weekEndIso, locationId: areaById(editing.area_id)?.location_id, blocks: blocks(editing.member_id, editing.date),
          }).concat(missingQuals(editing.member_id, editing.area_id, editing.date).length ? [`Missing or expired: ${missingQuals(editing.member_id, editing.area_id, editing.date).join(', ')}`] : [])}
          onOffer={offer}
          areas={editableAreas.length ? app.areas.filter((a) => !a.archived && canEditArea(a.id)) : []}
          cost={app.canSeePay && editing.member_id ? app.payOne(editing.member_id, { break_minutes: editing.break_minutes || 0, start: toTimes(editing).start_at, end: toTimes(editing).end_at })?.amount ?? null : null}
        />
      )}
    </>
  );
}

function ShiftEditor({ editing, setEditing, onSave, onDelete, onEndNow, onOffer, busy, warnings, areas, cost, needsPublish }: {
  editing: Editing; setEditing: (e: Editing | null) => void; onSave: (andPublish?: boolean) => void; needsPublish: boolean; onDelete: () => void; onEndNow: () => void; onOffer: () => void;
  busy: boolean; warnings: string[]; areas: Area[]; cost: number | null;
}) {
  const app = useApp();
  const set = (p: Partial<Editing>) => setEditing({ ...editing, ...p });
  const loc = (id: string) => app.locations.find((l) => l.id === id)?.name || '';
  const staff = app.members.filter((m) => m.status !== 'archived' && m.role !== 'advisor');
  const locId = areas.find((a) => a.id === editing.area_id)?.location_id;
  const atLoc = staff.filter((m) => !(app.memberLocations[m.id] || []).length || (locId && app.memberLocations[m.id].includes(locId)));
  const others = staff.filter((m) => !atLoc.includes(m));

  return (
    <Modal title={editing.id ? 'Edit shift' : 'New shift'} onClose={() => setEditing(null)}
      footer={<>
        {editing.id && <button className="danger" onClick={onDelete} style={{ marginRight: 'auto' }}>Delete</button>}
        {editing.id && editing.until_required && editing.inProgress && <button onClick={onEndNow}>End shift now</button>}
        {editing.id && !editing.member_id && <button onClick={onOffer}>Offer to staff</button>}
        <button onClick={() => setEditing(null)}>Cancel</button>
        <button className={needsPublish ? '' : 'primary'} onClick={() => onSave(false)} disabled={busy}>{busy ? 'Saving…' : editing.published ? 'Save' : 'Save as draft'}</button>
        {needsPublish && <button className="primary" onClick={() => onSave(true)} disabled={busy}>{busy ? 'Publishing…' : 'Save & publish'}</button>}
      </>}>
      <Field label="Staff member">
        <select value={editing.member_id || ''} onChange={(e) => set({ member_id: e.target.value || null })}>
          <option value="">Open shift (unassigned)</option>
          {atLoc.length > 0 && <optgroup label="At this location">{atLoc.map((m) => <option key={m.id} value={m.id}>{m.display_name}</option>)}</optgroup>}
          {others.length > 0 && <optgroup label="Other locations">{others.map((m) => <option key={m.id} value={m.id}>{m.display_name}</option>)}</optgroup>}
        </select>
      </Field>
      <AreaPicker areas={areas} value={editing.area_id} onChange={(id) => set({ area_id: id })} locName={loc} />
      <div className="grid2">
        <Field label="Date"><input type="date" value={editing.date} onChange={(e) => set({ date: e.target.value })} /></Field>
        <Field label="Unpaid break (minutes)"><input type="number" min={0} max={600} step={5} value={editing.break_minutes} onChange={(e) => set({ break_minutes: Number(e.target.value) })} /></Field>
        <Field label="Start"><input type="time" value={editing.start} onChange={(e) => set({ start: e.target.value })} /></Field>
        <Field label={editing.until_required ? 'Estimated finish (for wage costs)' : 'Finish'}><input type="time" value={editing.end} onChange={(e) => set({ end: e.target.value })} /></Field>
      </div>
      <label className="check">
        <input type="checkbox" checked={editing.until_required} onChange={(e) => set({ until_required: e.target.checked })} />
        Until required (no fixed finish; the real finish comes from the clock-out)
      </label>
      <Field label="Notes"><textarea rows={2} value={editing.notes} onChange={(e) => set({ notes: e.target.value })} placeholder="Shown to the staff member" /></Field>
      {cost !== null && <div className="muted small">Estimated cost with pay rules: {fmtMoney(cost)}</div>}
      {warnings.length > 0 && <div className="alert warn"><strong>Check before saving</strong><ul>{warnings.map((w) => <li key={w}>{w}</li>)}</ul></div>}
      {editing.published && <div className="muted small">This shift is published. Changes reach staff when you publish again.</div>}
    </Modal>
  );
}

/** Pick where the shift is: location first, then one of its areas as big tappable tiles. */
function AreaPicker({ areas, value, onChange, locName }: { areas: Area[]; value: string; onChange: (id: string) => void; locName: (id: string) => string | undefined }) {
  const current = areas.find((a) => a.id === value);
  const locIds = [...new Set(areas.map((a) => a.location_id))].sort((a, b) => (locName(a) || '').localeCompare(locName(b) || ''));
  const [loc, setLoc] = useState(current?.location_id || locIds[0]);
  const here = areas.filter((a) => a.location_id === loc).sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0) || a.name.localeCompare(b.name));
  const pickLoc = (id: string) => {
    setLoc(id);
    // Keep the same kind of area when switching location (e.g. Floor to Floor)
    const same = areas.find((a) => a.location_id === id && a.name === current?.name);
    const first = areas.filter((a) => a.location_id === id).sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0))[0];
    if (same || first) onChange((same || first)!.id);
  };
  return (
    <div className="field">
      <span className="field-label">Where</span>
      {locIds.length > 1 && (
        <div className="loc-chips" role="tablist" aria-label="Location">
          {locIds.map((id) => <button type="button" key={id} role="tab" aria-selected={id === loc} className={id === loc ? 'on' : ''} onClick={() => pickLoc(id)}>{locName(id)}</button>)}
        </div>
      )}
      <div className="area-tiles" role="radiogroup" aria-label="Area">
        {here.map((a) => (
          <button type="button" key={a.id} role="radio" aria-checked={a.id === value} className={a.id === value ? 'on' : ''} style={{ ['--c' as string]: a.colour }} onClick={() => onChange(a.id)}>
            <span className="dot" />{a.name}
          </button>
        ))}
      </div>
    </div>
  );
}


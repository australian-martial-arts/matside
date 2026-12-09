'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Shell } from '@/components/Shell';
import { Field, Modal, Stat } from '@/components/ui';
import { useApp } from '@/lib/app';
import { supabase, errMsg } from '@/lib/supabase';
import { addDays, fmtDay, fmtHours, fmtMoney, fmtTime, localDate, localTime, paidHours, range, startOfWeek, today, zoned } from '@/lib/time';
import { blocksFor, shiftWarnings } from '@/lib/roster';
import type { Area, Availability, LeaveRequest, Shift } from '@/lib/types';

type GroupBy = 'area' | 'staff';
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
  const [groupBy, setGroupBy] = useState<GroupBy>('area');
  const [locFilter, setLocFilter] = useState<string>('');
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

  useEffect(() => {
    if (!locFilter && visibleLocations.length === 1) setLocFilter(visibleLocations[0].id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleLocations.length]);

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
  const save = async () => {
    if (!editing) return;
    setBusy(true);
    const row = {
      business_id: biz.id, area_id: editing.area_id, location_id: areaById(editing.area_id)!.location_id,
      member_id: editing.member_id, break_minutes: editing.break_minutes || 0, notes: editing.notes.trim() || null,
      until_required: editing.until_required, ...toTimes(editing),
    };
    const { error } = editing.id
      ? await supabase.from('rs_shifts').update(row).eq('id', editing.id)
      : await supabase.from('rs_shifts').insert(row);
    setBusy(false);
    if (error) return app.toast(errMsg(error), 'error');
    setEditing(null);
    load();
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
    const w = warningsFor(s);
    const editable = canEditArea(s.area_id);
    return (
      <div key={s.id} className={`shift ${s.published_at ? '' : 'draft'} ${s.member_id ? '' : 'open'}`} style={{ ['--c' as string]: a?.colour }}
        draggable={editable} onDragStart={(e) => { e.dataTransfer.setData('text/plain', s.id); e.dataTransfer.effectAllowed = 'move'; }}
        onClick={(e) => { e.stopPropagation(); if (editable) openEdit(s); }} title={w.join('\n')}>
        <div className="tm">{fmtTime(s.start_at, tz)} – {s.until_required ? 'until required' : fmtTime(s.end_at, tz)}</div>
        <div className="who">{showArea ? a?.name : memberName(s.member_id)}</div>
        <div className="flags">
          {!s.published_at && <span className="flag d">Draft</span>}
          {s.published_at && s.has_unpublished_changes && <span className="flag d">Changed</span>}
          {s.published_at && !s.has_unpublished_changes && s.member_id && s.confirmed_at && <span className="flag">Seen</span>}
          {w.length > 0 && <span className="flag w">{w.length} warning{w.length > 1 ? 's' : ''}</span>}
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
        <div className="seg">
          <button onClick={() => setStart(addDays(start, -days))} aria-label="Previous">Prev</button>
          <button onClick={() => setStart(days === 1 ? todayStr : startOfWeek(todayStr, biz.week_start))}>Today</button>
          <button onClick={() => setStart(addDays(start, days))} aria-label="Next">Next</button>
        </div>
        <strong>{periodLabel}</strong>
        <span className="grow" />
        <select className="inline" value={locFilter} onChange={(e) => setLocFilter(e.target.value)} aria-label="Location">
          {visibleLocations.length > 1 && <option value="">All locations</option>}
          {visibleLocations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
        <div className="seg">
          <button className={groupBy === 'area' ? 'on' : ''} onClick={() => setGroupBy('area')}>By area</button>
          <button className={groupBy === 'staff' ? 'on' : ''} onClick={() => setGroupBy('staff')}>By staff</button>
        </div>
        <div className="seg">
          <button className={days === 1 ? 'on' : ''} onClick={() => { setDays(1); setStart(dates.includes(todayStr) ? todayStr : start); }}>Day</button>
          <button className={days === 7 ? 'on' : ''} onClick={() => { setDays(7); setStart(startOfWeek(start, biz.week_start)); }}>Week</button>
          <button className={days === 14 ? 'on' : ''} onClick={() => { setDays(14); setStart(startOfWeek(start, biz.week_start)); }}>Fortnight</button>
        </div>
      </div>

      {!visibleLocations.length ? (
        <div className="card empty">No locations yet. {app.isAdmin ? 'Add one in Settings.' : 'Ask an administrator to assign you a location.'}</div>
      ) : (
        <div className="rgrid" style={{ gridTemplateColumns: cols, opacity: loading ? 0.6 : 1 }}>
          <div className="corner">{groupBy === 'area' ? 'Area' : 'Staff'}</div>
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
        <ShiftEditor editing={editing} setEditing={setEditing} onSave={save} onDelete={remove} onEndNow={endNow} busy={busy}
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

function ShiftEditor({ editing, setEditing, onSave, onDelete, onEndNow, onOffer, busy, warnings, areas, cost }: {
  editing: Editing; setEditing: (e: Editing | null) => void; onSave: () => void; onDelete: () => void; onEndNow: () => void; onOffer: () => void;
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
        <button className="primary" onClick={onSave} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
      </>}>
      <Field label="Staff member">
        <select value={editing.member_id || ''} onChange={(e) => set({ member_id: e.target.value || null })}>
          <option value="">Open shift (unassigned)</option>
          {atLoc.length > 0 && <optgroup label="At this location">{atLoc.map((m) => <option key={m.id} value={m.id}>{m.display_name}</option>)}</optgroup>}
          {others.length > 0 && <optgroup label="Other locations">{others.map((m) => <option key={m.id} value={m.id}>{m.display_name}</option>)}</optgroup>}
        </select>
      </Field>
      <Field label="Area">
        <select value={editing.area_id} onChange={(e) => set({ area_id: e.target.value })}>
          {areas.map((a) => <option key={a.id} value={a.id}>{a.name}{app.locations.length > 1 ? ` (${loc(a.location_id)})` : ''}</option>)}
        </select>
      </Field>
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

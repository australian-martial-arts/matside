'use client';
import { useCallback, useEffect, useState } from 'react';
import { Shell } from '@/components/Shell';
import { Empty, Field, Modal } from '@/components/ui';
import { useApp } from '@/lib/app';
import { supabase, errMsg } from '@/lib/supabase';
import { addDays, dayOfWeek, fmtDay, fmtTime, today } from '@/lib/time';

type List = { id: string; business_id: string; location_id: string; area_id: string | null; name: string; recurrence: 'daily' | 'weekly' | 'once'; weekdays: number[]; on_date: string | null; archived: boolean; sort_order: number };
type Item = { id: string; list_id: string; title: string; sort_order: number };
type Done = { item_id: string; on_date: string; member_id: string | null; done_at: string };
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export default function TasksPage() {
  return <Shell><Tasks /></Shell>;
}

function Tasks() {
  const app = useApp();
  const biz = app.business!;
  const tz = biz.timezone;
  const [date, setDate] = useState(today(tz));
  const [lists, setLists] = useState<List[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [done, setDone] = useState<Done[]>([]);
  const [edit, setEdit] = useState<(Partial<List> & { itemsText: string }) | null>(null);
  const locFilter = app.locationId;
  const setLocFilter = app.setLocationId;

  const load = useCallback(async () => {
    const { data: l } = await supabase.from('rs_task_lists').select('*').eq('business_id', biz.id).eq('archived', false).order('sort_order');
    const ls = (l || []) as List[];
    setLists(ls);
    if (ls.length) {
      const [{ data: i }, { data: d }] = await Promise.all([
        supabase.from('rs_task_items').select('*').in('list_id', ls.map((x) => x.id)).order('sort_order'),
        supabase.from('rs_task_done').select('*').eq('business_id', biz.id).eq('on_date', date),
      ]);
      setItems((i || []) as Item[]); setDone((d || []) as Done[]);
    } else { setItems([]); setDone([]); }
  }, [biz.id, date]);
  useEffect(() => { load(); }, [load]);

  const me = app.me;
  const myLocs = me && (app.memberLocations[me.id] || []).length ? app.memberLocations[me.id] : app.locations.map((l) => l.id);
  const visibleLocs = app.isManager ? app.locations.filter((l) => !l.archived) : app.locations.filter((l) => myLocs.includes(l.id) && !l.archived);
  const dow = dayOfWeek(date);
  const dueToday = (l: List) => l.recurrence === 'once' ? l.on_date === date : l.weekdays.includes(dow);
  const shown = lists.filter((l) => dueToday(l) && visibleLocs.some((v) => v.id === l.location_id) && (!locFilter || l.location_id === locFilter));

  const toggle = async (it: Item) => {
    if (!me) return app.toast('You need a staff profile to tick tasks', 'error');
    const d = done.find((x) => x.item_id === it.id);
    if (d) {
      const { error } = await supabase.from('rs_task_done').delete().eq('item_id', it.id).eq('on_date', date);
      if (error) return app.toast(errMsg(error), 'error');
      setDone(done.filter((x) => x !== d));
    } else {
      const row = { item_id: it.id, on_date: date, business_id: biz.id, member_id: me.id };
      const { data, error } = await supabase.from('rs_task_done').insert(row).select().single();
      if (error) return app.toast(errMsg(error), 'error');
      setDone([...done, data as Done]);
    }
  };

  const save = async () => {
    if (!edit?.name?.trim() || !edit.location_id) return app.toast('Name and location are required', 'error');
    const row = { business_id: biz.id, location_id: edit.location_id, area_id: edit.area_id || null, name: edit.name.trim(), recurrence: edit.recurrence || 'daily',
      weekdays: edit.weekdays?.length ? edit.weekdays : [0, 1, 2, 3, 4, 5, 6], on_date: edit.recurrence === 'once' ? edit.on_date || date : null };
    const { data, error } = edit.id ? await supabase.from('rs_task_lists').update(row).eq('id', edit.id).select().single() : await supabase.from('rs_task_lists').insert(row).select().single();
    if (error) return app.toast(errMsg(error), 'error');
    const listId = (data as List).id;
    const titles = edit.itemsText.split('\n').map((t) => t.trim()).filter(Boolean);
    const existing = items.filter((i) => i.list_id === listId);
    // Replace items whose text changed; keep the ones that stayed (so today's ticks survive)
    const keep = existing.filter((i) => titles.includes(i.title));
    const remove = existing.filter((i) => !titles.includes(i.title));
    if (remove.length) await supabase.from('rs_task_items').delete().in('id', remove.map((i) => i.id));
    const add = titles.filter((t) => !keep.some((k) => k.title === t)).map((t) => ({ list_id: listId, title: t, sort_order: titles.indexOf(t) }));
    if (add.length) { const { error: e2 } = await supabase.from('rs_task_items').insert(add); if (e2) return app.toast(errMsg(e2), 'error'); }
    for (const k of keep) await supabase.from('rs_task_items').update({ sort_order: titles.indexOf(k.title) }).eq('id', k.id);
    setEdit(null); load();
  };
  const archive = async () => {
    if (!edit?.id || !confirm('Remove this checklist?')) return;
    await supabase.from('rs_task_lists').update({ archived: true }).eq('id', edit.id);
    setEdit(null); load();
  };

  const name = (id: string | null) => app.members.find((m) => m.id === id)?.display_name || 'Someone';
  const canManage = (locId: string) => app.managedLocationIds.includes(locId);

  return (
    <>
      <div className="page-head">
        <h1>Tasks</h1>
        <div className="row">
          <div className="seg">
            <button onClick={() => setDate(addDays(date, -1))}>Prev</button>
            <button onClick={() => setDate(today(tz))}>Today</button>
            <button onClick={() => setDate(addDays(date, 1))}>Next</button>
          </div>
          <strong>{fmtDay(date, 'EEEE d MMM')}</strong>
          {visibleLocs.length > 1 && (
            <select className="inline" value={locFilter} onChange={(e) => setLocFilter(e.target.value)}>
              <option value="">All locations</option>{visibleLocs.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          )}
          {app.managedLocationIds.length > 0 && <button className="primary" onClick={() => setEdit({ location_id: locFilter || app.managedLocationIds[0], recurrence: 'daily', weekdays: [0, 1, 2, 3, 4, 5, 6], itemsText: '' })}>New checklist</button>}
        </div>
      </div>
      {shown.length === 0 && <div className="card"><Empty>No checklists for this day.{app.managedLocationIds.length ? ' Create opening and closing checklists with New checklist.' : ''}</Empty></div>}
      <div className="grid2" style={{ alignItems: 'start' }}>
        {shown.map((l) => {
          const its = items.filter((i) => i.list_id === l.id);
          const n = its.filter((i) => done.some((d) => d.item_id === i.id)).length;
          return (
            <div key={l.id} className="card">
              <div className="row" style={{ justifyContent: 'space-between', marginBottom: 6 }}>
                <div><h2 style={{ margin: 0 }}>{l.name}</h2><div className="muted small">{app.locations.find((x) => x.id === l.location_id)?.name}{l.area_id ? ` · ${app.areas.find((a) => a.id === l.area_id)?.name}` : ''}</div></div>
                <div className="row">
                  <span className={`badge ${n === its.length && its.length ? 'ok' : n ? 'warn' : ''}`}>{n}/{its.length}</span>
                  {canManage(l.location_id) && <button className="sm" onClick={() => setEdit({ ...l, itemsText: its.map((i) => i.title).join('\n') })}>Edit</button>}
                </div>
              </div>
              <div className="list">
                {its.map((it) => {
                  const d = done.find((x) => x.item_id === it.id);
                  return (
                    <label key={it.id} className="item check" style={{ cursor: 'pointer' }}>
                      <input type="checkbox" checked={!!d} onChange={() => toggle(it)} />
                      <span className="grow" style={{ textDecoration: d ? 'line-through' : undefined, color: d ? 'var(--ink-3)' : undefined }}>{it.title}</span>
                      {d && <span className="muted small nowrap">{name(d.member_id)}, {fmtTime(d.done_at, tz)}</span>}
                    </label>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      {edit && (
        <Modal title={edit.id ? 'Edit checklist' : 'New checklist'} onClose={() => setEdit(null)}
          footer={<>{edit.id && <button className="danger" style={{ marginRight: 'auto' }} onClick={archive}>Remove</button>}<button onClick={() => setEdit(null)}>Cancel</button><button className="primary" onClick={save}>Save</button></>}>
          <Field label="Name"><input value={edit.name || ''} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="e.g. Opening checklist" /></Field>
          <div className="grid2">
            <Field label="Location"><select value={edit.location_id} onChange={(e) => setEdit({ ...edit, location_id: e.target.value })}>{app.locations.filter((l) => canManage(l.id)).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></Field>
            <Field label="Area (optional)"><select value={edit.area_id || ''} onChange={(e) => setEdit({ ...edit, area_id: e.target.value || null })}><option value="">Whole location</option>{app.areas.filter((a) => a.location_id === edit.location_id).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
          </div>
          <Field label="Repeats">
            <select value={edit.recurrence} onChange={(e) => setEdit({ ...edit, recurrence: e.target.value as List['recurrence'] })}>
              <option value="daily">On chosen days every week</option><option value="once">Once, on one date</option>
            </select>
          </Field>
          {edit.recurrence === 'once'
            ? <Field label="Date"><input type="date" value={edit.on_date || date} onChange={(e) => setEdit({ ...edit, on_date: e.target.value })} /></Field>
            : <div className="row" style={{ gap: 4 }}>{DAYS.map((d, i) => (
              <button key={d} type="button" className={`sm ${(edit.weekdays || []).includes(i) ? 'primary' : ''}`} onClick={() => setEdit({ ...edit, weekdays: (edit.weekdays || []).includes(i) ? edit.weekdays!.filter((x) => x !== i) : [...(edit.weekdays || []), i] })}>{d}</button>
            ))}</div>}
          <Field label="Tasks (one per line)"><textarea rows={8} value={edit.itemsText} onChange={(e) => setEdit({ ...edit, itemsText: e.target.value })} placeholder={'Unlock doors and turn on lights\nCheck mats are clean\nSet up front desk iPad'} /></Field>
        </Modal>
      )}
    </>
  );
}

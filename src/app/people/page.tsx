'use client';
import { useCallback, useEffect, useState } from 'react';
import { Shell } from '@/components/Shell';
import { Empty, Field, Modal } from '@/components/ui';
import { MemberQuals } from '@/components/Quals';
import { useApp } from '@/lib/app';
import { PERMS, type Perms } from '@/lib/perms';
import { supabase, appUrl, errMsg } from '@/lib/supabase';
import { fmtMoney } from '@/lib/time';
import { EMPLOYMENT_LABEL, ROLE_LABEL, type LeaveType, type Member, type Role } from '@/lib/types';

type Draft = {
  id?: string; display_name: string; email: string; phone: string; role: Member['role']; employment_type: string;
  job_title: string; base_rate: string; can_see_pay: boolean; locations: string[]; areas: string[];
  emergency_name: string; emergency_phone: string; dob: string; status: Member['status'];
  pay_template_id: string; junior_override: boolean; payroll_id: string; classification: string;
  perms: Perms;
};

export default function PeoplePage() {
  return <Shell need="office"><People /></Shell>;
}

function People() {
  const app = useApp();
  const [q, setQ] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);

  const assignableRoles: Member['role'][] = app.isAdmin
    ? ['system_admin', 'location_manager', 'supervisor', 'employee', 'advisor']
    : ['supervisor', 'employee'];
  const canManage = (m: Member) => app.isAdmin || (app.role === 'location_manager' && ['employee', 'supervisor'].includes(m.role)
    && (!(app.memberLocations[m.id] || []).length || app.memberLocations[m.id].some((l) => app.managedLocationIds.includes(l))));
  const locName = (id: string) => app.locations.find((l) => l.id === id)?.name || '';

  const list = app.members
    .filter((m) => (showArchived ? m.status === 'archived' : m.status !== 'archived'))
    .filter((m) => !q || m.display_name.toLowerCase().includes(q.toLowerCase()) || (app.privates[m.id]?.email || '').toLowerCase().includes(q.toLowerCase()));

  const openNew = () => setDraft({
    display_name: '', email: '', phone: '', role: 'employee', employment_type: 'casual', job_title: 'Instructor', base_rate: '',
    can_see_pay: false, locations: app.managedLocationIds.length === 1 ? [...app.managedLocationIds] : [], areas: [],
    emergency_name: '', emergency_phone: '', dob: '', status: 'invited', pay_template_id: '', junior_override: false, payroll_id: '', classification: 'Level 2', perms: {},
  });
  const openEdit = (m: Member) => {
    const p = app.privates[m.id];
    setDraft({
      id: m.id, display_name: m.display_name, email: p?.email || '', phone: p?.phone || '', role: m.role, employment_type: m.employment_type,
      job_title: m.job_title || '', base_rate: app.pay[m.id] != null ? String(app.pay[m.id]) : '', can_see_pay: m.can_see_pay,
      locations: app.memberLocations[m.id] || [], areas: app.memberAreas[m.id] || [],
      emergency_name: p?.emergency_name || '', emergency_phone: p?.emergency_phone || '', dob: p?.dob || '', status: m.status,
      pay_template_id: app.payInfo[m.id]?.pay_template_id || '', junior_override: !!app.payInfo[m.id]?.junior_override,
      payroll_id: app.payInfo[m.id]?.payroll_id || '', classification: m.classification || '',
      perms: (m.perms || {}) as Perms,
    });
  };

  const invite = async (memberId: string, quiet = false) => {
    const { data, error } = await supabase.functions.invoke('rs-invite', { body: { member_id: memberId, redirect_to: appUrl('/account/') } });
    if (error) {
      let msg = errMsg(error);
      try { const b = await (error as { context?: Response }).context?.json(); if (b?.error) msg = b.error; } catch { /* keep message */ }
      app.toast(msg, 'error');
      return;
    }
    const s = (data as { status?: string })?.status;
    if (s === 'invited') app.toast('Invite sent');
    else if (s === 'existing_account') app.toast('They already have an account. They will see this business next time they sign in.');
    else if (s === 'already_joined') { if (!quiet) app.toast('Already joined'); }
  };

  const save = async () => {
    if (!draft) return;
    if (!draft.display_name.trim()) return app.toast('Name is required', 'error');
    setBusy(true);
    try {
      const biz = app.business!.id;
      const memberRow = {
        business_id: biz, display_name: draft.display_name.trim(), role: draft.role, employment_type: draft.employment_type,
        job_title: draft.job_title.trim() || null, can_see_pay: app.isAdmin ? draft.can_see_pay : false,
        classification: draft.classification.trim() || null,
        perms: draft.perms,
      };
      let id = draft.id;
      if (id) {
        const { error } = await supabase.from('rs_members').update(memberRow).eq('id', id);
        if (error) throw error;
      } else {
        const { data, error } = await supabase.from('rs_members').insert({ ...memberRow, status: draft.email ? 'invited' : 'active' }).select().single();
        if (error) throw error;
        id = data.id as string;
      }
      const priv = {
        member_id: id, business_id: biz, email: draft.email.trim().toLowerCase() || null, phone: draft.phone.trim() || null,
        emergency_name: draft.emergency_name.trim() || null, emergency_phone: draft.emergency_phone.trim() || null, dob: draft.dob || null,
      };
      const { error: pe } = draft.id && app.privates[id]
        ? await supabase.from('rs_member_private').update(priv).eq('member_id', id)
        : await supabase.from('rs_member_private').insert(priv);
      if (pe) throw /duplicate/i.test(pe.message) ? new Error('Someone in this business already has that email address') : pe;
      if (app.canSeePay && (draft.base_rate !== '' || draft.pay_template_id || draft.junior_override || draft.payroll_id || app.payInfo[id])) {
        const { error } = await supabase.from('rs_member_pay').upsert({ member_id: id, business_id: biz, base_rate: Number(draft.base_rate) || 0,
          pay_template_id: draft.pay_template_id || null, junior_override: draft.junior_override, payroll_id: draft.payroll_id.trim() || null, updated_at: new Date().toISOString() });
        if (error) throw error;
      }
      // Locations and areas I manage: replace with the selection; leave others alone
      const curL = app.memberLocations[id] || [];
      const addL = draft.locations.filter((l) => !curL.includes(l) && app.managedLocationIds.includes(l));
      const delL = curL.filter((l) => !draft.locations.includes(l) && app.managedLocationIds.includes(l));
      if (addL.length) { const { error } = await supabase.from('rs_member_locations').insert(addL.map((l) => ({ member_id: id, location_id: l }))); if (error) throw error; }
      if (delL.length) { const { error } = await supabase.from('rs_member_locations').delete().eq('member_id', id).in('location_id', delL); if (error) throw error; }
      const curA = app.memberAreas[id] || [];
      const addA = draft.areas.filter((a) => !curA.includes(a) && app.managedAreaIds.includes(a));
      const delA = curA.filter((a) => !draft.areas.includes(a) && app.managedAreaIds.includes(a));
      if (addA.length) { const { error } = await supabase.from('rs_member_areas').insert(addA.map((a) => ({ member_id: id, area_id: a }))); if (error) throw error; }
      if (delA.length) { const { error } = await supabase.from('rs_member_areas').delete().eq('member_id', id).in('area_id', delA); if (error) throw error; }

      const isNew = !draft.id;
      setDraft(null);
      await app.reload();
      app.toast(isNew ? 'Added' : 'Saved');
      if (isNew && priv.email) await invite(id, true);
    } catch (e) {
      app.toast(errMsg(e), 'error');
    } finally { setBusy(false); }
  };

  const setArchived = async (archived: boolean) => {
    if (!draft?.id) return;
    const me = app.members.find((m) => m.id === draft.id);
    if (me?.user_id === app.session?.user.id) return app.toast("You can't archive yourself", 'error');
    const { error } = await supabase.from('rs_members').update({ status: archived ? 'archived' : (me?.user_id ? 'active' : 'invited') }).eq('id', draft.id);
    if (error) return app.toast(errMsg(error), 'error');
    setDraft(null); app.reload();
  };

  const toggleIn = (arr: string[], v: string) => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);
  const editingMember = draft?.id ? app.members.find((m) => m.id === draft.id) : null;
  const readOnly = !!editingMember && !canManage(editingMember);

  return (
    <>
      <div className="page-head">
        <h1>People</h1>
        <div className="row">
          <input className="inline" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 200 }} />
          <label className="check"><input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />Archived</label>
          {app.isManager && <button className="primary" onClick={openNew}>Add person</button>}
        </div>
      </div>

      <div className="card flush table-wrap">
        {list.length === 0 ? <Empty>{showArchived ? 'No archived staff.' : 'No staff yet. Add your first team member.'}</Empty> : (
          <table className="t">
            <thead><tr><th>Name</th><th>Role</th><th>Type</th><th>Locations</th>{app.canSeePay && <th className="right">Base rate</th>}<th>Status</th><th /></tr></thead>
            <tbody>
              {list.map((m) => (
                <tr key={m.id} className="click" onClick={() => openEdit(m)}>
                  <td><strong>{m.display_name}</strong><div className="muted small">{[m.job_title, app.privates[m.id]?.email].filter(Boolean).join(' · ')}</div></td>
                  <td>{ROLE_LABEL[m.role as Role]}</td>
                  <td>{EMPLOYMENT_LABEL[m.employment_type]}{m.classification ? <div className="muted small">{m.classification}</div> : null}</td>
                  <td className="small">{(app.memberLocations[m.id] || []).map(locName).join(', ') || <span className="muted">All</span>}</td>
                  {app.canSeePay && <td className="right">{app.pay[m.id] != null ? fmtMoney(app.pay[m.id]) : '—'}</td>}
                  <td>{m.status === 'active' && m.user_id ? <span className="badge ok">Active</span>
                    : m.status === 'archived' ? <span className="badge">Archived</span>
                    : app.privates[m.id]?.email ? <span className="badge warn">Invited</span> : <span className="badge">No login</span>}</td>
                  <td onClick={(e) => e.stopPropagation()}>
                    {!m.user_id && m.status !== 'archived' && app.privates[m.id]?.email && canManage(m) && <button className="sm" onClick={() => invite(m.id)}>Resend invite</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {draft && (
        <Modal title={draft.id ? draft.display_name || 'Edit person' : 'Add person'} onClose={() => setDraft(null)} wide
          footer={readOnly ? <button onClick={() => setDraft(null)}>Close</button> : <>
            {draft.id && (draft.status === 'archived'
              ? <button onClick={() => setArchived(false)} style={{ marginRight: 'auto' }}>Restore</button>
              : <button className="danger" onClick={() => setArchived(true)} style={{ marginRight: 'auto' }}>Archive</button>)}
            <button onClick={() => setDraft(null)}>Cancel</button>
            <button className="primary" onClick={save} disabled={busy}>{busy ? 'Saving…' : draft.id ? 'Save' : draft.email ? 'Add and send invite' : 'Add'}</button>
          </>}>
          <fieldset disabled={readOnly} style={{ border: 0, padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="grid2">
              <Field label="Name"><input value={draft.display_name} onChange={(e) => setDraft({ ...draft, display_name: e.target.value })} /></Field>
              <Field label="Job title"><input value={draft.job_title} onChange={(e) => setDraft({ ...draft, job_title: e.target.value })} placeholder="e.g. Instructor, Front desk" /></Field>
              <Field label="Email" hint={draft.id ? undefined : 'They get an email invite to sign in'}><input type="email" value={draft.email} onChange={(e) => setDraft({ ...draft, email: e.target.value })} disabled={!!editingMember?.user_id} /></Field>
              <Field label="Mobile"><input type="tel" value={draft.phone} onChange={(e) => setDraft({ ...draft, phone: e.target.value })} /></Field>
              <Field label="Access level">
                <select value={draft.role} onChange={(e) => setDraft({ ...draft, role: e.target.value as Member['role'] })}>
                  {(assignableRoles.includes(draft.role) ? assignableRoles : [draft.role, ...assignableRoles]).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
                </select>
              </Field>
              <Field label="Employment type">
                <select value={draft.employment_type} onChange={(e) => setDraft({ ...draft, employment_type: e.target.value })}>
                  {Object.entries(EMPLOYMENT_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </Field>
              {app.canSeePay && (
                <Field label="Base hourly rate (AUD)">
                  <input type="number" min={0} step="0.01" value={draft.base_rate} onChange={(e) => setDraft({ ...draft, base_rate: e.target.value })} />
                </Field>
              )}
              {app.canSeePay && (
                <Field label="Pay rules">
                  <select value={draft.pay_template_id} onChange={(e) => setDraft({ ...draft, pay_template_id: e.target.value })}>
                    <option value="">Business default</option>
                    {app.templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                  </select>
                </Field>
              )}
              <Field label="Award level" hint="For example Level 2"><input value={draft.classification} onChange={(e) => setDraft({ ...draft, classification: e.target.value })} /></Field>
              {app.canSeePay && <Field label="MYOB card ID"><input value={draft.payroll_id} onChange={(e) => setDraft({ ...draft, payroll_id: e.target.value })} /></Field>}
              <Field label="Date of birth"><input type="date" value={draft.dob} onChange={(e) => setDraft({ ...draft, dob: e.target.value })} /></Field>
            </div>
            {app.canSeePay && draft.dob && (() => {
              const age = Math.floor((Date.now() - new Date(draft.dob).getTime()) / (365.25 * 864e5));
              return age < 21 ? (
                <label className="check"><input type="checkbox" checked={draft.junior_override} onChange={(e) => setDraft({ ...draft, junior_override: e.target.checked })} />
                  Pay adult rate (override junior rate; they are {age})</label>
              ) : null;
            })()}
            {app.isAdmin && draft.role !== 'system_admin' && (
              <label className="check"><input type="checkbox" checked={draft.can_see_pay} onChange={(e) => setDraft({ ...draft, can_see_pay: e.target.checked })} />Can see pay rates and wage costs</label>
            )}
            <div>
              <div className="small" style={{ fontWeight: 500, color: 'var(--ink-2)', marginBottom: 6 }}>
                Locations {draft.role === 'location_manager' ? '(they manage these)' : '(where they can work)'}
              </div>
              <div className="row">
                {app.locations.filter((l) => !l.archived).map((l) => (
                  <label key={l.id} className="check" style={{ opacity: app.managedLocationIds.includes(l.id) ? 1 : 0.5 }}>
                    <input type="checkbox" disabled={!app.managedLocationIds.includes(l.id)} checked={draft.locations.includes(l.id)} onChange={() => setDraft({ ...draft, locations: toggleIn(draft.locations, l.id) })} />{l.name}
                  </label>
                ))}
              </div>
            </div>
            {draft.role === 'supervisor' && (
              <div>
                <div className="small" style={{ fontWeight: 500, color: 'var(--ink-2)', marginBottom: 6 }}>Managed areas (supervisors can roster and approve these)</div>
                <div className="row">
                  {app.areas.filter((a) => !a.archived && app.managedAreaIds.includes(a.id)).map((a) => (
                    <label key={a.id} className="check"><input type="checkbox" checked={draft.areas.includes(a.id)} onChange={() => setDraft({ ...draft, areas: toggleIn(draft.areas, a.id) })} />{a.name} <span className="muted small">({locName(a.location_id)})</span></label>
                  ))}
                </div>
              </div>
            )}
            {draft.id && canManage(editingMember!) && (
              <div className="row">
                <button type="button" onClick={async () => {
                  const pin = prompt(`New kiosk PIN for ${draft.display_name} (4 to 6 digits)`);
                  if (!pin) return;
                  const { error } = await supabase.rpc('rs_set_pin', { p_member: draft.id, p_pin: pin });
                  if (error) app.toast(errMsg(error), 'error'); else app.toast('Kiosk PIN set');
                }}>Set kiosk PIN</button>
                
              </div>
            )}
            {(!draft.id || canManage(editingMember!)) && (draft.role === 'employee' || draft.role === 'supervisor') && (
              <div>
                <div className="small" style={{ fontWeight: 500, color: 'var(--ink-2)', marginBottom: 6 }}>What they can do</div>
                <div className="toggle-list perm-list">
                  {PERMS.map((p) => {
                    const def = (app.business?.settings?.perms as Perms | undefined)?.[p.key] !== false;
                    const v = draft.perms[p.key];
                    return (
                      <label key={p.key} className="toggle-row">
                        <span className="grow">{p.label}</span>
                        <select className="inline perm-select" value={v === undefined ? '' : v ? 'yes' : 'no'}
                          onChange={(e) => { const n = { ...draft.perms }; if (e.target.value === '') delete n[p.key]; else n[p.key] = e.target.value === 'yes'; setDraft({ ...draft, perms: n }); }}>
                          <option value="">Default ({def ? 'Yes' : ('off' in p ? p.off : 'No')})</option>
                          <option value="yes">Yes</option>
                          <option value="no">{'off' in p ? p.off : 'No'}</option>
                        </select>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}
            {draft.id && <div><div className="small" style={{ fontWeight: 500, color: 'var(--ink-2)', marginBottom: 6 }}>Qualifications</div><MemberQuals memberId={draft.id} canVerify={!readOnly} /></div>}
            {draft.id && <LeaveBalances memberId={draft.id} employmentType={draft.employment_type} />}
            <div className="grid2">
              <Field label="Emergency contact"><input value={draft.emergency_name} onChange={(e) => setDraft({ ...draft, emergency_name: e.target.value })} /></Field>
              <Field label="Emergency phone"><input type="tel" value={draft.emergency_phone} onChange={(e) => setDraft({ ...draft, emergency_phone: e.target.value })} /></Field>
            </div>
          </fieldset>
        </Modal>
      )}
    </>
  );
}

type LeaveCalc = { opening: number; as_of: string | null; accrued: number; taken: number; balance: number };

// Leave entitlements: managers enter the starting balance from payroll (as at a date); Matside adds leave
// earned on approved hours since then and takes off approved leave (rs_leave_calc).
function LeaveBalances({ memberId, employmentType }: { memberId: string; employmentType: string }) {
  const app = useApp();
  const [types, setTypes] = useState<LeaveType[]>([]);
  const [calc, setCalc] = useState<Record<string, LeaveCalc>>({});
  const [open, setOpen] = useState<Record<string, { hours: string; as_of: string }>>({});
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const [t, o] = await Promise.all([
      supabase.from('rs_leave_types').select('*').eq('business_id', app.business!.id).eq('paid', true).eq('archived', false).order('sort_order'),
      supabase.from('rs_leave_openings').select('leave_type_id, hours, as_of').eq('member_id', memberId),
    ]);
    const list = ((t.data || []) as LeaveType[]).filter((x) => x.applies_to.includes(employmentType) && (x.accrues_per_hour > 0 || (o.data || []).some((r: { leave_type_id: string }) => r.leave_type_id === x.id)));
    setTypes(list);
    setOpen(Object.fromEntries((o.data || []).map((r: { leave_type_id: string; hours: number; as_of: string }) => [r.leave_type_id, { hours: String(Number(r.hours)), as_of: r.as_of }])));
    const res = await Promise.all(list.map((x) => supabase.rpc('rs_leave_calc', { p_member: memberId, p_type: x.id })));
    setCalc(Object.fromEntries(list.map((x, i) => [x.id, ((res[i].data || [])[0] || { opening: 0, as_of: null, accrued: 0, taken: 0, balance: 0 }) as LeaveCalc])));
    setDirty(false);
  }, [memberId, employmentType, app.business]);
  useEffect(() => { load(); }, [load]);
  if (!types.length) return null;
  const today = new Date().toISOString().slice(0, 10);
  const set = (id: string, k: 'hours' | 'as_of', v: string) => { setOpen({ ...open, [id]: { hours: open[id]?.hours ?? '0', as_of: open[id]?.as_of ?? today, [k]: v } }); setDirty(true); };
  const save = async () => {
    setBusy(true);
    const rows = Object.entries(open).filter(([, v]) => v.as_of).map(([leave_type_id, v]) => ({ member_id: memberId, leave_type_id, business_id: app.business!.id, hours: Number(v.hours) || 0, as_of: v.as_of, set_at: new Date().toISOString() }));
    const { error } = await supabase.from('rs_leave_openings').upsert(rows);
    setBusy(false);
    if (error) { app.toast(errMsg(error), 'error'); return; }
    app.toast('Starting balances saved');
    load();
  };
  const h = (n: number) => (Math.round(Number(n) * 100) / 100).toLocaleString('en-AU', { maximumFractionDigits: 2 });
  return (
    <div>
      <div className="small" style={{ fontWeight: 500, color: 'var(--ink-2)', marginBottom: 6 }}>Leave balances (hours)</div>
      <div className="lb-list">
        {types.map((t) => {
          const c = calc[t.id]; const o = open[t.id];
          return (
            <div key={t.id} className="lb-row">
              <div className="lb-head">
                <span className="lb-name">{t.name}</span>
                <span className={`lb-bal ${c && c.balance < 0 ? 'neg' : ''}`}>{c ? h(c.balance) : '…'} h</span>
              </div>
              {c && <div className="muted small">{o ? `${h(c.opening)} h at ${o.as_of}` : 'No starting balance'} + {h(c.accrued)} h earned − {h(c.taken)} h taken</div>}
              <div className="lb-edit">
                <label className="field">Starting balance<input type="number" step="0.01" inputMode="decimal" value={o?.hours ?? ''} placeholder="From payroll" onChange={(e) => set(t.id, 'hours', e.target.value)} /></label>
                <label className="field">As at<input type="date" max={today} value={o?.as_of ?? ''} onChange={(e) => set(t.id, 'as_of', e.target.value)} /></label>
              </div>
            </div>
          );
        })}
      </div>
      {dirty && <button type="button" className="primary" disabled={busy} onClick={save} style={{ marginTop: 8 }}>Save starting balances</button>}
    </div>
  );
}

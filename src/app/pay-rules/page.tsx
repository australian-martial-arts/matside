'use client';
import { useEffect, useMemo, useState } from 'react';
import { Shell } from '@/components/Shell';
import { Field } from '@/components/ui';
import { PayBreakdown } from '@/components/PayBreakdown';
import { useApp } from '@/lib/app';
import { supabase, errMsg } from '@/lib/supabase';
import { DEFAULT_RULES, payFor, withDefaults, type EmploymentType, type PayRules, type PenaltyRule } from '@/lib/pay';
import { EMPLOYMENT_LABEL } from '@/lib/types';
import { fmtDay, today, zoned } from '@/lib/time';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const TYPES: EmploymentType[] = ['full_time', 'part_time', 'casual'];

export default function PayRulesPage() {
  return <Shell need="admin"><PayRulesEditor /></Shell>;
}

function TypePicker({ value, onChange }: { value: EmploymentType[]; onChange: (v: EmploymentType[]) => void }) {
  return (
    <div className="row" style={{ gap: 6 }}>
      {TYPES.map((t) => (
        <label key={t} className="check small"><input type="checkbox" checked={value.includes(t)} onChange={() => onChange(value.includes(t) ? value.filter((x) => x !== t) : [...value, t])} />{EMPLOYMENT_LABEL[t]}</label>
      ))}
    </div>
  );
}

function PayRulesEditor() {
  const app = useApp();
  const biz = app.business!;
  const [selId, setSelId] = useState<string>('');
  const tpl = app.templates.find((t) => t.id === selId) || app.templates.find((t) => t.is_default) || app.templates[0];
  const [name, setName] = useState('');
  const [rules, setRules] = useState<PayRules>(DEFAULT_RULES);
  const [dirty, setDirty] = useState(false);
  const [holidays, setHolidays] = useState<{ id: string; business_id: string | null; region: string; on_date: string; name: string }[]>([]);
  const [newHol, setNewHol] = useState({ date: today(biz.timezone), name: '' });
  const region = ((biz.settings || {}) as Record<string, string>).region || 'NSW';

  useEffect(() => {
    if (tpl) { setName(tpl.name); setRules(withDefaults(tpl.rules)); setDirty(false); if (!selId) setSelId(tpl.id); }
  }, [tpl?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadHol = () => supabase.from('rs_public_holidays').select('*').order('on_date').then(({ data }) => setHolidays((data || []) as typeof holidays));
  useEffect(() => { loadHol(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (p: Partial<PayRules>) => { setRules({ ...rules, ...p }); setDirty(true); };
  const setPen = (i: number, p: Partial<PenaltyRule>) => set({ penalties: rules.penalties.map((x, j) => (j === i ? { ...x, ...p } : x)) });

  const save = async () => {
    if (!tpl) return;
    const { error } = await supabase.from('rs_pay_templates').update({ name: name.trim() || tpl.name, rules }).eq('id', tpl.id);
    if (error) return app.toast(errMsg(error), 'error');
    app.toast('Pay rules saved'); setDirty(false); app.reload();
  };
  const create = async () => {
    const n = prompt('Name for the new pay rules (for example, "Fitness Industry Award")');
    if (!n?.trim()) return;
    const { data, error } = await supabase.from('rs_pay_templates').insert({ business_id: biz.id, name: n.trim(), rules, description: null }).select().single();
    if (error) return app.toast(errMsg(error), 'error');
    await app.reload(); setSelId(data.id);
  };
  const makeDefault = async () => {
    if (!tpl) return;
    await supabase.from('rs_pay_templates').update({ is_default: false }).eq('business_id', biz.id).eq('is_default', true);
    const { error } = await supabase.from('rs_pay_templates').update({ is_default: true }).eq('id', tpl.id);
    if (error) return app.toast(errMsg(error), 'error');
    app.reload();
  };
  const remove = async () => {
    if (!tpl || tpl.is_default) return app.toast("You can't delete the default pay rules", 'error');
    if (!confirm(`Delete "${tpl.name}"? Staff using it will move to the default.`)) return;
    const { error } = await supabase.from('rs_pay_templates').delete().eq('id', tpl.id);
    if (error) return app.toast(errMsg(error), 'error');
    setSelId(''); app.reload();
  };

  const setRegion = async (r: string) => {
    const { error } = await supabase.from('rs_businesses').update({ settings: { ...(biz.settings || {}), region: r } }).eq('id', biz.id);
    if (error) app.toast(errMsg(error), 'error'); else app.reload();
  };
  const addHol = async () => {
    if (!newHol.name.trim()) return app.toast('Name the holiday', 'error');
    const { error } = await supabase.from('rs_public_holidays').insert({ business_id: biz.id, region, on_date: newHol.date, name: newHol.name.trim() });
    if (error) return app.toast(errMsg(error), 'error');
    setNewHol({ ...newHol, name: '' }); loadHol(); app.reload();
  };
  const delHol = async (id: string) => {
    const { error } = await supabase.from('rs_public_holidays').delete().eq('id', id);
    if (error) app.toast(errMsg(error), 'error'); else { loadHol(); app.reload(); }
  };

  // Preview
  const [pv, setPv] = useState({ type: 'casual' as EmploymentType, rate: '30', date: today(biz.timezone), start: '16:00', end: '20:00', brk: '0', age: '' });
  const holMap = useMemo(() => new Map(holidays.filter((h) => h.business_id === biz.id || (!h.business_id && h.region === region)).map((h) => [h.on_date, h.name])), [holidays, biz.id, region]);
  const preview = useMemo(() => {
    const s = zoned(pv.date, pv.start, biz.timezone);
    let e = zoned(pv.date, pv.end, biz.timezone);
    if (e <= s) e = new Date(new Date(e).getTime() + 864e5).toISOString();
    const dob = pv.age ? `${Number(pv.date.slice(0, 4)) - Number(pv.age)}-01-01` : null;
    return payFor({ start: s, end: e, break_minutes: Number(pv.brk) || 0 }, { employment_type: pv.type, base_rate: Number(pv.rate) || 0, dob }, rules, { tz: biz.timezone, holidays: holMap });
  }, [pv, rules, biz.timezone, holMap]);

  // Pay setup check
  const issues = app.members.filter((m) => m.status !== 'archived' && m.role !== 'advisor').flatMap((m) => {
    const out: string[] = [];
    if (!app.payInfo[m.id] || !app.payInfo[m.id].base_rate) out.push('no base rate');
    if (!app.privates[m.id]?.dob && m.employment_type === 'casual') out.push('no date of birth (junior rates can\'t be checked)');
    return out.length ? [{ m, out }] : [];
  });

  if (!tpl) return <div className="card">Loading pay rules…</div>;
  const yearHols = holidays.filter((h) => (h.business_id === biz.id || (!h.business_id && h.region === region)) && h.on_date >= today(biz.timezone)).slice(0, 30);

  return (
    <>
      <div className="page-head">
        <h1>Pay rules</h1>
        <div className="row">
          <select className="inline" value={tpl.id} onChange={(e) => setSelId(e.target.value)}>
            {app.templates.map((t) => <option key={t.id} value={t.id}>{t.name}{t.is_default ? ' (default)' : ''}</option>)}
          </select>
          <button onClick={create}>New from these rules</button>
          {!tpl.is_default && <button onClick={makeDefault}>Make default</button>}
          {!tpl.is_default && <button className="danger" onClick={remove}>Delete</button>}
          <button className="primary" disabled={!dirty} onClick={save}>{dirty ? 'Save changes' : 'Saved'}</button>
        </div>
      </div>
      <div className="alert warn" style={{ marginBottom: 14 }}>
        These rules are an editable starting point, not certified award interpretation. Check every rate against your modern award and the Fair Work Ombudsman pay guide before paying anyone from them.
      </div>

      <div className="grid2" style={{ alignItems: 'start' }}>
        <div className="stack">
          <div className="card stack">
            <Field label="Name"><input value={name} onChange={(e) => { setName(e.target.value); setDirty(true); }} /></Field>
            <div className="grid2">
              <Field label="Casual loading (%)"><input type="number" min={0} step="0.5" value={rules.casual_loading_pct} onChange={(e) => set({ casual_loading_pct: Number(e.target.value) })} /></Field>
              <Field label="Public holiday rate (% of base)"><input type="number" min={100} step="5" value={Math.round(rules.public_holiday_multiplier * 100)} onChange={(e) => set({ public_holiday_multiplier: Number(e.target.value) / 100 })} /></Field>
            </div>
            <label className="check"><input type="checkbox" checked={rules.loading_stacks_on_penalties} onChange={(e) => set({ loading_stacks_on_penalties: e.target.checked })} />Add casual loading on top of penalty rates (e.g. Sunday 150% + 25% = 175%)</label>
            <div><div className="small" style={{ color: 'var(--ink-2)', marginBottom: 4 }}>Public holiday rate applies to</div><TypePicker value={rules.public_holiday_applies_to} onChange={(v) => set({ public_holiday_applies_to: v })} /></div>
          </div>

          <div className="card">
            <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
              <h2 style={{ margin: 0 }}>Penalty rates</h2>
              <button className="sm" onClick={() => set({ penalties: [...rules.penalties, { id: `p${Date.now()}`, name: 'New penalty', days: [1, 2, 3, 4, 5], from: '19:00', to: '24:00', multiplier: 1.1, applies_to: [...TYPES] }] })}>Add penalty</button>
            </div>
            <p className="muted small">Where penalties overlap, the highest one applies. Times use the business time zone.</p>
            {rules.penalties.map((p, i) => (
              <div key={p.id} style={{ borderTop: '1px solid var(--line-2)', padding: '10px 0' }} className="stack">
                <div className="row">
                  <input className="inline" style={{ width: 180 }} value={p.name} onChange={(e) => setPen(i, { name: e.target.value })} aria-label="Penalty name" />
                  <input className="inline" style={{ width: 90 }} placeholder="00:00" value={p.from} onChange={(e) => setPen(i, { from: e.target.value })} aria-label="From" />
                  <span className="muted">to</span>
                  <input className="inline" style={{ width: 90 }} value={p.to} onChange={(e) => setPen(i, { to: e.target.value })} aria-label="To" placeholder="24:00" />
                  <input className="inline" style={{ width: 80 }} type="number" step="5" value={Math.round(p.multiplier * 100)} onChange={(e) => setPen(i, { multiplier: Number(e.target.value) / 100 })} aria-label="Percent" />
                  <span className="muted">%</span>
                  <button className="sm ghost" onClick={() => set({ penalties: rules.penalties.filter((_, j) => j !== i) })}>Remove</button>
                </div>
                <div className="row" style={{ gap: 4 }}>
                  {DAYS.map((d, di) => (
                    <button key={d} className={`sm ${p.days.includes(di) ? 'primary' : ''}`} onClick={() => setPen(i, { days: p.days.includes(di) ? p.days.filter((x) => x !== di) : [...p.days, di] })}>{d}</button>
                  ))}
                </div>
                <TypePicker value={p.applies_to} onChange={(v) => setPen(i, { applies_to: v })} />
              </div>
            ))}
          </div>

          <div className="card stack">
            <h2 style={{ margin: 0 }}>Overtime</h2>
            <label className="check"><input type="checkbox" checked={rules.overtime.enabled} onChange={(e) => set({ overtime: { ...rules.overtime, enabled: e.target.checked } })} />Pay overtime</label>
            {rules.overtime.enabled && <>
              <div className="grid2">
                <Field label="After hours in a day"><input type="number" step="0.5" value={rules.overtime.daily_after_hours ?? ''} onChange={(e) => set({ overtime: { ...rules.overtime, daily_after_hours: e.target.value ? Number(e.target.value) : null } })} /></Field>
                <Field label="After hours in a week"><input type="number" step="0.5" value={rules.overtime.weekly_after_hours ?? ''} onChange={(e) => set({ overtime: { ...rules.overtime, weekly_after_hours: e.target.value ? Number(e.target.value) : null } })} /></Field>
                <Field label="First overtime hours"><input type="number" step="0.5" value={rules.overtime.first_hours} onChange={(e) => set({ overtime: { ...rules.overtime, first_hours: Number(e.target.value) } })} /></Field>
                <Field label="Paid at (%)"><input type="number" step="5" value={Math.round(rules.overtime.first_multiplier * 100)} onChange={(e) => set({ overtime: { ...rules.overtime, first_multiplier: Number(e.target.value) / 100 } })} /></Field>
                <Field label="Then paid at (%)"><input type="number" step="5" value={Math.round(rules.overtime.after_multiplier * 100)} onChange={(e) => set({ overtime: { ...rules.overtime, after_multiplier: Number(e.target.value) / 100 } })} /></Field>
              </div>
              <div><div className="small" style={{ color: 'var(--ink-2)', marginBottom: 4 }}>Applies to</div><TypePicker value={rules.overtime.applies_to} onChange={(v) => set({ overtime: { ...rules.overtime, applies_to: v } })} /></div>
            </>}
          </div>

          <div className="card stack">
            <h2 style={{ margin: 0 }}>Junior rates and minimum engagement</h2>
            <p className="muted small" style={{ margin: 0 }}>Percent of the adult rate by age. Staff without a date of birth are paid the adult rate.</p>
            <div className="row">
              {rules.junior.map((j, i) => (
                <label key={i} className="field" style={{ width: 92 }}>Age {j.max_age} and under
                  <input type="number" value={j.pct} onChange={(e) => set({ junior: rules.junior.map((x, k) => (k === i ? { ...x, pct: Number(e.target.value) } : x)) })} />
                </label>
              ))}
            </div>
            <div className="grid2">
              <Field label="Casual minimum (hours)"><input type="number" step="0.5" value={rules.min_engagement_hours.casual} onChange={(e) => set({ min_engagement_hours: { ...rules.min_engagement_hours, casual: Number(e.target.value) } })} /></Field>
              <Field label="Part-time minimum (hours)"><input type="number" step="0.5" value={rules.min_engagement_hours.part_time} onChange={(e) => set({ min_engagement_hours: { ...rules.min_engagement_hours, part_time: Number(e.target.value) } })} /></Field>
            </div>
          </div>

          <div className="card">
            <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
              <h2 style={{ margin: 0 }}>Allowances</h2>
              <button className="sm" onClick={() => set({ allowances: [...rules.allowances, { id: `a${Date.now()}`, name: 'First aid allowance', amount: 0, per: 'shift' }] })}>Add allowance</button>
            </div>
            {rules.allowances.length === 0 && <p className="muted small">None.</p>}
            {rules.allowances.map((a, i) => (
              <div key={a.id} className="row" style={{ marginBottom: 6 }}>
                <input className="inline" style={{ width: 200 }} value={a.name} onChange={(e) => set({ allowances: rules.allowances.map((x, k) => (k === i ? { ...x, name: e.target.value } : x)) })} />
                <span className="muted">$</span>
                <input className="inline" style={{ width: 90 }} type="number" step="0.01" value={a.amount} onChange={(e) => set({ allowances: rules.allowances.map((x, k) => (k === i ? { ...x, amount: Number(e.target.value) } : x)) })} />
                <select className="inline" value={a.per} onChange={(e) => set({ allowances: rules.allowances.map((x, k) => (k === i ? { ...x, per: e.target.value as 'shift' | 'hour' } : x)) })}>
                  <option value="shift">per shift</option><option value="hour">per hour</option>
                </select>
                <button className="sm ghost" onClick={() => set({ allowances: rules.allowances.filter((_, k) => k !== i) })}>Remove</button>
              </div>
            ))}
          </div>
        </div>

        <div className="stack">
          <div className="card stack">
            <h2 style={{ margin: 0 }}>Try it</h2>
            <div className="grid2">
              <Field label="Employment type"><select value={pv.type} onChange={(e) => setPv({ ...pv, type: e.target.value as EmploymentType })}>{TYPES.map((t) => <option key={t} value={t}>{EMPLOYMENT_LABEL[t]}</option>)}</select></Field>
              <Field label="Base rate ($/h)"><input type="number" step="0.01" value={pv.rate} onChange={(e) => setPv({ ...pv, rate: e.target.value })} /></Field>
              <Field label="Date"><input type="date" value={pv.date} onChange={(e) => setPv({ ...pv, date: e.target.value })} /></Field>
              <Field label="Age (blank = adult)"><input type="number" value={pv.age} onChange={(e) => setPv({ ...pv, age: e.target.value })} /></Field>
              <Field label="Start"><input type="time" value={pv.start} onChange={(e) => setPv({ ...pv, start: e.target.value })} /></Field>
              <Field label="Finish"><input type="time" value={pv.end} onChange={(e) => setPv({ ...pv, end: e.target.value })} /></Field>
              <Field label="Unpaid break (min)"><input type="number" value={pv.brk} onChange={(e) => setPv({ ...pv, brk: e.target.value })} /></Field>
            </div>
            <PayBreakdown pay={preview} />
          </div>

          <div className="card stack">
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <h2 style={{ margin: 0 }}>Public holidays</h2>
              <select className="inline" value={region} onChange={(e) => setRegion(e.target.value)} aria-label="State">
                {['NSW', 'VIC', 'QLD', 'SA', 'WA', 'TAS', 'ACT', 'NT'].map((r) => <option key={r}>{r}</option>)}
              </select>
            </div>
            {region !== 'NSW' && <div className="alert info">Only NSW holidays are pre-loaded. Add your state&apos;s holidays below.</div>}
            <div className="list" style={{ maxHeight: 320, overflow: 'auto' }}>
              {yearHols.map((h) => (
                <div key={h.id} className="item small">
                  <div className="grow"><strong>{fmtDay(h.on_date, 'EEE d MMM yyyy')}</strong> {h.name}</div>
                  {h.business_id ? <button className="sm" onClick={() => delHol(h.id)}>Remove</button> : <span className="muted">State</span>}
                </div>
              ))}
            </div>
            <div className="row">
              <input className="inline" type="date" value={newHol.date} onChange={(e) => setNewHol({ ...newHol, date: e.target.value })} />
              <input className="inline grow" placeholder="Local holiday name" value={newHol.name} onChange={(e) => setNewHol({ ...newHol, name: e.target.value })} />
              <button onClick={addHol}>Add</button>
            </div>
          </div>

          <div className="card">
            <h2>Pay setup check</h2>
            {issues.length === 0 ? <p className="muted">Everyone has a base rate set.</p> : (
              <div className="list">{issues.map(({ m, out }) => <div key={m.id} className="item small"><div className="grow"><strong>{m.display_name}</strong>: {out.join(', ')}</div></div>)}</div>
            )}
          </div>
        </div>
      </div>
    </>
  );
}

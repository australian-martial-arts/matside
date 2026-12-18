// Matside: read data from Deputy and import it. Called only by the database (x-rs-secret) or a super admin.
// Never sends emails or texts. Reads Deputy into Matside; it writes to Deputy only Matside clock-ins/outs (push_ts, when
// deputy_push is on) and, since 16 Dec 2026, shifts a person changed in Matside (push_shift, when deputy_shift_push is on).
import { createClient } from 'npm:@supabase/supabase-js@2';

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
// deno-lint-ignore no-explicit-any
type Row = Record<string, any>;
const json = (d: unknown, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { 'Content-Type': 'application/json' } });

async function authorised(req: Request) {
  const sec = req.headers.get('x-rs-secret');
  if (sec) {
    const { data } = await db.rpc('rs_send_secret_ok', { p: sec });
    if (data === true) return true;
  }
  const jwt = (req.headers.get('Authorization') || '').replace('Bearer ', '');
  if (!jwt) return false;
  const { data: u } = await db.auth.getUser(jwt);
  if (!u?.user) return false;
  const { data: pa } = await db.from('rs_platform_admins').select('user_id').eq('user_id', u.user.id).maybeSingle();
  return !!pa;
}

function deputyEnv() {
  const names = Object.keys(Deno.env.toObject()).filter((k) => /deputy/i.test(k));
  const val = (re: RegExp) => { const k = names.find((n) => re.test(n)); return k ? Deno.env.get(k)! : undefined; };
  const token = val(/token|key|secret|access/i) || (names.length === 1 ? Deno.env.get(names[0]) : undefined);
  let base = val(/url|domain|host|install|endpoint|subdomain/i);
  if (base && !/^https?:/.test(base)) base = base.includes('.') ? `https://${base}` : `https://${base}.au.deputy.com`;
  return { names, token, base: base?.replace(/\/+$/, '') };
}

async function dget(env: ReturnType<typeof deputyEnv>, path: string) {
  const r = await fetch(`${env.base}${path}`, { headers: { Authorization: `Bearer ${env.token}`, Accept: 'application/json' } });
  if (!r.ok) throw new Error(`${path} ${r.status} ${(await r.text()).slice(0, 160)}`);
  return r.json();
}
/** Every record of a Deputy resource, 500 at a time. */
async function all(env: ReturnType<typeof deputyEnv>, obj: string, search: Record<string, unknown> = {}, limit = 20000) {
  const out: Row[] = [];
  for (let start = 0; start < limit; start += 500) {
    const r = await fetch(`${env.base}/api/v1/resource/${obj}/QUERY`, {
      method: 'POST', headers: { Authorization: `Bearer ${env.token}`, Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ search, sort: { Id: 'asc' }, start, max: 500 }),
    });
    if (!r.ok) throw new Error(`${obj} ${r.status} ${(await r.text()).slice(0, 160)}`);
    const page = await r.json() as Row[];
    out.push(...page);
    if (page.length < 500) break;
  }
  const seen = new Set();
  return out.filter((r) => (r.Id == null || seen.has(r.Id) ? r.Id == null : (seen.add(r.Id), true)));
}

async function dpost(env: ReturnType<typeof deputyEnv>, path: string, body: unknown) {
  const r = await fetch(`${env.base}${path}`, { method: 'POST', headers: { Authorization: `Bearer ${env.token}`, Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const t = await r.text();
  let j: Row | null = null; try { j = JSON.parse(t); } catch { /* not json */ }
  if (!r.ok) throw new Error(`Deputy ${r.status}: ${String(j?.error?.message || t).slice(0, 200)}`);
  return j || {};
}

// Matside clock-in/out -> Deputy timesheet start/end (so Deputy and payroll see it). Records the link so the
// Deputy sync knows the Deputy timesheet is this Matside one and never copies it back as a second timesheet.
async function pushTimesheet(env: ReturnType<typeof deputyEnv>, biz: string, tsId: string) {
  const { data: ts } = await db.from('rs_timesheets').select('id, member_id, shift_id, area_id, location_id, clock_in, clock_out, break_minutes, edit_reason').eq('id', tsId).eq('business_id', biz).maybeSingle();
  if (!ts) return { ok: false, error: 'Timesheet not found' };
  const save = async (row: Row) => { await db.from('rs_deputy_push').upsert({ timesheet_id: tsId, business_id: biz, updated_at: new Date().toISOString(), ...row }, { onConflict: 'timesheet_id' }); };
  const { data: prev } = await db.from('rs_deputy_push').select('*').eq('timesheet_id', tsId).maybeSingle();
  const back = async (kind: string, local: string) => { const { data } = await db.from('rs_deputy_map').select('deputy_id').eq('business_id', biz).eq('kind', kind).eq('local_id', local).limit(1); return data?.[0]?.deputy_id as number | undefined; };
  try {
    // Started in Deputy: if it was clocked out in Matside and is still running in Deputy, end it there too
    const fromDeputy = await back('timesheet', tsId);
    if (fromDeputy && !prev?.deputy_ts_id) {
      if (ts.clock_out) {
        const d = await dget(env, `/api/v1/resource/Timesheet/${fromDeputy}`) as Row;
        if (d?.IsInProgress) {
          await dpost(env, '/api/v1/supervise/timesheet/end', { intTimesheetId: fromDeputy, intMealbreakMinute: ts.break_minutes || 0 });
          await save({ deputy_ts_id: fromDeputy, state: 'ended', error: null });
          return { ok: true, ended: fromDeputy };
        }
      }
      await save({ state: 'from_deputy', error: null }); return { ok: true, skipped: 'from Deputy' };
    }
    const emp = await back('employee', ts.member_id);
    if (!emp) { await save({ state: 'failed', error: 'This person is not linked to a Deputy employee' }); return { ok: false, error: 'not linked' }; }
    const unit = await back('unit', ts.area_id);
    const roster = ts.shift_id ? await back('roster', ts.shift_id) : undefined;
    if (!unit) { await save({ state: 'failed', error: 'This area is not linked to a Deputy area' }); return { ok: false, error: 'area not linked' }; }
    let dts = prev?.deputy_ts_id as number | undefined;
    if (!dts && !ts.clock_out) {
      const r = await dpost(env, '/api/v1/supervise/timesheet/start', { intEmployeeId: emp, intOpunitId: unit, ...(roster ? { intRosterId: roster } : {}) });
      dts = Number(r.Id || r.id);
      if (!dts) throw new Error('Deputy did not return a timesheet');
      await db.from('rs_deputy_map').upsert({ business_id: biz, kind: 'timesheet', deputy_id: dts, local_id: tsId, synced_at: new Date().toISOString() }, { onConflict: 'business_id,kind,deputy_id' });
      await save({ deputy_ts_id: dts, state: 'started', error: null });
      return { ok: true, started: dts };
    }
    if (ts.clock_out) {
      if (dts && prev?.state === 'started') {
        await dpost(env, '/api/v1/supervise/timesheet/end', { intTimesheetId: dts, intMealbreakMinute: ts.break_minutes || 0 });
      } else if (!dts) {
        // The clock-in never reached Deputy: add the whole timesheet with Matside's times
        const r = await dpost(env, '/api/v1/supervise/timesheet/update', { intEmployeeId: emp, intOpunitId: unit, ...(roster ? { intRosterId: roster } : {}),
          intStartTimestamp: Math.floor(new Date(ts.clock_in).getTime() / 1000), intEndTimestamp: Math.floor(new Date(ts.clock_out).getTime() / 1000), intMealbreakMinute: ts.break_minutes || 0, strComment: 'Clocked in Matside' });
        dts = Number(r.Id || r.id) || undefined;
        if (dts) await db.from('rs_deputy_map').upsert({ business_id: biz, kind: 'timesheet', deputy_id: dts, local_id: tsId, synced_at: new Date().toISOString() }, { onConflict: 'business_id,kind,deputy_id' });
      }
      await save({ deputy_ts_id: dts ?? null, state: 'ended', error: null });
      return { ok: true, ended: dts };
    }
    return { ok: true, nothing: true };
  } catch (e) {
    await save({ state: 'failed', error: (e as Error).message.slice(0, 300), deputy_ts_id: dts_or(prev) });
    return { ok: false, error: (e as Error).message };
  }
}
// 16 Dec 2026 (Tate: shifts two-way with Deputy, the latest change wins). A published Matside shift a person changed is saved and
// published in Deputy (the same supervise/roster call AMA OS uses); a deleted one is discarded there. Never for a shift someone has
// already clocked on to in Deputy.
async function pushShift(env: ReturnType<typeof deputyEnv>, biz: string, shiftId: string, op: string, depId?: number) {
  const save = async (row: Row) => { await db.from('rs_deputy_shift_push').update({ ...row, pushed_at: new Date().toISOString() }).eq('shift_id', shiftId); };
  const back = async (kind: string, local: string) => { const { data } = await db.from('rs_deputy_map').select('deputy_id').eq('business_id', biz).eq('kind', kind).eq('local_id', local).limit(1); return data?.[0]?.deputy_id as number | undefined; };
  const roster = async (id: number) => { try { const r = await dget(env, `/api/v1/resource/Roster/${id}`) as Row; return r && r.Id ? r : null; } catch (e) { if (/ 404 /.test(String(e))) return null; throw e; } };
  try {
    if (op === 'delete') {
      const r = depId ? await roster(depId) : null;
      if (!r) { await save({ state: 'deleted', error: null }); return { ok: true, gone: true }; }
      if (r.MatchedByTimesheet) { await save({ state: 'failed_delete', error: 'Someone has clocked on to this shift in Deputy, so it was not removed there (it comes back from Deputy).' }); return { ok: false, error: 'clocked on' }; }
      await dpost(env, '/api/v1/supervise/roster/discard', { intRosterArray: [r.Id] });
      await db.from('rs_deputy_map').delete().eq('business_id', biz).eq('kind', 'roster').eq('deputy_id', r.Id);
      await save({ state: 'deleted', error: null });
      return { ok: true, deleted: r.Id };
    }
    const { data: s } = await db.from('rs_shifts').select('id, member_id, area_id, start_at, end_at, break_minutes, notes, published_at, has_unpublished_changes').eq('id', shiftId).eq('business_id', biz).maybeSingle();
    if (!s) { await save({ state: 'failed', error: 'Shift not found' }); return { ok: false, error: 'not found' }; }
    if (!s.published_at || s.has_unpublished_changes) { await save({ state: 'draft', error: null }); return { ok: true, draft: true }; }
    let rid = await back('roster', shiftId);
    const cur = rid ? await roster(rid) : null; if (rid && !cur) rid = undefined;
    if (cur?.MatchedByTimesheet && Number(cur.Employee) !== Number((s.member_id && await back('employee', s.member_id)) || 0)) {
      await save({ state: 'failed', error: 'Someone has clocked on to this shift in Deputy, so the person was not changed there.' }); return { ok: false, error: 'clocked on' };
    }
    const emp = s.member_id ? await back('employee', s.member_id) : 0;
    if (s.member_id && !emp) { await save({ state: 'failed', error: 'This person is not linked to a Deputy employee' }); return { ok: false, error: 'not linked' }; }
    // Keep Deputy's area when it is the same Matside area (several Deputy areas can share one Matside area, such as Little Dragons)
    const { data: um } = cur ? await db.from('rs_deputy_map').select('local_id').eq('business_id', biz).eq('kind', 'unit').eq('deputy_id', cur.OperationalUnit).limit(1) : { data: null };
    const unit = cur && (um?.[0]?.local_id === s.area_id || (s.area_id && !(await back('unit', s.area_id)))) ? Number(cur.OperationalUnit) : await back('unit', s.area_id);
    if (!unit) { await save({ state: 'failed', error: 'This area is not linked to a Deputy area' }); return { ok: false, error: 'area not linked' }; }
    const body: Row = { intStartTimestamp: Math.floor(new Date(s.start_at).getTime() / 1000), intEndTimestamp: Math.floor(new Date(s.end_at).getTime() / 1000), intRosterEmployee: emp || 0,
      intOpunitId: unit, intMealbreakMinute: s.break_minutes || 0, strComment: s.notes || '', blnPublish: 1, blnForceOverwrite: 1 };
    if (rid) body.intRosterId = rid;
    const r = await dpost(env, '/api/v1/supervise/roster', body);
    const id = Number(r.Id || r.id || rid) || 0;
    if (!id) throw new Error('Deputy did not return the shift');
    if (!rid) await db.from('rs_deputy_map').upsert({ business_id: biz, kind: 'roster', deputy_id: id, local_id: shiftId, synced_at: new Date().toISOString() }, { onConflict: 'business_id,kind,deputy_id' });
    await save({ state: 'pushed', deputy_id: id, error: null });
    return { ok: true, deputy_id: id };
  } catch (e) {
    await save({ state: op === 'delete' ? 'failed_delete' : 'failed', error: (e as Error).message.slice(0, 300) });
    return { ok: false, error: (e as Error).message };
  }
}
const dts_or = (prev: Row | null) => (prev?.deputy_ts_id as number | undefined) ?? null;

const trim = (v: unknown) => typeof v === 'string' ? v.slice(0, 40) : (v && typeof v === 'object') ? '[obj]' : v;

const dateOnly = (s?: string | null) => (s ? String(s).slice(0, 10) : null);
const unix = (n: number) => new Date(n * 1000).toISOString();
const breakMins = (m?: string | null) => { const t = m ? String(m).slice(11, 16) : ''; const [h, mi] = t.split(':').map(Number); return (h || 0) * 60 + (mi || 0); };
const short = (n: string) => n.replace(/^Australian Martial Arts Academy\s*/i, '').trim() || n;
const ROLE: Record<string, string> = { 'system administrator': 'system_admin', 'location manager': 'location_manager', supervisor: 'supervisor', employee: 'employee', advisor: 'advisor' };

async function chunked<T>(rows: T[], fn: (c: T[]) => Promise<void>, size = 400) { for (let i = 0; i < rows.length; i += size) await fn(rows.slice(i, i + size)); }
// The database returns at most 1,000 rows per request, so read every page
// deno-lint-ignore no-explicit-any
async function every(q: () => any, what: string): Promise<Row[]> {
  const out: Row[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await q().range(from, from + 999);
    if (error) throw new Error(`${what}: ${error.message}`);
    out.push(...(data as Row[]));
    if (!data || data.length < 1000) return out;
  }
}
async function must<T>(p: PromiseLike<{ data: T; error: any }>, what: string) { const { data, error } = await p; if (error) throw new Error(`${what}: ${error.message}`); return data; }

async function runImport(env: ReturnType<typeof deputyEnv>, biz: string, opts: Row) {
  const log: Row = {};
  const mapRows = await every(() => db.from('rs_deputy_map').select('kind, deputy_id, local_id').eq('business_id', biz).order('deputy_id'), 'map');
  const map = new Map<string, string>((mapRows as Row[]).map((r) => [`${r.kind}:${r.deputy_id}`, r.local_id]));
  const newMap: Row[] = [];
  const idFor = (kind: string, did: number) => { const k = `${kind}:${did}`; let id = map.get(k); if (!id) { id = crypto.randomUUID(); map.set(k, id); } newMap.push({ business_id: biz, kind, deputy_id: did, local_id: id, synced_at: new Date().toISOString() }); return id; };
  const flushMap = async () => { await chunked(newMap.splice(0), async (c) => { await must(db.from('rs_deputy_map').upsert(c, { onConflict: 'business_id,kind,deputy_id' }), 'save map'); }); };

  // Locations
  const companies = (await all(env, 'Company')).filter((c) => c.IsWorkplace);
  const addrIds = companies.map((c) => c.Address).filter(Boolean);
  const addrs = addrIds.length ? await all(env, 'Address', { s1: { field: 'Id', type: 'in', data: addrIds } }) : [];
  const addrById = new Map(addrs.map((a) => [a.Id, a]));
  const existingLocs = await must(db.from('rs_locations').select('id, name').eq('business_id', biz), 'locations') as Row[];
  const locRows: Row[] = [];
  for (const c of companies) {
    if (!map.has(`company:${c.Id}`)) { const m = existingLocs.find((l) => short(c.CompanyName).toLowerCase() === l.name.toLowerCase()); if (m) map.set(`company:${c.Id}`, m.id); }
    const a = addrById.get(c.Address) || {};
    const address = ['Street1', 'Street2', 'City', 'Postcode'].map((k) => a[k]).filter((v) => v && typeof v === 'string' && !/^\d{1,3}$/.test(v)).join(', ') || null;
    const row: Row = { id: idFor('company', c.Id), business_id: biz, name: short(c.CompanyName), timezone: 'Australia/Sydney', archived: !c.Active };
    if (address) row.address = address;
    if (a.Latitude && a.Longitude) { row.lat = Number(a.Latitude); row.lng = Number(a.Longitude); }
    locRows.push(row);
  }
  await must(db.from('rs_locations').upsert(locRows, { onConflict: 'id', defaultToNull: false }), 'save locations');
  log.locations = locRows.length;
  await flushMap();
  const locOf = (companyId: number) => map.get(`company:${companyId}`);

  // Areas. Matside's own areas win: existing areas are never renamed or archived by the import,
  // and Deputy areas Matside doesn't have go into that location's Floor area.
  const units = await all(env, 'OperationalUnit');
  const existingAreas = await must(db.from('rs_areas').select('id, name, location_id').eq('business_id', biz), 'areas') as Row[];
  const live = new Set(existingAreas.map((x) => x.id));
  const newAreas: Row[] = [];
  for (const u of units) {
    const loc = locOf(u.Company); if (!loc) continue;
    const was = map.get(`unit:${u.Id}`);
    if (was && live.has(was)) { idFor('unit', u.Id); continue; }
    if (was && !live.has(was)) continue; // deleted in Matside
    const here = existingAreas.filter((x) => x.location_id === loc);
    const m = here.find((x) => x.name.toLowerCase() === String(u.OperationalUnitName).toLowerCase()) || here.find((x) => x.name === 'Floor');
    if (m) { map.set(`unit:${u.Id}`, m.id); idFor('unit', u.Id); continue; }
    const id = idFor('unit', u.Id);
    newAreas.push({ id, business_id: biz, location_id: loc, name: u.OperationalUnitName, colour: u.Colour || '#7B61FF', cost_centre: u.PayrollExportName || null, sort_order: u.RosterSortOrder || 0, archived: !u.Active || u.ShowOnRoster === false });
    existingAreas.push({ id, name: u.OperationalUnitName, location_id: loc }); live.add(id);
  }
  if (newAreas.length) await must(db.from('rs_areas').insert(newAreas), 'add areas');
  log.areas_added = newAreas.length;
  await flushMap();
  const areaOf = (unitId: number) => { const id = map.get(`unit:${unitId}`); return id && live.has(id) ? id : undefined; };
  const areaLoc = new Map(existingAreas.map((r) => [r.id, r.location_id]));
  // Classes noted "Little Dragons" go to that location's Little Dragons area
  const dragons = new Map(existingAreas.filter((x) => x.name.toLowerCase() === 'little dragons').map((x) => [x.location_id, x.id]));
  const areaFor = (unitId: number, note?: string | null) => { const id = areaOf(unitId); if (!id) return undefined; return (note && /little dragon/i.test(note) && dragons.get(areaLoc.get(id))) || id; };

  const userToMember = new Map<number, string>();
  const light = opts.light === true; // quick sync: locations, areas, shifts and timesheets only
  const memOf = (empId: number) => (empId ? map.get(`employee:${empId}`) : undefined);
  if (!light) {
  // Staff
  const [emps, contacts, roles, agreements] = await Promise.all([all(env, 'Employee'), all(env, 'Contact'), all(env, 'EmployeeRole'), all(env, 'EmployeeAgreement')]);
  let contracts: Row[] = []; try { contracts = await all(env, 'EmploymentContract'); } catch { /* not available */ }
  const contactById = new Map(contacts.map((c) => [c.Id, c]));
  const roleName = new Map(roles.map((r) => [r.Id, String(r.Role).toLowerCase()]));
  const contractName = new Map(contracts.map((c) => [c.Id, String(c.Name || c.Title || '')]));
  const agreementOf = new Map<number, Row>();
  for (const a of agreements) if (a.Active || !agreementOf.has(a.EmployeeId)) agreementOf.set(a.EmployeeId, a);
  const existingMem = await every(() => db.from('rs_members').select('id, display_name, user_id, role').eq('business_id', biz).order('id'), 'members');
  const existingPriv = await every(() => db.from('rs_member_private').select('member_id, email, phone, dob').eq('business_id', biz).order('member_id'), 'private');
  const privByMember = new Map(existingPriv.map((p) => [p.member_id, p]));
  const memRows: Row[] = [], privRows: Row[] = [], payRows: Row[] = [];
  for (const e of emps) {
    const c = contactById.get(e.Contact) || {};
    const email = String(c.Email || c.Email1 || '').trim().toLowerCase() || null;
    const phone = String(c.Mobile || c.Phone1 || '').trim() || null;
    if (!map.has(`employee:${e.Id}`)) {
      const byEmail = email && existingPriv.find((p) => (p.email || '').toLowerCase() === email);
      const byName = existingMem.find((m) => m.display_name.toLowerCase() === String(e.DisplayName).toLowerCase() || (e.FirstName && m.display_name.toLowerCase() === String(e.FirstName).toLowerCase() && byEmail));
      const m = byEmail ? existingMem.find((x) => x.id === byEmail.member_id) : byName;
      if (m) map.set(`employee:${e.Id}`, m.id);
    }
    const id = idFor('employee', e.Id);
    if (e.UserId) userToMember.set(e.UserId, id);
    const existing = existingMem.find((m) => m.id === id);
    const ag = agreementOf.get(e.Id);
    const cname = (ag && contractName.get(ag.Contract)) || '';
    // Deputy contract names here are pay rates (e.g. "Weekly Weekday $40.00"), not job titles.
    // New staff start as casual; existing staff keep the employment type set in Matside.
    const et = /part[ -]?time/i.test(cname) ? 'part_time' : /full[ -]?time/i.test(cname) ? 'full_time' : 'casual';
    const rate = Number((cname.match(/\$([0-9]+(?:\.[0-9]+)?)/) || [])[1]) || 0;
    const role = ROLE[roleName.get(e.Role) || ''] || 'employee';
    const row: Row = { id, business_id: biz };
    if (!existing) Object.assign(row, { display_name: e.DisplayName, role, employment_type: et, status: e.Active ? 'invited' : 'archived' });
    else {
      if (!existing.user_id) row.display_name = e.DisplayName;
      if (existing.role !== 'system_admin') row.role = role;
      if (!e.Active && !existing.user_id) row.status = 'archived';
    }
    memRows.push(row);
    const p = privByMember.get(id);
    privRows.push({ member_id: id, business_id: biz, email: p?.email || email, phone: p?.phone || phone, dob: p?.dob || dateOnly(e.DateOfBirth) });
    if (ag && (ag.PayrollId || !existing)) payRows.push({ member_id: id, business_id: biz, ...(ag.PayrollId ? { payroll_id: ag.PayrollId } : {}), ...(!existing && (ag.BaseRate || rate) ? { base_rate: ag.BaseRate || rate } : {}) });
  }
  // New rows need every required column, existing rows only what changed
  const newMem = memRows.filter((r) => r.display_name && !existingMem.some((m) => m.id === r.id));
  const oldMem = memRows.filter((r) => !newMem.includes(r));
  if (newMem.length) await must(db.from('rs_members').insert(newMem), 'add staff');
  for (const r of oldMem) await must(db.from('rs_members').update(r).eq('id', r.id), 'update staff');
  await must(db.from('rs_member_private').upsert(privRows, { onConflict: 'member_id', defaultToNull: false }), 'save contact details');
  if (payRows.length) await must(db.from('rs_member_pay').upsert(payRows, { onConflict: 'member_id', defaultToNull: false }), 'save pay ids');
  await flushMap();
  log.staff_added = newMem.length; log.staff_updated = oldMem.length;
  }

  // Rosters
  const since = Math.floor(Date.now() / 1000) - (opts.weeks_back ?? 8) * 7 * 86400;
  const rosters = await all(env, 'Roster', { s1: { field: 'StartTime', type: 'ge', data: since } }, 20000);
  // Deputy gives a shift a new Id when it's recreated (repeating shifts, copied weeks). Keep the same Matside
  // shift when a "new" Deputy shift matches one Matside already has (same person, location, start and end),
  // so reminders, calendar entries and requests stay attached.
  const stillMapped = new Set(rosters.map((r) => map.get(`roster:${r.Id}`)).filter(Boolean) as string[]);
  const sameKey = (m: unknown, loc: unknown, st: string, en: string) => `${m || '-'}|${loc}|${new Date(st).getTime()}|${new Date(en).getTime()}`;
  const reuse = new Map<string, string[]>();
  for (const x of await every(() => db.from('rs_shifts').select('id, member_id, location_id, start_at, end_at').eq('business_id', biz).gte('start_at', unix(since)).order('id'), 'shifts in range')) {
    if (stillMapped.has(x.id)) continue;
    const k = sameKey(x.member_id, x.location_id, x.start_at, x.end_at);
    reuse.set(k, [...(reuse.get(k) || []), x.id]);
  }
  let relinked = 0;
  const shiftRows: Row[] = [];
  // 16 Dec 2026: shifts a person changed in Matside. The latest change wins: a Matside change after Deputy last changed the shift is
  // not written over (it is on its way to Deputy, or waiting to be published), and a Matside shift Deputy doesn't have yet is kept.
  const mine = new Map((await every(() => db.from('rs_deputy_shift_push').select('shift_id, state, changed_at').eq('business_id', biz).order('shift_id'), 'matside changes') as Row[])
    .map((x) => [x.shift_id as string, x]));
  const dTime = (r: Row) => { const v = r.Modified || r.Created; const n = typeof v === 'number' ? v * 1000 : new Date(String(v)).getTime(); return isFinite(n) ? n : 0; };
  let keptMatside = 0;
  for (const r of rosters) {
    const area = areaFor(r.OperationalUnit, r.Comment); if (!area || !(r.EndTime > r.StartTime)) continue;
    const ours = mine.get(map.get(`roster:${r.Id}`) || '');
    if (ours && !['pushed', 'failed_delete'].includes(ours.state) && new Date(ours.changed_at).getTime() > dTime(r)) { idFor('roster', r.Id); keptMatside++; continue; }
    if (!map.has(`roster:${r.Id}`)) {
      const ids = reuse.get(sameKey(memOf(r.Employee), areaLoc.get(area), unix(r.StartTime), unix(r.EndTime)));
      const was = ids?.shift();
      if (was) { map.set(`roster:${r.Id}`, was); relinked++; }
    }
    shiftRows.push({ id: idFor('roster', r.Id), business_id: biz, location_id: areaLoc.get(area), area_id: area, member_id: memOf(r.Employee) || null, // Deputy can flag a shift "Open" while someone is still on it
      start_at: unix(r.StartTime), end_at: unix(r.EndTime), break_minutes: breakMins(r.Mealbreak), notes: r.Comment || null,
      published_at: r.Published ? (r.Modified || r.Created) : null, has_unpublished_changes: !r.Published,
      confirmed_at: r.Published && memOf(r.Employee) ? (r.Modified || r.Created) : null, late_alerted_at: new Date().toISOString() });
  }
  await chunked(shiftRows, async (c) => { await must(db.from('rs_shifts').upsert(c, { onConflict: 'id' }), 'save shifts'); });
  // Deputy is the source of truth: future shifts Deputy no longer has are removed (deleted or recreated there).
  // Past shifts are kept for history, and so is any shift with a timesheet or a swap/offer request attached.
  if (opts.remove_missing !== false) {
    const keep = new Set(shiftRows.map((r) => r.id as string));
    const future = await every(() => db.from('rs_shifts').select('id').eq('business_id', biz).gt('start_at', new Date().toISOString()).order('id'), 'future shifts');
    const gone = future.map((r) => r.id as string).filter((id) => !keep.has(id));
    const held = new Set<string>();
    await chunked(gone, async (c) => {
      for (const t of await must(db.from('rs_timesheets').select('shift_id').in('shift_id', c), 'linked timesheets') as Row[]) held.add(t.shift_id as string);
      for (const q of await must(db.from('rs_shift_requests').select('shift_id').in('shift_id', c), 'linked requests') as Row[]) held.add(q.shift_id as string);
    }, 100);
    for (const id of gone) { const o = mine.get(id); if (o && ['draft', 'queued', 'failed'].includes(o.state)) held.add(id); } // made or changed in Matside, not in Deputy yet
    const del = gone.filter((id) => !held.has(id));
    await chunked(del, async (c) => { await must(db.from('rs_shifts').delete().in('id', c), 'remove shifts'); }, 100);
    log.shifts_removed = del.length; log.shifts_kept_linked = gone.length - del.length;
  }
  const shiftArea = new Map(shiftRows.map((r) => [r.id, r.area_id]));
  await flushMap();
  // Forget Deputy ids that no longer exist for shifts in this window, so the id list doesn't grow every sync
  const liveIds = new Set(rosters.map((r) => Number(r.Id)));
  const inWindow = new Set(shiftRows.map((r) => r.id as string));
  const staleMap = (mapRows as Row[]).filter((r) => r.kind === 'roster' && inWindow.has(r.local_id) && !liveIds.has(Number(r.deputy_id))).map((r) => r.deputy_id);
  await chunked(staleMap, async (c) => { await must(db.from('rs_deputy_map').delete().eq('business_id', biz).eq('kind', 'roster').in('deputy_id', c), 'tidy map'); }, 200);
  log.shifts = shiftRows.length; log.shifts_relinked = relinked; log.map_tidied = staleMap.length; log.shifts_kept_matside = keptMatside;

  // Timesheets
  const tsSince = Math.floor(Date.now() / 1000) - (light ? 3 : 400) * 86400;
  const sheets = await all(env, 'Timesheet', light ? { s1: { field: 'StartTime', type: 'ge', data: tsSince } } : {}, 20000);
  const tsState = new Map((await every(() => db.from('rs_timesheets').select('id, edit_reason, status').eq('business_id', biz).gte('clock_in', unix(tsSince)).order('id'), 'ts')).map((t) => [t.id, t]));
  const allTs = light ? null : new Set((await every(() => db.from('rs_timesheets').select('id').eq('business_id', biz).order('id'), 'ts all')).map((t) => t.id));
  // A timesheet already in Matside is only updated from Deputy (clock-out, break, approval) while nobody has
  // edited or approved it in Matside; Matside edits always record their own reason.
  const untouched = (id: string) => { const t = tsState.get(id); return !!t && t.edit_reason === 'Imported from Deputy' && t.status !== 'approved'; };
  const exists = (id: string) => tsState.has(id) || !!allTs?.has(id);
  let tsUpdated = 0, tsSkippedOpen = 0;
  // Matside allows one open clock-in per person: who already has one open (and which)
  const openNow = new Map(((await must(db.from('rs_timesheets').select('id, member_id').eq('business_id', biz).is('clock_out', null), 'open timesheets')) as Row[]).map((t) => [t.member_id, t.id]));
  const tsRows: Row[] = [];
  const worked = new Map<string, Set<string>>();
  for (const t of sheets) {
    if (t.Discarded || t.IsLeave) continue;
    const mem = memOf(t.Employee); const area = (t.Roster && shiftArea.get(map.get(`roster:${t.Roster}`) || '')) || areaOf(t.OperationalUnit); if (!mem || !area) continue;
    const open = !!t.IsInProgress;
    if (!open && !(t.EndTime > t.StartTime)) continue;
    const id = idFor('timesheet', t.Id);
    if (exists(id) && !untouched(id)) continue; // never overwrite a timesheet changed in Matside
    if (open) { const o = openNow.get(mem); if (o && o !== id) { tsSkippedOpen++; continue; } openNow.set(mem, id); }
    else if (openNow.get(mem) === id) openNow.delete(mem);
    if (exists(id)) tsUpdated++;
    tsRows.push({ id, business_id: biz, member_id: mem, shift_id: t.Roster ? map.get(`roster:${t.Roster}`) || null : null, location_id: areaLoc.get(area), area_id: area,
      clock_in: unix(t.StartTime), clock_out: open ? null : unix(t.EndTime), break_minutes: breakMins(t.Mealbreak), source: 'manual',
      status: open ? 'open' : t.TimeApproved ? 'approved' : 'pending', notes: [t.EmployeeComment, t.SupervisorComment].filter(Boolean).join(' / ') || null,
      edit_reason: 'Imported from Deputy', approved_at: t.TimeApproved ? (t.Modified || null) : null });
    if (!worked.has(mem)) worked.set(mem, new Set()); worked.get(mem)!.add(areaLoc.get(area)!);
  }
  await chunked(tsRows, async (c) => { await must(db.from('rs_timesheets').upsert(c, { onConflict: 'id' }), 'save timesheets'); });
  await flushMap();
  log.timesheets = tsRows.length - tsUpdated; log.timesheets_updated = tsUpdated; log.timesheets_skipped_open = tsSkippedOpen;

  // Which locations and areas each person works in (from their shifts and timesheets)
  const memAreas = new Set<string>();
  for (const s of shiftRows) if (s.member_id) { memAreas.add(`${s.member_id}|${s.area_id}`); if (!worked.has(s.member_id)) worked.set(s.member_id, new Set()); worked.get(s.member_id)!.add(s.location_id); }
  for (const t of tsRows) memAreas.add(`${t.member_id}|${t.area_id}`);
  const ml = [...worked].flatMap(([m, ls]) => [...ls].map((l) => ({ member_id: m, location_id: l })));
  const ma = [...memAreas].map((k) => { const [member_id, area_id] = k.split('|'); return { member_id, area_id }; });
  if (ml.length) await must(db.from('rs_member_locations').upsert(ml, { onConflict: 'member_id,location_id', ignoreDuplicates: true }), 'staff locations');
  if (ma.length) await must(db.from('rs_member_areas').upsert(ma, { onConflict: 'member_id,area_id', ignoreDuplicates: true }), 'staff areas');
  log.staff_locations = ml.length; log.staff_areas = ma.length;

  if (light) return log;

  // Leave types and requests
  const rules = await all(env, 'LeaveRules');
  const types = await must(db.from('rs_leave_types').select('id, name').eq('business_id', biz), 'leave types') as Row[];
  const key = (n: string) => /annual|vacation/i.test(n) ? 'annual' : /personal|sick|carer/i.test(n) ? 'personal' : /long service/i.test(n) ? 'long' : /unpaid/i.test(n) ? 'unpaid' : n.toLowerCase();
  const typeRows: Row[] = [];
  for (const r of rules) {
    if (!map.has(`leaverule:${r.Id}`)) { const m = types.find((t) => key(t.name) === key(r.Name)); if (m) map.set(`leaverule:${r.Id}`, m.id); }
    const id = idFor('leaverule', r.Id);
    if (!types.some((t) => t.id === id)) typeRows.push({ id, business_id: biz, name: r.Name.replace(/\s*\(.*\)$/, ''), paid: !!r.PaidLeave, archived: !r.Visible });
  }
  if (typeRows.length) await must(db.from('rs_leave_types').insert(typeRows), 'leave types');
  const leaves = await all(env, 'Leave');
  const ST: Record<number, string> = { 0: 'pending', 1: 'approved', 2: 'declined', 3: 'cancelled' };
  const leaveRows: Row[] = [];
  for (const l of leaves) {
    const mem = memOf(l.Employee); const lt = map.get(`leaverule:${l.LeaveRule}`); if (!mem || !lt) continue;
    const sd = dateOnly(l.StartTimeLocalized || l.DateStart)!, ed = dateOnly(l.EndTimeLocalized || l.DateEnd)!;
    leaveRows.push({ id: idFor('leave', l.Id), business_id: biz, member_id: mem, leave_type_id: lt, start_date: sd, end_date: ed < sd ? sd : ed, hours: Math.max(0, Number(l.TotalHours) || 0),
      reason: l.Comment || null, status: ST[l.Status] || 'pending', decision_note: l.ApprovalComment || null, created_at: l.Created });
  }
  if (leaveRows.length) await must(db.from('rs_leave_requests').upsert(leaveRows, { onConflict: 'id' }), 'leave requests');
  await flushMap();
  log.leave_types_added = typeRows.length; log.leave_requests = leaveRows.length;

  // Training records become qualifications (skipped when switched off, or for qualifications deleted in Matside)
  if (opts.training !== false) {
    const [mods, recs] = await Promise.all([all(env, 'TrainingModule'), all(env, 'TrainingRecord')]);
    const liveQ = new Set(((await must(db.from('rs_qual_types').select('id').eq('business_id', biz), 'qual types')) as Row[]).map((r) => r.id));
    const keepMod = (id: number) => { const was = map.get(`module:${id}`); return !was || liveQ.has(was); };
    const qt = mods.filter((m) => keepMod(m.Id)).map((m) => ({ id: idFor('module', m.Id), business_id: biz, name: m.Title, expires: (m.RenewalPeriodMonths || 0) > 0 }));
    if (qt.length) await must(db.from('rs_qual_types').upsert(qt, { onConflict: 'id' }), 'qualification types');
    const okType = new Set(qt.map((q) => q.id));
    const qr = recs.filter((r) => memOf(r.Employee) && okType.has(map.get(`module:${r.Module}`) || '') && r.Active !== false).map((r) => ({ id: idFor('training', r.Id), business_id: biz, member_id: memOf(r.Employee), type_id: map.get(`module:${r.Module}`), issued_on: dateOnly(r.TrainingDate), expires_on: dateOnly(r.ExpiryDate), number: r.Comment || null }));
    if (qr.length) await must(db.from('rs_member_quals').upsert(qr, { onConflict: 'id' }), 'qualifications');
    await flushMap();
    log.qualification_types = qt.length; log.qualifications = qr.length;
  }

  // Availability: repeating entries become weekly rules, one-off entries in the next 8 weeks become dated ones
  const av = await all(env, 'EmployeeAvailability', {}, 20000);
  const horizon = Date.now() + 56 * 86400000;
  const seen = new Set<string>(); const avRows: Row[] = [];
  for (const a of av) {
    const mem = memOf(a.Employee); if (!mem || !a.StartTimeLocalized) continue;
    const st = String(a.StartTimeLocalized), en = String(a.EndTimeLocalized);
    const allDay = st.slice(11, 16) === '00:00' && (en.slice(11, 16) === '00:00' || en.slice(11, 16) === '23:59');
    const times = allDay ? { start_time: null, end_time: null } : { start_time: st.slice(11, 16), end_time: en.slice(11, 16) === '00:00' ? '23:59' : en.slice(11, 16) };
    if (a.Schedule) {
      const wd = new Date(st.slice(0, 10) + 'T12:00:00Z').getUTCDay();
      const k = `${mem}|${a.Schedule}|${wd}|${times.start_time}`; if (seen.has(k)) continue; seen.add(k);
      avRows.push({ id: idFor('availsched', Number(a.Schedule) * 10 + wd), business_id: biz, member_id: mem, kind: 'unavailable', weekday: wd, on_date: null, ...times, note: a.Comment || null });
    } else {
      const d = new Date(st).getTime(); if (d < Date.now() - 86400000 || d > horizon) continue;
      avRows.push({ id: idFor('avail', a.Id), business_id: biz, member_id: mem, kind: 'unavailable', weekday: null, on_date: st.slice(0, 10), ...times, note: a.Comment || null });
    }
  }
  if (avRows.length) await chunked(avRows, async (c) => { await must(db.from('rs_availability').upsert(c, { onConflict: 'id' }), 'availability'); });
  await flushMap();
  log.availability = avRows.length;

  // Newsfeed posts (no read confirmation, so nobody is notified)
  const memos = await all(env, 'Memo');
  const posts = memos.filter((m) => m.Active && m.Content).map((m) => ({ id: idFor('memo', m.Id), business_id: biz, author_id: userToMember.get(m.Creator) || null, body: String(m.Title ? `${m.Title}\n\n` : '') + String(m.Content).replace(/<[^>]+>/g, '').trim(), requires_ack: false, created_at: m.Created }));
  if (posts.length) await must(db.from('rs_posts').upsert(posts, { onConflict: 'id' }), 'posts');
  await flushMap();
  log.posts = posts.length;
  return log;
}

Deno.serve(async (req) => {
  if (!(await authorised(req))) return json({ error: 'Not allowed' }, 401);
  const body = await req.json().catch(() => ({}));
  const env = deputyEnv();
  if (!env.base && body.business) {
    const { data: b } = await db.from('rs_businesses').select('settings').eq('id', body.business).maybeSingle();
    const u = (b?.settings as Record<string, string> | null)?.deputy_url;
    if (u) env.base = u;
  }
  if (typeof body.base === 'string' && /^https:\/\/[a-z0-9-]+\.[a-z]{2}\.deputy\.com$/.test(body.base)) env.base = body.base;
  if (body.action === 'find') {
    // Try likely install addresses for this key
    const tries: Record<string, unknown> = {};
    for (const b of (body.candidates as string[]) || []) {
      if (!/^https:\/\/[a-z0-9-]+\.[a-z]{2}\.deputy\.com$/.test(b)) continue;
      try {
        const r = await fetch(`${b}/api/v1/me`, { headers: { Authorization: `Bearer ${env.token}`, Accept: 'application/json' }, redirect: 'manual' });
        tries[b] = r.status;
        if (r.status === 200) { const j = await r.json(); return json({ found: b, name: j.Name, company: j.Company, tries }); }
      } catch (e) { tries[b] = (e as Error).message.slice(0, 60); }
    }
    return json({ found: null, tries });
  }
  if (body.action === 'probe') {
    const out: Record<string, unknown> = { names: env.names, has_token: !!env.token, token_len: env.token?.length, base: env.base || null };
    if (env.token && env.base) {
      const r = await fetch(`${env.base}/api/v1/me`, { headers: { Authorization: `Bearer ${env.token}`, Accept: 'application/json' } });
      const t = await r.text();
      out.me_status = r.status;
      try { const j = JSON.parse(t); out.me = { Name: j.Name, Company: j.Company, Portfolio: j.Portfolio, UserId: j.UserId, EmployeeId: j.EmployeeId, Permissions: Array.isArray(j.Permissions) ? j.Permissions.length : undefined }; } catch { out.me_text = t.slice(0, 200); }
    }
    return json(out);
  }
  if (!env.token || !env.base) return json({ error: 'Deputy key or address missing', names: env.names }, 400);
  if (body.action === 'read') {
    const objs: string[] = body.objects || ['Company', 'OperationalUnit', 'Employee', 'Contact', 'EmployeeRole', 'Roster', 'Timesheet', 'Leave', 'LeaveRules', 'TrainingModule', 'TrainingRecord', 'Memo', 'EmployeeAgreement', 'PayRules', 'Task', 'EmployeeAvailability'];
    const out: Record<string, unknown> = {};
    for (const o of objs) {
      try {
        const rows = await all(env, o, body.search?.[o] || {}, body.limit || 20000);
        if (Array.isArray(body.fields)) { out[o] = rows.map((r) => Object.fromEntries((body.fields as string[]).map((f) => [f, r[f]]))); continue; }
        out[o] = { count: rows.length, fields: rows[0] ? Object.keys(rows[0]).filter((k) => k !== '_DPMetaData') : [], sample: rows[0] ? Object.fromEntries(Object.entries(rows[0]).filter(([k]) => k !== '_DPMetaData').map(([k, v]) => [k, trim(v)])) : null };
      } catch (e) { out[o] = { error: (e as Error).message }; }
    }
    return json(out);
  }
  if (body.action === 'push_ts') {
    if (!body.business || !body.timesheet_id) return json({ error: 'business and timesheet_id required' }, 400);
    return json(await pushTimesheet(env, body.business, body.timesheet_id));
  }
  if (body.action === 'push_shift') {
    if (!body.business || !body.shift_id) return json({ error: 'business and shift_id required' }, 400);
    return json(await pushShift(env, body.business, body.shift_id, body.op === 'delete' ? 'delete' : 'save', body.deputy_id ? Number(body.deputy_id) : undefined));
  }
  if (body.action === 'import') {
    if (!body.business) return json({ error: 'business required' }, 400);
    try { return json({ ok: true, ...(await runImport(env, body.business, body)) }); }
    catch (e) { return json({ error: (e as Error).message }, 500); }
  }
  return json({ error: 'Unknown action' }, 400);
});


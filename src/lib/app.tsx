'use client';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { can as canDo, type PermKey, type Perms } from './perms';
import type { Session } from '@supabase/supabase-js';
import { supabase, callAmaOs } from './supabase';
import { IN_AMAOS } from './amaos';
import type { Area, Business, Location, Member, MemberPrivate, Role } from './types';
import { payFor, payForWeek, type PayResult, type PayRules, type WorkBlock } from './pay';
import { startOfWeek, localDate } from './time';

export interface PayTemplate { id: string; business_id: string; name: string; description: string | null; rules: Partial<PayRules>; is_default: boolean }
export interface PayInfo { base_rate: number; pay_template_id: string | null; junior_override: boolean; payroll_id?: string | null }

interface AppState {
  ready: boolean;
  session: Session | null;
  businesses: Business[];
  business: Business | null;
  setBusinessId: (id: string) => void;
  /** The location picked at the top of the app ('' means all locations). */
  locationId: string;
  setLocationId: (id: string) => void;
  /** Can the signed-in person do this themselves? Managers always can. */
  can: (key: PermKey) => boolean;
  me: Member | null;
  role: Role | null;
  isSuper: boolean;
  isAdmin: boolean;
  isManager: boolean;
  canSeePay: boolean;
  locations: Location[];
  areas: Area[];
  members: Member[];
  privates: Record<string, MemberPrivate>;
  pay: Record<string, number>;
  payInfo: Record<string, PayInfo>;
  templates: PayTemplate[];
  holidays: Map<string, string>;
  /** Award-aware pay for one member's blocks of work (weekly overtime tracked across them). */
  payBlocks: (memberId: string, blocks: (WorkBlock & { id: string })[]) => Map<string, PayResult>;
  payOne: (memberId: string, block: WorkBlock, priorWeekHours?: number) => PayResult | null;
  memberLocations: Record<string, string[]>;
  memberAreas: Record<string, string[]>;
  /** Locations I can manage (rosters, timesheets). */
  managedLocationIds: string[];
  /** Areas I can manage. */
  managedAreaIds: string[];
  reload: () => Promise<void>;
  toast: (msg: string, kind?: 'ok' | 'error') => void;
}

const Ctx = createContext<AppState | null>(null);
export const useApp = () => {
  const v = useContext(Ctx);
  if (!v) throw new Error('useApp outside provider');
  return v;
};

const LS_KEY = 'matside-business';

export function AppProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  const [isSuper, setIsSuper] = useState(false);
  const [businesses, setBusinesses] = useState<Business[]>([]);
  const [businessId, setBusinessIdState] = useState<string | null>(null);
  const [locationId, setLocationIdState] = useState('');
  const [locations, setLocations] = useState<Location[]>([]);
  const [areas, setAreas] = useState<Area[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [privates, setPrivates] = useState<Record<string, MemberPrivate>>({});
  const [pay, setPay] = useState<Record<string, number>>({});
  const [payInfo, setPayInfo] = useState<Record<string, PayInfo>>({});
  const [templates, setTemplates] = useState<PayTemplate[]>([]);
  const [holidays, setHolidays] = useState<Map<string, string>>(new Map());
  const [memberLocations, setML] = useState<Record<string, string[]>>({});
  const [memberAreas, setMA] = useState<Record<string, string[]>>({});
  const [toasts, setToasts] = useState<{ id: number; msg: string; kind: string }[]>([]);

  const toast = useCallback((msg: string, kind: 'ok' | 'error' = 'ok') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, msg, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 6000 : 3000);
  }, []);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      if (!data.session) setReady(true);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => {
      setSession(s);
      if (!s) { setBusinesses([]); setReady(true); }
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  const userId = session?.user.id;

  const loadBusinesses = useCallback(async () => {
    if (!userId) return;
    // Inside AMA OS: AMA OS accepts this person's Matside invite for them (matched to their AMA OS staff record by email or mobile)
    if (IN_AMAOS) await callAmaOs({ act: 'mslink' });
    await supabase.rpc('rs_claim_invites');
    const [{ data: biz }, { data: pa }] = await Promise.all([
      supabase.from('rs_businesses').select('*').order('name'),
      supabase.from('rs_platform_admins').select('user_id').eq('user_id', userId),
    ]);
    const list = (biz || []) as Business[];
    setIsSuper(!!pa?.length);
    setBusinesses(list);
    const saved = typeof window !== 'undefined' ? localStorage.getItem(LS_KEY) : null;
    setBusinessIdState((cur) => {
      const pick = [cur, saved].find((x) => x && list.some((b) => b.id === x)) || list[0]?.id || null;
      return pick;
    });
    if (!list.length) setReady(true);
  }, [userId]);

  useEffect(() => { loadBusinesses(); }, [loadBusinesses]);

  const loadBusinessData = useCallback(async () => {
    if (!businessId) return;
    const b = businessId;
    const [l, a, m, p, pr, ml, ma, pt, ph] = await Promise.all([
      supabase.from('rs_locations').select('*').eq('business_id', b).order('name'),
      supabase.from('rs_areas').select('*').eq('business_id', b).order('sort_order').order('name'),
      supabase.from('rs_members').select('*').eq('business_id', b).order('display_name'),
      supabase.from('rs_member_private').select('*').eq('business_id', b),
      supabase.from('rs_member_pay').select('member_id, base_rate, pay_template_id, junior_override, payroll_id').eq('business_id', b),
      supabase.from('rs_member_locations').select('member_id, location_id'),
      supabase.from('rs_member_areas').select('member_id, area_id'),
      supabase.from('rs_pay_templates').select('*').eq('business_id', b).order('name'),
      supabase.from('rs_public_holidays').select('business_id, region, on_date, name'),
    ]);
    setTemplates((pt.data || []) as PayTemplate[]);
    const region = (((businesses.find((x) => x.id === b)?.settings || {}) as Record<string, unknown>).region as string) || 'NSW';
    setHolidays(new Map(((ph.data || []) as { business_id: string | null; region: string; on_date: string; name: string }[])
      .filter((h) => h.business_id === b || (!h.business_id && h.region === region)).map((h) => [h.on_date, h.name])));
    setLocations((l.data || []) as Location[]);
    setAreas((a.data || []) as Area[]);
    const mem = (m.data || []) as Member[];
    setMembers(mem);
    const ids = new Set(mem.map((x) => x.id));
    setPrivates(Object.fromEntries(((p.data || []) as MemberPrivate[]).map((x) => [x.member_id, x])));
    const prRows = (pr.data || []) as { member_id: string; base_rate: number; pay_template_id: string | null; junior_override: boolean; payroll_id: string | null }[];
    setPay(Object.fromEntries(prRows.map((x) => [x.member_id, Number(x.base_rate)])));
    setPayInfo(Object.fromEntries(prRows.map((x) => [x.member_id, { base_rate: Number(x.base_rate), pay_template_id: x.pay_template_id, junior_override: x.junior_override, payroll_id: x.payroll_id }])));
    const mlm: Record<string, string[]> = {};
    for (const r of (ml.data || []) as { member_id: string; location_id: string }[]) if (ids.has(r.member_id)) (mlm[r.member_id] ||= []).push(r.location_id);
    const mam: Record<string, string[]> = {};
    for (const r of (ma.data || []) as { member_id: string; area_id: string }[]) if (ids.has(r.member_id)) (mam[r.member_id] ||= []).push(r.area_id);
    setML(mlm); setMA(mam);
    setReady(true);
  }, [businessId, businesses]);

  useEffect(() => { loadBusinessData(); }, [loadBusinessData]);

  const setBusinessId = (id: string) => {
    localStorage.setItem(LS_KEY, id);
    setBusinessIdState(id);
  };
  // Remember the chosen location per business
  useEffect(() => {
    if (!businessId) return;
    try { setLocationIdState(localStorage.getItem(`matside-loc-${businessId}`) || ''); } catch { setLocationIdState(''); }
  }, [businessId]);
  useEffect(() => {
    if (locationId && locations.length && !locations.some((l) => l.id === locationId && !l.archived)) setLocationIdState('');
  }, [locationId, locations]);
  const setLocationId = useCallback((id: string) => {
    setLocationIdState(id);
    try { if (businessId) localStorage.setItem(`matside-loc-${businessId}`, id); } catch { /* ignore */ }
  }, [businessId]);

  const value = useMemo<AppState>(() => {
    const business = businesses.find((b) => b.id === businessId) || null;
    const me = members.find((m) => m.user_id === userId && m.status !== 'archived') || null;
    const role: Role | null = isSuper ? 'super_admin' : me?.role ?? null;
    const isAdmin = role === 'super_admin' || role === 'system_admin';
    const isManager = isAdmin || role === 'location_manager' || role === 'supervisor';
    const canSeePay = isAdmin || role === 'advisor' || !!me?.can_see_pay;
    let managedLocationIds: string[] = [];
    let managedAreaIds: string[] = [];
    if (isAdmin) {
      managedLocationIds = locations.map((l) => l.id);
      managedAreaIds = areas.map((a) => a.id);
    } else if (role === 'location_manager' && me) {
      managedLocationIds = memberLocations[me.id] || [];
      managedAreaIds = areas.filter((a) => managedLocationIds.includes(a.location_id)).map((a) => a.id);
    } else if (role === 'supervisor' && me) {
      managedAreaIds = memberAreas[me.id] || [];
      managedLocationIds = [...new Set(areas.filter((a) => managedAreaIds.includes(a.id)).map((a) => a.location_id))];
    }
    const tz = business?.timezone || 'Australia/Sydney';
    const ws = business?.week_start ?? 1;
    const personFor = (memberId: string) => {
      const info = payInfo[memberId];
      const m = members.find((x) => x.id === memberId);
      if (!info || !m) return null;
      const tpl = templates.find((t) => t.id === info.pay_template_id) || templates.find((t) => t.is_default);
      return { person: { employment_type: m.employment_type, base_rate: info.base_rate, dob: privates[memberId]?.dob, junior_override: info.junior_override }, rules: tpl?.rules };
    };
    const payBlocks = (memberId: string, blocks: (WorkBlock & { id: string })[]) => {
      const pf = personFor(memberId);
      if (!pf) return new Map<string, PayResult>();
      return payForWeek(blocks, pf.person, pf.rules, { tz, holidays, weekKey: (iso) => startOfWeek(localDate(iso, tz), ws) });
    };
    const payOne = (memberId: string, block: WorkBlock, priorWeekHours = 0) => {
      const pf = personFor(memberId);
      return pf ? payFor(block, pf.person, pf.rules, { tz, holidays, priorWeekHours }) : null;
    };
    const permDefaults = ((business?.settings as Record<string, unknown> | undefined)?.perms || {}) as Perms;
    const can = (key: PermKey) => isManager || canDo(me, permDefaults, key);
    return {
      can,
      payInfo, templates, holidays, payBlocks, payOne,
      ready, session, businesses, business, setBusinessId, locationId, setLocationId, me, role, isSuper, isAdmin, isManager, canSeePay,
      locations, areas, members, privates, pay, memberLocations, memberAreas, managedLocationIds, managedAreaIds,
      reload: async () => { await loadBusinesses(); await loadBusinessData(); },
      toast,
    };
  }, [ready, session, businesses, businessId, locationId, setLocationId, members, userId, isSuper, locations, areas, privates, pay, payInfo, templates, holidays, memberLocations, memberAreas, loadBusinesses, loadBusinessData, toast]);

  return (
    <Ctx.Provider value={value}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => <div key={t.id} className={`toast ${t.kind}`}>{t.msg}</div>)}
      </div>
    </Ctx.Provider>
  );
}

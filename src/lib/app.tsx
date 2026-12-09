'use client';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from './supabase';
import type { Area, Business, Location, Member, MemberPrivate, Role } from './types';

interface AppState {
  ready: boolean;
  session: Session | null;
  businesses: Business[];
  business: Business | null;
  setBusinessId: (id: string) => void;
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
  const [locations, setLocations] = useState<Location[]>([]);
  const [areas, setAreas] = useState<Area[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [privates, setPrivates] = useState<Record<string, MemberPrivate>>({});
  const [pay, setPay] = useState<Record<string, number>>({});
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
    const [l, a, m, p, pr, ml, ma] = await Promise.all([
      supabase.from('rs_locations').select('*').eq('business_id', b).order('name'),
      supabase.from('rs_areas').select('*').eq('business_id', b).order('sort_order').order('name'),
      supabase.from('rs_members').select('*').eq('business_id', b).order('display_name'),
      supabase.from('rs_member_private').select('*').eq('business_id', b),
      supabase.from('rs_member_pay').select('member_id, base_rate').eq('business_id', b),
      supabase.from('rs_member_locations').select('member_id, location_id'),
      supabase.from('rs_member_areas').select('member_id, area_id'),
    ]);
    setLocations((l.data || []) as Location[]);
    setAreas((a.data || []) as Area[]);
    const mem = (m.data || []) as Member[];
    setMembers(mem);
    const ids = new Set(mem.map((x) => x.id));
    setPrivates(Object.fromEntries(((p.data || []) as MemberPrivate[]).map((x) => [x.member_id, x])));
    setPay(Object.fromEntries((pr.data || []).map((x: { member_id: string; base_rate: number }) => [x.member_id, Number(x.base_rate)])));
    const mlm: Record<string, string[]> = {};
    for (const r of (ml.data || []) as { member_id: string; location_id: string }[]) if (ids.has(r.member_id)) (mlm[r.member_id] ||= []).push(r.location_id);
    const mam: Record<string, string[]> = {};
    for (const r of (ma.data || []) as { member_id: string; area_id: string }[]) if (ids.has(r.member_id)) (mam[r.member_id] ||= []).push(r.area_id);
    setML(mlm); setMA(mam);
    setReady(true);
  }, [businessId]);

  useEffect(() => { loadBusinessData(); }, [loadBusinessData]);

  const setBusinessId = (id: string) => {
    localStorage.setItem(LS_KEY, id);
    setBusinessIdState(id);
  };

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
    return {
      ready, session, businesses, business, setBusinessId, me, role, isSuper, isAdmin, isManager, canSeePay,
      locations, areas, members, privates, pay, memberLocations, memberAreas, managedLocationIds, managedAreaIds,
      reload: async () => { await loadBusinesses(); await loadBusinessData(); },
      toast,
    };
  }, [ready, session, businesses, businessId, members, userId, isSuper, locations, areas, privates, pay, memberLocations, memberAreas, loadBusinesses, loadBusinessData, toast]);

  return (
    <Ctx.Provider value={value}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => <div key={t.id} className={`toast ${t.kind}`}>{t.msg}</div>)}
      </div>
    </Ctx.Provider>
  );
}

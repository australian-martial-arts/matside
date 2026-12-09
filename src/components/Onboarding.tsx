'use client';
import { useEffect, useState } from 'react';
import { useApp } from '@/lib/app';
import { supabase } from '@/lib/supabase';

export type Step = { key: string; label: string; done: boolean; href: string; optional?: boolean };

/** Works out a staff member's onboarding steps from what they've already done. */
export function useOnboarding() {
  const app = useApp();
  const me = app.me;
  const [steps, setSteps] = useState<Step[] | null>(null);
  useEffect(() => {
    if (!me || !app.business) return;
    const b = app.business.id;
    Promise.all([
      supabase.rpc('rs_my_pin_set', { b }),
      supabase.from('rs_documents').select('id, title').eq('business_id', b).eq('share_new_hires', true),
      supabase.from('rs_document_acks').select('document_id').eq('member_id', me.id),
      supabase.from('rs_qual_types').select('id, name, required_area_ids').eq('business_id', b).eq('archived', false),
      supabase.from('rs_member_quals').select('type_id').eq('member_id', me.id),
      supabase.from('rs_availability').select('id', { count: 'exact', head: true }).eq('member_id', me.id),
    ]).then(([pin, docs, acks, qt, mq, av]) => {
      const p = app.privates[me.id];
      const myAreas = new Set([...(app.memberAreas[me.id] || [])]);
      const needQuals = ((qt.data || []) as { id: string; name: string; required_area_ids: string[] }[])
        .filter((q) => q.required_area_ids.length && (myAreas.size === 0 || q.required_area_ids.some((a) => myAreas.has(a))));
      const have = new Set(((mq.data || []) as { type_id: string }[]).map((x) => x.type_id));
      const acked = new Set(((acks.data || []) as { document_id: string }[]).map((x) => x.document_id));
      const docList = (docs.data || []) as { id: string; title: string }[];
      setSteps([
        { key: 'phone', label: 'Add your mobile number', done: !!p?.phone, href: '/account/' },
        { key: 'emergency', label: 'Add an emergency contact', done: !!(p?.emergency_name && p?.emergency_phone), href: '/account/' },
        { key: 'pin', label: 'Set your kiosk PIN', done: !!pin.data, href: '/account/' },
        ...(needQuals.length ? [{ key: 'quals', label: `Upload ${needQuals.map((q) => q.name).join(', ')}`, done: needQuals.every((q) => have.has(q.id)), href: '/account/' }] : []),
        ...docList.map((d) => ({ key: `doc-${d.id}`, label: `Read "${d.title}"`, done: acked.has(d.id), href: '/documents/' })),
        { key: 'avail', label: 'Tell us when you can’t work', done: (av.count || 0) > 0, href: '/leave/', optional: true },
      ]);
    });
  }, [me, app.business, app.privates, app.memberAreas]);
  return steps;
}

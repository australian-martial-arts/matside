'use client';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useApp } from '@/lib/app';
import { Loading } from '@/components/ui';

export default function Home() {
  const app = useApp();
  const router = useRouter();
  useEffect(() => {
    if (!app.ready) return;
    if (!app.session) router.replace('/login/');
    else if (!app.businesses.length) router.replace('/setup/');
    else if (app.business && app.role) router.replace(app.isManager ? '/today/' : app.role === 'advisor' ? '/timesheets/' : '/me/');
  }, [app.ready, app.session, app.businesses.length, app.business, app.role, app.isManager, router]);
  return <Loading />;
}

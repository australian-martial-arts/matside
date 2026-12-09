'use client';
import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Shell, PageHead } from '@/components/Shell';
import { Field, Loading, Modal, Stat } from '@/components/ui';
import { useApp } from '@/lib/app';
import { supabase, errMsg } from '@/lib/supabase';

type Biz = { id: string; name: string; timezone: string; created_at: string; staff: number; invited: number; locations: number; on_now: number; shifts_week: number; open_shifts: number; drafts: number; pending_ts: number; pending_leave: number; push_devices: number; last_activity: string | null };
type Job = { name: string; schedule: string; active: boolean; last_status: string | null; last_run: string | null; last_error: string | null; failed_24h: number };
type Overview = {
  businesses: Biz[]; jobs: Job[]; users: number; signins_7d: number;
  delivery: { sent_24h: number; failed_24h: number; waiting: number; by_channel: Record<string, number>; recent_failures: { id: string; channel: string; to_name: string | null; subject: string | null; error: string | null; created_at: string }[] };
  admins: { user_id: string; email: string; last_sign_in_at: string | null }[];
  audit: { at: string; action: string; table_name: string; reason: string | null; business: string | null; actor: string | null }[];
};

const JOB_LABEL: Record<string, string> = { 'rs-late-alerts': 'Late clock-in alerts', 'rs-qual-alerts': 'Qualification expiry alerts', 'rs-daily-summary': 'End-of-day summary', 'rs-send': 'Email, text and push sender' };
const TABLE_LABEL: Record<string, string> = { rs_shifts: 'shift', rs_timesheets: 'timesheet', rs_members: 'staff member', rs_leave_requests: 'leave request', rs_member_pay: 'pay rate', rs_businesses: 'business', rs_locations: 'location', rs_areas: 'area' };
const ago = (iso: string | null) => {
  if (!iso) return 'never';
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 1) return 'just now'; if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60); if (h < 48) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
};

export default function PlatformPage() { return <Shell need="super"><Platform /></Shell>; }

function Platform() {
  const app = useApp();
  const router = useRouter();
  const [o, setO] = useState<Overview | null>(null);
  const [email, setEmail] = useState('');
  const [bc, setBc] = useState<{ title: string; body: string; business: string } | null>(null);
  const [newBiz, setNewBiz] = useState<{ name: string; tz: string } | null>(null);
  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('rs_platform_overview');
    if (error) return app.toast(errMsg(error), 'error');
    setO(data as Overview);
  }, [app]);
  useEffect(() => { load(); const t = setInterval(load, 30000); return () => clearInterval(t); }, [load]);
  if (!o) return <Loading />;

  const call = async (fn: string, args: Record<string, unknown>, ok: (d: unknown) => string) => {
    const { data, error } = await supabase.rpc(fn, args);
    if (error) return app.toast(errMsg(error), 'error');
    app.toast(ok(data)); load();
  };
  const tot = o.businesses.reduce((a, b) => ({ staff: a.staff + b.staff, on: a.on + b.on_now, ts: a.ts + b.pending_ts }), { staff: 0, on: 0, ts: 0 });
  const unhealthy = o.jobs.filter((j) => j.failed_24h > 0 || !j.active).length + (o.delivery.failed_24h > 0 ? 1 : 0);

  return (
    <div>
      <PageHead title="Super admin" action={<><button onClick={() => setBc({ title: '', body: '', business: '' })}>Send announcement</button><button className="primary" onClick={() => setNewBiz({ name: '', tz: 'Australia/Sydney' })}>New business</button></>} />
      <div className="stats">
        <Stat k="Businesses" v={o.businesses.length} />
        <Stat k="Staff" v={tot.staff} />
        <Stat k="Signed in this week" v={`${o.signins_7d} of ${o.users}`} />
        <Stat k="Clocked in now" v={tot.on} />
        <Stat k="Timesheets to approve" v={tot.ts} />
        <Stat k="System" v={unhealthy ? `${unhealthy} issue${unhealthy === 1 ? '' : 's'}` : 'Healthy'} />
      </div>

      <div className="card flush" style={{ marginBottom: 14 }}>
        <div style={{ padding: '16px 18px 4px' }}><h2>Businesses</h2></div>
        <div className="table-wrap"><table className="t">
          <thead><tr><th>Business</th><th>Staff</th><th>Not signed up</th><th>On now</th><th>Shifts next 7 days</th><th>Open</th><th>Drafts</th><th>To approve</th><th>Phones with push</th><th>Last activity</th><th /></tr></thead>
          <tbody>{o.businesses.map((b) => (
            <tr key={b.id}>
              <td><strong>{b.name}</strong><div className="small muted">{b.locations} location{b.locations === 1 ? '' : 's'}, {b.timezone}</div></td>
              <td>{b.staff}</td><td>{b.invited || '–'}</td><td>{b.on_now || '–'}</td><td>{b.shifts_week}</td><td>{b.open_shifts || '–'}</td>
              <td>{b.drafts ? <span className="badge warn">{b.drafts} unpublished</span> : '–'}</td>
              <td>{b.pending_ts + b.pending_leave || '–'}</td><td>{b.push_devices}</td><td className="nowrap">{ago(b.last_activity)}</td>
              <td className="nowrap"><button className="sm" onClick={() => { app.setBusinessId(b.id); router.push('/today/'); }}>Open</button></td>
            </tr>))}</tbody>
        </table></div>
      </div>

      <div className="grid2" style={{ alignItems: 'start' }}>
        <div className="card">
          <div className="card-title"><h2>Scheduled jobs</h2></div>
          {o.jobs.map((j) => (
            <div key={j.name} className="row" style={{ padding: '10px 0', borderTop: '1px solid var(--line-2)' }}>
              <div className="grow">
                <div style={{ fontWeight: 600 }}>{JOB_LABEL[j.name] || j.name}</div>
                <div className="small muted">Last ran {ago(j.last_run)}{j.last_status ? `, ${j.last_status}` : ''}{j.failed_24h ? `. ${j.failed_24h} failed today` : ''}</div>
                {j.last_error && <div className="small" style={{ color: 'var(--bad)' }}>{j.last_error}</div>}
              </div>
              <span className={`badge ${!j.active ? 'bad' : j.failed_24h ? 'warn' : 'ok'}`}>{!j.active ? 'Off' : j.failed_24h ? 'Errors' : 'OK'}</span>
              <button className="sm" onClick={() => call('rs_platform_run_job', { p_job: j.name }, () => `${JOB_LABEL[j.name] || j.name} ran`)}>Run now</button>
            </div>
          ))}
        </div>

        <div className="card">
          <div className="card-title"><h2>Emails, texts and push</h2>{o.delivery.failed_24h > 0 && <button className="sm" onClick={() => call('rs_platform_retry_failed', {}, (n) => `Retrying ${n} message${n === 1 ? '' : 's'}`)}>Retry failed</button>}</div>
          <div className="row" style={{ gap: 18, margin: '6px 0 10px' }}>
            <div><div className="small muted">Sent today</div><strong style={{ fontSize: 20 }}>{o.delivery.sent_24h}</strong></div>
            <div><div className="small muted">Failed today</div><strong style={{ fontSize: 20, color: o.delivery.failed_24h ? 'var(--bad)' : undefined }}>{o.delivery.failed_24h}</strong></div>
            <div><div className="small muted">Waiting</div><strong style={{ fontSize: 20 }}>{o.delivery.waiting}</strong></div>
            {Object.entries(o.delivery.by_channel).map(([c, n]) => <div key={c}><div className="small muted">{c === 'sms' ? 'Texts' : c === 'push' ? 'Push' : 'Emails'} (7 days)</div><strong style={{ fontSize: 20 }}>{n}</strong></div>)}
          </div>
          {o.delivery.recent_failures.length ? o.delivery.recent_failures.map((f) => (
            <div key={f.id} className="small" style={{ padding: '8px 0', borderTop: '1px solid var(--line-2)' }}>
              <strong>{f.channel === 'sms' ? 'Text' : f.channel === 'push' ? 'Push' : 'Email'} to {f.to_name || 'unknown'}</strong> <span className="muted">{ago(f.created_at)}</span>
              <div className="muted">{f.subject}</div><div style={{ color: 'var(--bad)' }}>{f.error}</div>
            </div>
          )) : <p className="muted small" style={{ margin: 0 }}>No failed messages.</p>}
        </div>

        <div className="card">
          <div className="card-title"><h2>Super admins</h2></div>
          {o.admins.map((a) => (
            <div key={a.user_id} className="row" style={{ padding: '8px 0', borderTop: '1px solid var(--line-2)' }}>
              <div className="grow"><div>{a.email}</div><div className="small muted">Last signed in {ago(a.last_sign_in_at)}</div></div>
              {a.user_id !== app.session?.user.id && <button className="sm" onClick={() => call('rs_platform_admin_remove', { p_user: a.user_id }, () => 'Removed')}>Remove</button>}
            </div>
          ))}
          <form className="row" style={{ marginTop: 10 }} onSubmit={(e) => { e.preventDefault(); call('rs_platform_admin_add', { p_email: email }, () => { setEmail(''); return 'Super admin added'; }); }}>
            <input className="grow" type="email" required placeholder="Email of someone who has signed in" value={email} onChange={(e) => setEmail(e.target.value)} />
            <button>Add</button>
          </form>
        </div>

        <div className="card">
          <div className="card-title"><h2>Recent changes</h2></div>
          {o.audit.map((a, i) => (
            <div key={i} className="small" style={{ padding: '7px 0', borderTop: '1px solid var(--line-2)' }}>
              <strong>{a.actor || 'System'}</strong> {a.action === 'insert' ? 'added' : a.action === 'delete' ? 'deleted' : 'changed'} a {TABLE_LABEL[a.table_name] || a.table_name.replace(/^rs_/, '').replace(/_/g, ' ')}
              {a.reason ? `: ${a.reason}` : ''} <span className="muted">in {a.business}, {ago(a.at)}</span>
            </div>
          ))}
        </div>
      </div>

      {bc && (
        <Modal title="Send announcement" onClose={() => setBc(null)} footer={<><button onClick={() => setBc(null)}>Cancel</button><button className="primary" onClick={() => call('rs_platform_broadcast', { p_title: bc.title, p_body: bc.body, p_business: bc.business || null }, (n) => { setBc(null); return `Sent to ${n} people`; })}>Send</button></>}>
          <p className="muted" style={{ margin: 0 }}>Shows on everyone&apos;s Home screen and goes out by push, email and text depending on each person&apos;s settings.</p>
          <Field label="Send to"><select value={bc.business} onChange={(e) => setBc({ ...bc, business: e.target.value })}><option value="">Everyone in every business</option>{o.businesses.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>
          <Field label="Title"><input value={bc.title} onChange={(e) => setBc({ ...bc, title: e.target.value })} /></Field>
          <Field label="Message"><textarea rows={3} value={bc.body} onChange={(e) => setBc({ ...bc, body: e.target.value })} /></Field>
        </Modal>
      )}
      {newBiz && (
        <Modal title="New business" onClose={() => setNewBiz(null)} footer={<><button onClick={() => setNewBiz(null)}>Cancel</button><button className="primary" onClick={async () => {
          const { data, error } = await supabase.rpc('rs_create_business', { p_name: newBiz.name, p_timezone: newBiz.tz, p_display_name: app.me?.display_name || app.session?.user.email?.split('@')[0] || 'Owner' });
          if (error) return app.toast(errMsg(error), 'error');
          setNewBiz(null); await app.reload(); if (typeof data === 'string') app.setBusinessId(data); router.push('/settings/');
        }}>Create</button></>}>
          <Field label="Name"><input value={newBiz.name} onChange={(e) => setNewBiz({ ...newBiz, name: e.target.value })} /></Field>
          <Field label="Time zone"><input value={newBiz.tz} onChange={(e) => setNewBiz({ ...newBiz, tz: e.target.value })} /></Field>
        </Modal>
      )}
    </div>
  );
}

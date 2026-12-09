-- Profile edits by staff, and platform (super admin) tools
create or replace function public.rs_update_my_profile(p_business uuid, p_name text, p_phone text default null, p_dob date default null,
  p_emergency_name text default null, p_emergency_phone text default null)
returns void language plpgsql security definer set search_path = public as $$
declare me rs_members;
begin
  me := rs_my_member(p_business);
  if me.id is null then raise exception 'You are not a member of this business'; end if;
  if nullif(btrim(p_name), '') is null then raise exception 'Enter your name'; end if;
  update rs_members set display_name = left(btrim(p_name), 120) where id = me.id;
  insert into rs_member_private (member_id, business_id, phone, dob, emergency_name, emergency_phone)
  values (me.id, me.business_id, nullif(btrim(p_phone), ''), p_dob, nullif(btrim(p_emergency_name), ''), nullif(btrim(p_emergency_phone), ''))
  on conflict (member_id) do update set phone = excluded.phone, dob = excluded.dob,
    emergency_name = excluded.emergency_name, emergency_phone = excluded.emergency_phone;
end $$;
revoke execute on function public.rs_update_my_profile(uuid,text,text,date,text,text) from public, anon;
grant execute on function public.rs_update_my_profile(uuid,text,text,date,text,text) to authenticated;

create or replace function public.rs_platform_overview() returns jsonb
language plpgsql security definer set search_path = public, cron as $$
declare r jsonb;
begin
  if not rs_is_super() then raise exception 'Super admins only'; end if;
  select jsonb_build_object(
    'businesses', coalesce((select jsonb_agg(x order by x->>'name') from (
      select jsonb_build_object('id', b.id, 'name', b.name, 'timezone', b.timezone, 'created_at', b.created_at,
        'staff', (select count(*) from rs_members m where m.business_id = b.id and m.status <> 'archived'),
        'invited', (select count(*) from rs_members m where m.business_id = b.id and m.status <> 'archived' and m.user_id is null),
        'locations', (select count(*) from rs_locations l where l.business_id = b.id and not l.archived),
        'on_now', (select count(*) from rs_timesheets t where t.business_id = b.id and t.clock_out is null),
        'shifts_week', (select count(*) from rs_shifts s where s.business_id = b.id and s.start_at >= now() and s.start_at < now() + interval '7 days'),
        'open_shifts', (select count(*) from rs_shifts s where s.business_id = b.id and s.member_id is null and s.published_at is not null and s.start_at >= now()),
        'drafts', (select count(*) from rs_shifts s where s.business_id = b.id and s.published_at is null and s.start_at >= now()),
        'pending_ts', (select count(*) from rs_timesheets t where t.business_id = b.id and t.status = 'pending'),
        'pending_leave', (select count(*) from rs_leave_requests q where q.business_id = b.id and q.status = 'pending'),
        'push_devices', (select count(*) from rs_push_subs p where p.business_id = b.id),
        'last_activity', (select max(a.at) from rs_audit a where a.business_id = b.id)) x
      from rs_businesses b) s), '[]'::jsonb),
    'delivery', jsonb_build_object(
      'sent_24h', (select count(*) from rs_outbox where status = 'sent' and created_at > now() - interval '24 hours'),
      'failed_24h', (select count(*) from rs_outbox where status = 'failed' and created_at > now() - interval '24 hours'),
      'waiting', (select count(*) from rs_outbox where status in ('pending','sending')),
      'by_channel', coalesce((select jsonb_object_agg(channel, n) from (select channel, count(*) n from rs_outbox where created_at > now() - interval '7 days' group by channel) c), '{}'::jsonb),
      'recent_failures', coalesce((select jsonb_agg(f) from (select id, channel, to_name, subject, error, created_at, attempts from rs_outbox where status = 'failed' order by created_at desc limit 10) f), '[]'::jsonb)),
    'jobs', coalesce((select jsonb_agg(j order by j->>'name') from (
      select jsonb_build_object('name', jb.jobname, 'schedule', jb.schedule, 'active', jb.active,
        'last_status', (select d.status from cron.job_run_details d where d.jobid = jb.jobid order by d.start_time desc limit 1),
        'last_run', (select d.start_time from cron.job_run_details d where d.jobid = jb.jobid order by d.start_time desc limit 1),
        'last_error', (select left(d.return_message, 200) from cron.job_run_details d where d.jobid = jb.jobid and d.status = 'failed' and d.start_time > now() - interval '24 hours' order by d.start_time desc limit 1),
        'failed_24h', (select count(*) from cron.job_run_details d where d.jobid = jb.jobid and d.status = 'failed' and d.start_time > now() - interval '24 hours')) j
      from cron.job jb where jb.jobname like 'rs-%') s), '[]'::jsonb),
    'users', (select count(distinct user_id) from rs_members where user_id is not null),
    'signins_7d', (select count(distinct m.user_id) from rs_members m join auth.users u on u.id = m.user_id where u.last_sign_in_at > now() - interval '7 days'),
    'admins', coalesce((select jsonb_agg(jsonb_build_object('user_id', u.id, 'email', u.email, 'last_sign_in_at', u.last_sign_in_at)) from rs_platform_admins p join auth.users u on u.id = p.user_id), '[]'::jsonb),
    'audit', coalesce((select jsonb_agg(a) from (select a.at, a.action, a.table_name, a.reason, b.name business, m.display_name actor
        from rs_audit a left join rs_businesses b on b.id = a.business_id
        left join rs_members m on m.user_id = a.actor and m.business_id = a.business_id
        order by a.at desc limit 25) a), '[]'::jsonb)
  ) into r;
  return r;
end $$;

create or replace function public.rs_platform_admin_add(p_email text) returns void
language plpgsql security definer set search_path = public as $$
declare uid uuid;
begin
  if not rs_is_super() then raise exception 'Super admins only'; end if;
  select id into uid from auth.users where lower(email) = lower(btrim(p_email));
  if uid is null then raise exception 'No one has signed up with that email yet'; end if;
  insert into rs_platform_admins (user_id) values (uid) on conflict do nothing;
end $$;

create or replace function public.rs_platform_admin_remove(p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not rs_is_super() then raise exception 'Super admins only'; end if;
  if p_user = auth.uid() then raise exception 'You can''t remove yourself'; end if;
  delete from rs_platform_admins where user_id = p_user;
end $$;

-- Retry failed emails, texts and push notifications
create or replace function public.rs_platform_retry_failed() returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if not rs_is_super() then raise exception 'Super admins only'; end if;
  update rs_outbox set status = 'pending', attempts = 0, error = null where status = 'failed' and created_at > now() - interval '7 days';
  get diagnostics n = row_count;
  if n > 0 then perform rs_kick_sender(); end if;
  return n;
end $$;

-- Run one of Matside's scheduled jobs now
create or replace function public.rs_platform_run_job(p_job text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not rs_is_super() then raise exception 'Super admins only'; end if;
  case p_job
    when 'rs-late-alerts' then perform rs_late_alerts();
    when 'rs-qual-alerts' then perform rs_qual_alerts();
    when 'rs-daily-summary' then perform rs_daily_summary();
    when 'rs-send' then perform rs_kick_sender();
    else raise exception 'Unknown job';
  end case;
end $$;

-- Broadcast an announcement notification to everyone (or one business)
create or replace function public.rs_platform_broadcast(p_title text, p_body text, p_business uuid default null) returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if not rs_is_super() then raise exception 'Super admins only'; end if;
  if nullif(btrim(p_title), '') is null then raise exception 'Enter a title'; end if;
  insert into rs_notifications (business_id, member_id, kind, title, body, link)
  select m.business_id, m.id, 'post', left(btrim(p_title), 140), nullif(btrim(p_body), ''), '/me/'
    from rs_members m where m.status <> 'archived' and m.user_id is not null and (p_business is null or m.business_id = p_business);
  get diagnostics n = row_count;
  return n;
end $$;

do $$ declare f text; begin
  foreach f in array array['rs_platform_overview()','rs_platform_admin_add(text)','rs_platform_admin_remove(uuid)','rs_platform_retry_failed()','rs_platform_run_job(text)','rs_platform_broadcast(text,text,uuid)'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

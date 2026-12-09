-- Email and SMS delivery through GoHighLevel, MYOB card IDs, and award classification levels

alter table public.rs_members add column if not exists classification text;
alter table public.rs_member_pay add column if not exists payroll_id text; -- MYOB employee card ID

-- Per-person delivery preferences
create table public.rs_notify_prefs (
  member_id uuid primary key references public.rs_members(id) on delete cascade,
  business_id uuid not null references public.rs_businesses(id) on delete cascade,
  email_on boolean not null default true,
  sms_on boolean not null default true,
  sms_kinds text[] not null default '{roster,offer,late,leave}',
  email_kinds text[] not null default '{roster,offer,late,leave,request,post,qual,summary}',
  updated_at timestamptz not null default now()
);
alter table public.rs_notify_prefs enable row level security;
create policy rs_np_select on public.rs_notify_prefs for select using (
  exists (select 1 from rs_members m where m.id = member_id and m.user_id = auth.uid()) or rs_is_admin(business_id));
create policy rs_np_write on public.rs_notify_prefs for all using (
  exists (select 1 from rs_members m where m.id = member_id and m.user_id = auth.uid()))
  with check (exists (select 1 from rs_members m where m.id = member_id and m.user_id = auth.uid() and m.business_id = rs_notify_prefs.business_id));

-- Outgoing messages waiting to be sent through GoHighLevel
create table public.rs_outbox (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.rs_businesses(id) on delete cascade,
  member_id uuid references public.rs_members(id) on delete cascade,
  notification_id uuid references public.rs_notifications(id) on delete set null,
  channel text not null check (channel in ('email','sms')),
  to_name text,
  to_address text not null,
  subject text,
  body text not null,
  link text,
  status text not null default 'pending' check (status in ('pending','sending','sent','failed','test')),
  attempts integer not null default 0,
  error text,
  ghl_contact_id text,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
create index rs_outbox_pending on public.rs_outbox (status, created_at) where status in ('pending','sending');
alter table public.rs_outbox enable row level security;
create policy rs_ob_select on public.rs_outbox for select using (rs_is_admin(business_id));

-- Secret the scheduler uses to call the sender function
do $$ begin
  if not exists (select 1 from vault.secrets where name = 'rs_send_secret') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(24), 'hex'), 'rs_send_secret', 'Lets the Matside scheduler call the rs-send function');
  end if;
end $$;

create or replace function public.rs_send_secret_ok(p text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from vault.decrypted_secrets where name = 'rs_send_secret' and decrypted_secret = p);
$$;
revoke execute on function public.rs_send_secret_ok(text) from public, anon, authenticated;
grant execute on function public.rs_send_secret_ok(text) to service_role;

-- Kick the sender straight away (the minute job is the fallback)
create or replace function public.rs_kick_sender() returns void
language plpgsql security definer set search_path = public as $$
declare sec text;
begin
  select decrypted_secret into sec from vault.decrypted_secrets where name = 'rs_send_secret';
  perform net.http_post(url := 'https://ptdrcxngaptcgswfbjhg.supabase.co/functions/v1/rs-send',
    body := '{}'::jsonb, headers := jsonb_build_object('Content-Type', 'application/json', 'x-rs-secret', sec));
exception when others then null;
end $$;

-- Queue email and SMS for every new in-app notification, following each person's preferences
create or replace function public.rs_queue_delivery() returns trigger
language plpgsql security definer set search_path = public as $$
declare m rs_members; p rs_member_private; pr rs_notify_prefs; app_url text; full_link text; biz text;
begin
  if coalesce(rs_setting(new.business_id, 'deliver_messages', 'true'), 'true') <> 'true' then return new; end if;
  select * into m from rs_members where id = new.member_id;
  if m.id is null or m.status = 'archived' then return new; end if;
  select * into p from rs_member_private where member_id = m.id;
  select * into pr from rs_notify_prefs where member_id = m.id;
  select name into biz from rs_businesses where id = new.business_id;
  app_url := coalesce(rs_setting(new.business_id, 'app_url', 'https://australian-martial-arts.github.io/matside'), '');
  full_link := case when new.link is not null then app_url || new.link else app_url end;
  if coalesce(pr.email_on, true) and p.email is not null and new.kind = any(coalesce(pr.email_kinds, '{roster,offer,late,leave,request,post,qual,summary}')) then
    insert into rs_outbox (business_id, member_id, notification_id, channel, to_name, to_address, subject, body, link)
    values (new.business_id, m.id, new.id, 'email', m.display_name, p.email, new.title || ' · ' || biz, coalesce(new.body, ''), full_link);
  end if;
  if coalesce(pr.sms_on, true) and p.phone is not null and new.kind = any(coalesce(pr.sms_kinds, '{roster,offer,late,leave}')) then
    insert into rs_outbox (business_id, member_id, notification_id, channel, to_name, to_address, body, link)
    values (new.business_id, m.id, new.id, 'sms', m.display_name, p.phone,
            left(biz || ': ' || new.title || coalesce('. ' || new.body, '') || ' ' || full_link, 480), full_link);
  end if;
  return new;
end $$;
create trigger rs_notifications_deliver after insert on public.rs_notifications for each row execute function public.rs_queue_delivery();

create or replace function public.rs_outbox_kick() returns trigger
language plpgsql security definer set search_path = public as $$
begin perform rs_kick_sender(); return null; end $$;
create trigger rs_outbox_kick after insert on public.rs_outbox for each statement execute function public.rs_outbox_kick();

revoke execute on function public.rs_kick_sender(), public.rs_queue_delivery(), public.rs_outbox_kick() from public, anon, authenticated;
revoke all on public.rs_notify_prefs, public.rs_outbox from anon;

-- Casuals at AMA are Level 2
update public.rs_members set classification = 'Level 2'
 where employment_type = 'casual' and classification is null
   and business_id in (select id from public.rs_businesses where name = 'Australian Martial Arts');

-- Claim a batch of messages to send (used by the rs-send function)
create or replace function public.rs_claim_outbox(n integer default 40) returns setof public.rs_outbox
language sql security definer set search_path = public as $$
  update rs_outbox o set status = 'sending', attempts = attempts + 1
   where o.id in (
     select id from rs_outbox
      where (status = 'pending' or (status = 'sending' and created_at < now() - interval '10 minutes'))
        and attempts < 3
      order by created_at limit n for update skip locked)
  returning o.*;
$$;
revoke execute on function public.rs_claim_outbox(integer) from public, anon, authenticated;
grant execute on function public.rs_claim_outbox(integer) to service_role;
-- select cron.schedule('rs-send', '* * * * *', 'select public.rs_kick_sender() where exists (select 1 from public.rs_outbox where status in (''pending'',''sending'') and attempts < 3)');

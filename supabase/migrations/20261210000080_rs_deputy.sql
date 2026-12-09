-- Deputy import: lookup of Deputy ids to Matside ids, and the database-side caller
create table if not exists public.rs_deputy_map (
  business_id uuid not null references public.rs_businesses(id) on delete cascade,
  kind text not null, deputy_id bigint not null, local_id uuid not null,
  synced_at timestamptz not null default now(),
  primary key (business_id, kind, deputy_id));
alter table public.rs_deputy_map enable row level security;
revoke all on public.rs_deputy_map from anon, authenticated;

create or replace function public.rs_deputy_call(p_body jsonb) returns bigint language sql security definer set search_path = public as $$
  select net.http_post(url := 'https://ptdrcxngaptcgswfbjhg.supabase.co/functions/v1/rs-deputy', body := p_body,
    headers := jsonb_build_object('Content-Type','application/json','x-rs-secret',(select decrypted_secret from vault.decrypted_secrets where name='rs_send_secret')), timeout_milliseconds := 150000);
$$;
revoke execute on function public.rs_deputy_call(jsonb) from public, anon, authenticated;

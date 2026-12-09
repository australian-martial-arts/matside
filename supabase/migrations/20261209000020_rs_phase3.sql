-- Phase 3: pay rules (templates), public holidays, junior override

create table public.rs_pay_templates (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.rs_businesses(id) on delete cascade,
  name text not null,
  description text,
  rules jsonb not null default '{}'::jsonb,
  is_default boolean not null default false,
  created_at timestamptz not null default now()
);
create unique index rs_pay_templates_default on public.rs_pay_templates (business_id) where is_default;
alter table public.rs_pay_templates enable row level security;
create policy rs_pt_select on public.rs_pay_templates for select using (rs_in_business(business_id));
create policy rs_pt_write on public.rs_pay_templates for all using (rs_is_admin(business_id)) with check (rs_is_admin(business_id));

alter table public.rs_member_pay
  add column if not exists pay_template_id uuid references public.rs_pay_templates(id) on delete set null,
  add column if not exists junior_override boolean not null default false;

-- Public holidays: business_id null = shared list for a region; businesses can add their own
create table public.rs_public_holidays (
  id uuid primary key default gen_random_uuid(),
  business_id uuid references public.rs_businesses(id) on delete cascade,
  region text not null default 'NSW',
  on_date date not null,
  name text not null
);
create unique index rs_public_holidays_uniq on public.rs_public_holidays (coalesce(business_id, '00000000-0000-0000-0000-000000000000'::uuid), region, on_date);
alter table public.rs_public_holidays enable row level security;
create policy rs_ph_select on public.rs_public_holidays for select to authenticated using (business_id is null or rs_in_business(business_id));
create policy rs_ph_write on public.rs_public_holidays for all using (business_id is not null and rs_is_admin(business_id))
  with check (business_id is not null and rs_is_admin(business_id));

insert into public.rs_public_holidays (region, on_date, name) values
  ('NSW','2026-01-01','New Year''s Day'), ('NSW','2026-01-26','Australia Day'), ('NSW','2026-04-03','Good Friday'),
  ('NSW','2026-04-04','Easter Saturday'), ('NSW','2026-04-05','Easter Sunday'), ('NSW','2026-04-06','Easter Monday'),
  ('NSW','2026-04-25','Anzac Day'), ('NSW','2026-04-27','Anzac Day (additional day)'), ('NSW','2026-06-08','King''s Birthday'),
  ('NSW','2026-10-05','Labour Day'), ('NSW','2026-12-25','Christmas Day'), ('NSW','2026-12-26','Boxing Day'),
  ('NSW','2026-12-28','Boxing Day (additional day)'),
  ('NSW','2027-01-01','New Year''s Day'), ('NSW','2027-01-26','Australia Day'), ('NSW','2027-03-26','Good Friday'),
  ('NSW','2027-03-27','Easter Saturday'), ('NSW','2027-03-28','Easter Sunday'), ('NSW','2027-03-29','Easter Monday'),
  ('NSW','2027-04-25','Anzac Day'), ('NSW','2027-04-26','Anzac Day (additional day)'), ('NSW','2027-06-14','King''s Birthday'),
  ('NSW','2027-10-04','Labour Day'), ('NSW','2027-12-25','Christmas Day'), ('NSW','2027-12-26','Boxing Day'),
  ('NSW','2027-12-27','Christmas Day (additional day)'), ('NSW','2027-12-28','Boxing Day (additional day)')
on conflict do nothing;

-- Every business starts with an editable example template
create or replace function public.rs_default_pay_template() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into rs_pay_templates (business_id, name, description, is_default)
  values (new.id, 'Standard (example rules)', 'Starting point only. Check every rate against your award and the Fair Work pay guide.', true);
  return new;
end $$;
create trigger rs_business_pay_template after insert on public.rs_businesses for each row execute function public.rs_default_pay_template();
insert into public.rs_pay_templates (business_id, name, description, is_default)
select id, 'Standard (example rules)', 'Starting point only. Check every rate against your award and the Fair Work pay guide.', true
from public.rs_businesses b where not exists (select 1 from public.rs_pay_templates t where t.business_id = b.id);

revoke execute on function public.rs_default_pay_template() from public, anon, authenticated;
revoke all on public.rs_pay_templates, public.rs_public_holidays from anon;

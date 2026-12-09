-- Private file storage for Matside: leave documents, qualification files, kiosk photos, document library.
-- Paths are <business_id>/<member_id or folder>/<file>.
insert into storage.buckets (id, name, public, file_size_limit)
values ('rs-files', 'rs-files', false, 10485760)
on conflict (id) do nothing;

create or replace function public.rs_path_business(p text) returns uuid
language sql immutable set search_path = public as $$
  select case when split_part(p, '/', 1) ~ '^[0-9a-f-]{36}$' then split_part(p, '/', 1)::uuid end;
$$;
create or replace function public.rs_path_member(p text) returns uuid
language sql immutable set search_path = public as $$
  select case when split_part(p, '/', 2) ~ '^[0-9a-f-]{36}$' then split_part(p, '/', 2)::uuid end;
$$;

-- Read: your own folder, the shared library folder, or anything in a business you manage
create policy rs_files_read on storage.objects for select to authenticated using (
  bucket_id = 'rs-files' and rs_in_business(rs_path_business(name)) and (
    rs_is_manager(rs_path_business(name))
    or rs_role(rs_path_business(name)) = 'advisor'
    or split_part(name, '/', 2) = 'library'
    or rs_path_member(name) = (rs_my_member(rs_path_business(name))).id));
-- Write: your own folder; managers anywhere in their business
create policy rs_files_insert on storage.objects for insert to authenticated with check (
  bucket_id = 'rs-files' and rs_in_business(rs_path_business(name)) and (
    rs_is_manager(rs_path_business(name))
    or rs_path_member(name) = (rs_my_member(rs_path_business(name))).id));
create policy rs_files_delete on storage.objects for delete to authenticated using (
  bucket_id = 'rs-files' and (rs_is_manager(rs_path_business(name))
    or rs_path_member(name) = (rs_my_member(rs_path_business(name))).id));

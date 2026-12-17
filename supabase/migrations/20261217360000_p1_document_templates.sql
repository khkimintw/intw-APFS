-- 양식 관리: 관리자가 올린 엑셀·PPT 양식(버전별). 종류마다 '사용 중' 한 개, 없으면 앱 기본 양식(public/templates)을 쓴다.
-- 파일: 저장소 document-templates/{key}/{uuid}__{파일명}. 관리자만 읽고 쓴다.

create table if not exists public.document_templates (
  id uuid primary key default gen_random_uuid(),
  key text not null check (key in ('settlement_claim','management_log','investor_review')),
  file_name text not null check (char_length(file_name) between 1 and 200),
  storage_path text not null unique check (char_length(storage_path) <= 400),
  file_size integer not null default 0 check (file_size between 0 and 20971520),
  note text check (note is null or char_length(note) <= 200),
  active boolean not null default false,
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null default auth.uid()
);
create unique index if not exists document_templates_one_active on public.document_templates (key) where active;
create index if not exists document_templates_key_idx on public.document_templates (key, created_at desc);

alter table public.document_templates enable row level security;
revoke all on public.document_templates from public, anon, authenticated;
grant select, insert, delete on public.document_templates to authenticated;
grant update (active, note) on public.document_templates to authenticated;
drop policy if exists document_templates_admin on public.document_templates;
create policy document_templates_admin on public.document_templates for all to authenticated
  using ((select private.current_app_role()) in ('host','admin'))
  with check ((select private.current_app_role()) in ('host','admin'));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('document-templates', 'document-templates', false, 20971520, array[
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/octet-stream'])
on conflict (id) do update set public = false, file_size_limit = 20971520, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists document_templates_files_select on storage.objects;
create policy document_templates_files_select on storage.objects for select to authenticated using (
  bucket_id = 'document-templates' and (select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role));
drop policy if exists document_templates_files_insert on storage.objects;
create policy document_templates_files_insert on storage.objects for insert to authenticated with check (
  bucket_id = 'document-templates' and split_part(name, '/', 1) in ('settlement_claim','management_log','investor_review')
  and (select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role));
drop policy if exists document_templates_files_delete on storage.objects;
create policy document_templates_files_delete on storage.objects for delete to authenticated using (
  bucket_id = 'document-templates' and (select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role));

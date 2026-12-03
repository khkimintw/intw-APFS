-- 경영체별 외부 자료 링크 (관리일지 시트의 Google Drive 첨부 등).
-- 저장소(company-documents)에 올린 파일과 같은 자료 구분을 쓴다.
create table if not exists public.company_document_links (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  category text not null check (category in ('ir_materials','business_plan','diagnosis_report','consulting_report_1','consulting_report_2','consulting_report_3','performance_confirmation','other')),
  title text not null check (length(btrim(title)) > 0),
  url text not null check (url ~* '^https://'),
  drive_file_id text,
  source text not null default 'manual',
  basis text not null default 'manual' check (basis in ('content','filename','unverified','manual')),
  needs_review boolean not null default false,
  note text,
  created_by uuid default auth.uid() references public.profiles(id) on delete set null,
  updated_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, url)
);
create index if not exists company_document_links_company_idx on public.company_document_links(company_id, category);

alter table public.company_document_links enable row level security;

create or replace function private.can_access_company_documents(target uuid, write boolean)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.companies c join public.profiles p on p.id = (select auth.uid())
    where c.id = target and p.active and p.approved and (
      (select private.current_app_role()) in ('host','admin')
      or ((select private.current_app_role()) = 'user' and p.user_kind = 'consultant' and c.assigned_consultant_id = p.id)
      or (not write and (select private.current_app_role()) = 'user' and p.user_kind = 'client' and p.company_id = c.id)
    )
  );
$$;
revoke all on function private.can_access_company_documents(uuid, boolean) from public;
grant execute on function private.can_access_company_documents(uuid, boolean) to authenticated;

create policy company_document_links_read on public.company_document_links
  for select to authenticated using (private.can_access_company_documents(company_id, false));
create policy company_document_links_insert on public.company_document_links
  for insert to authenticated with check (private.can_access_company_documents(company_id, true));
create policy company_document_links_update on public.company_document_links
  for update to authenticated using (private.can_access_company_documents(company_id, true))
  with check (private.can_access_company_documents(company_id, true));
create policy company_document_links_delete on public.company_document_links
  for delete to authenticated using ((select private.current_app_role()) in ('host','admin'));

create or replace function private.touch_company_document_link() returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end $$;
drop trigger if exists company_document_links_touch on public.company_document_links;
create trigger company_document_links_touch before update on public.company_document_links
  for each row execute function private.touch_company_document_link();

grant select, insert, update, delete on public.company_document_links to authenticated;

-- 보고서 버전: 기업당 기업진단 보고서 1개 + 컨설팅 보고서 1개(양식 하나에 1차→2차→3차로 이어서 작성).
-- 새로 올릴 때마다 새 버전이 쌓이고, 옛 버전도 남는다. 예전 회차별 보고서 파일(consultation_sessions.report_file_*)은 그대로 이력으로 둔다.
-- 읽기·쓰기: 관리자 전체, 컨설턴트는 담당 경영체만. 경영체 계정은 접근하지 않는다.
-- 저장소: company-documents 버킷의 정책이 저장소에 없어 같은 접근 규칙을 쓰는 비공개 버킷을 새로 만든다.
-- 여러 번 실행해도 안전하다. 적용 순서: 20261210100000_p1_roster_bootstrap.sql 뒤.

create or replace function private.can_access_report_versions(target uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.companies c join public.profiles p on p.id = (select auth.uid())
    where c.id = target and p.active and p.approved and (
      (select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role)
      or ((select private.current_app_role()) = 'user'::public.app_role and p.user_kind = 'consultant' and c.assigned_consultant_id = p.id)
    )
  );
$$;
revoke all on function private.can_access_report_versions(uuid) from public, anon;
grant execute on function private.can_access_report_versions(uuid) to authenticated;

create table if not exists public.consulting_report_versions (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  kind text not null check (kind in ('diagnosis', 'consulting')),
  round_completed integer check (round_completed is null or round_completed between 1 and 9),
  storage_path text not null check (char_length(storage_path) <= 400),
  file_name text not null check (char_length(file_name) <= 240),
  file_size bigint check (file_size is null or file_size >= 0),
  uploaded_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  check ((kind = 'consulting' and round_completed is not null) or (kind = 'diagnosis' and round_completed is null)),
  check (split_part(storage_path, '/', 1) = company_id::text)
);
create index if not exists report_versions_company_idx on public.consulting_report_versions (company_id, kind, created_at desc);

alter table public.consulting_report_versions enable row level security;
drop policy if exists report_versions_read on public.consulting_report_versions;
create policy report_versions_read on public.consulting_report_versions for select to authenticated
  using ((select private.can_access_report_versions(company_id)));
drop policy if exists report_versions_insert on public.consulting_report_versions;
create policy report_versions_insert on public.consulting_report_versions for insert to authenticated
  with check (uploaded_by = (select auth.uid()) and (select private.can_access_report_versions(company_id)));
drop policy if exists report_versions_delete on public.consulting_report_versions;
create policy report_versions_delete on public.consulting_report_versions for delete to authenticated
  using ((select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role));
revoke all on public.consulting_report_versions from anon;
grant select, insert, delete on public.consulting_report_versions to authenticated;

-- 활동 기록(되돌리기) 대상에는 넣지 않는다: 되돌리기 함수가 모르는 표라 실패한다. 버전은 쌓기만 하고, 지우기는 관리자만 한다.

-- 저장소: company-documents 버킷의 정책이 저장소에 없어 같은 접근 규칙을 쓰는 비공개 버킷을 새로 만든다.
-- 여러 번 실행해도 안전하다. 적용 순서: 20261210100000_p1_roster_bootstrap.sql 뒤.

create or replace function private.can_access_report_versions(target uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.companies c join public.profiles p on p.id = (select auth.uid())
    where c.id = target and p.active and p.approved and (
      (select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role)
      or ((select private.current_app_role()) = 'user'::public.app_role and p.user_kind = 'consultant' and c.assigned_consultant_id = p.id)
    )
  );
$$;
revoke all on function private.can_access_report_versions(uuid) from public, anon;
grant execute on function private.can_access_report_versions(uuid) to authenticated;

create table if not exists public.consulting_report_versions (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  kind text not null check (kind in ('diagnosis', 'consulting')),
  round_completed integer check (round_completed is null or round_completed between 1 and 9),
  storage_path text not null check (char_length(storage_path) <= 400),
  file_name text not null check (char_length(file_name) <= 240),
  file_size bigint check (file_size is null or file_size >= 0),
  uploaded_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  check ((kind = 'consulting' and round_completed is not null) or (kind = 'diagnosis' and round_completed is null)),
  check (split_part(storage_path, '/', 1) = company_id::text)
);
create index if not exists report_versions_company_idx on public.consulting_report_versions (company_id, kind, created_at desc);

alter table public.consulting_report_versions enable row level security;
drop policy if exists report_versions_read on public.consulting_report_versions;
create policy report_versions_read on public.consulting_report_versions for select to authenticated
  using ((select private.can_access_report_versions(company_id)));
drop policy if exists report_versions_insert on public.consulting_report_versions;
create policy report_versions_insert on public.consulting_report_versions for insert to authenticated
  with check (uploaded_by = (select auth.uid()) and (select private.can_access_report_versions(company_id)));
drop policy if exists report_versions_delete on public.consulting_report_versions;
create policy report_versions_delete on public.consulting_report_versions for delete to authenticated
  using ((select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role));
revoke all on public.consulting_report_versions from anon;
grant select, insert, delete on public.consulting_report_versions to authenticated;

-- 활동 기록(되돌리기)에 포함
drop trigger if exists activity_log_trg on public.consulting_report_versions;
create trigger activity_log_trg after insert or update or delete on public.consulting_report_versions
  for each row execute function private.log_activity();

-- 저장소: {경영체 id}/{kind}/{uuid}__{파일명}
insert into storage.buckets (id, name, public, file_size_limit)
values ('report-versions', 'report-versions', false, 31457280)
on conflict (id) do update set public = false, file_size_limit = 31457280;

drop policy if exists report_versions_obj_select on storage.objects;
create policy report_versions_obj_select on storage.objects for select to authenticated using (
  bucket_id = 'report-versions' and split_part(name, '/', 1) ~* '^[0-9a-f-]{36}$'
  and (select private.can_access_report_versions(split_part(name, '/', 1)::uuid)));
drop policy if exists report_versions_obj_insert on storage.objects;
create policy report_versions_obj_insert on storage.objects for insert to authenticated with check (
  bucket_id = 'report-versions' and split_part(name, '/', 1) ~* '^[0-9a-f-]{36}$'
  and split_part(name, '/', 2) in ('diagnosis', 'consulting')
  and (select private.can_access_report_versions(split_part(name, '/', 1)::uuid)));
-- 옛 버전은 지우지 않는다. 올리다 실패한 파일만 올린 사람이 지울 수 있다.
drop policy if exists report_versions_obj_delete on storage.objects;
create policy report_versions_obj_delete on storage.objects for delete to authenticated using (
  bucket_id = 'report-versions' and owner_id = (select auth.uid())::text
  and not exists (select 1 from public.consulting_report_versions v where v.storage_path = storage.objects.name));

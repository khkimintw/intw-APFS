-- 자료·산출물 링크 버전 관리.
-- 무거운 파일은 인트윈 Google Drive에 올리고 이 표에는 링크만 남겨 DB·저장소를 가볍게 한다.
--  * source_kind/source_ref: 이 링크가 무엇을 대신하는지(받은 자료 파일 경로, 사수래 AI 보고서 id, 검토의견서 id)
--  * version: 같은 대상의 링크가 바뀔 때마다 1씩 늘린다(V1, V2 …). 화면은 가장 높은 버전만 보여 준다.
--  * 사수래 AI 보고서·검토의견서용 구분(ai_report, review_opinion)을 더한다.
alter table public.company_document_links drop constraint if exists company_document_links_category_check;
alter table public.company_document_links add constraint company_document_links_category_check
  check (category = any (array['ir_materials','business_plan','diagnosis_report','consulting_report_1','consulting_report_2','consulting_report_3','performance_confirmation','other','ai_report','review_opinion']));
alter table public.company_document_links add column if not exists source_kind text;
alter table public.company_document_links add column if not exists source_ref text;
alter table public.company_document_links add column if not exists version integer not null default 1;
alter table public.company_document_links drop constraint if exists company_document_links_source_kind_check;
alter table public.company_document_links add constraint company_document_links_source_kind_check
  check (source_kind is null or source_kind = any (array['file','ai_report','review_opinion']));
alter table public.company_document_links drop constraint if exists company_document_links_version_check;
alter table public.company_document_links add constraint company_document_links_version_check check (version between 1 and 999);
create index if not exists company_document_links_source_idx on public.company_document_links (company_id, source_kind, source_ref);
create index if not exists company_document_links_created_idx on public.company_document_links (created_at desc);

-- 링크 지우기: 관리자 + 직접 올린 사람(담당 컨설턴트·헤드가 잘못 넣은 버전을 지울 수 있게)
drop policy if exists company_document_links_delete on public.company_document_links;
create policy company_document_links_delete on public.company_document_links for delete to authenticated using (
  (select private.current_app_role()) in ('host','admin')
  or (created_by = (select auth.uid()) and private.can_access_company_documents(company_id, true))
);

-- 검토의견서 이력: 담당 컨설턴트·헤드도 자기 경영체 것을 읽는다(쓰기는 그대로 관리자만).
drop policy if exists review_runs_read_staff on public.review_opinion_runs;
create policy review_runs_read_staff on public.review_opinion_runs for select to authenticated using (
  company_id is not null and private.can_access_company_documents(company_id, true)
);
drop policy if exists review_opinions_obj_staff_read on storage.objects;
create policy review_opinions_obj_staff_read on storage.objects for select to authenticated using (
  bucket_id = 'review-opinions' and exists (
    select 1 from public.review_opinion_runs r
    where r.id::text = split_part(name, '/', 1) and r.company_id is not null
      and private.can_access_company_documents(r.company_id, true)
  )
);

-- 사수래 AI 보고서 지우기: 관리자 + 분석을 요청한 사람
drop policy if exists company_ai_runs_delete on public.company_ai_report_runs;
create policy company_ai_runs_delete on public.company_ai_report_runs for delete to authenticated using (
  (select private.current_app_role()) in ('host','admin')
  or (actor_id = (select auth.uid()) and company_id is not null and private.can_access_company_documents(company_id, true))
);

-- 관리자 '자료·산출물 관리' 화면용 목록: 저장소 파일(받은 자료·검토의견서)을 경영체 이름과 함께.
create or replace function public.admin_file_overview(since timestamptz default null)
returns table (bucket text, path text, size bigint, created_at timestamptz, owner_name text, company_id uuid, company_name text, category text)
language sql stable security definer set search_path = '' as $$
  select o.bucket_id::text, o.name::text, coalesce((o.metadata->>'size')::bigint, 0), o.created_at,
         p.display_name, c.id, c.business_name, split_part(o.name, '/', 2)
  from storage.objects o
  left join public.profiles p on p.id = o.owner
  left join public.companies c on o.bucket_id = 'company-documents' and c.id::text = split_part(o.name, '/', 1)
  where (select private.current_app_role()) in ('host','admin')
    and o.bucket_id in ('company-documents','review-opinions','document-templates')
    and split_part(o.name, '/', 2) <> 'trash'
    and (since is null or o.created_at >= since)
  order by o.created_at desc
  limit 2000;
$$;
revoke all on function public.admin_file_overview(timestamptz) from public, anon;
grant execute on function public.admin_file_overview(timestamptz) to authenticated;

-- 저장소 사용량(버킷별 합계). 관리자만.
create or replace function public.admin_storage_usage()
returns table (bucket text, files bigint, bytes bigint)
language sql stable security definer set search_path = '' as $$
  select o.bucket_id::text, count(*), coalesce(sum((o.metadata->>'size')::bigint), 0)
  from storage.objects o
  where (select private.current_app_role()) in ('host','admin')
  group by o.bucket_id;
$$;
revoke all on function public.admin_storage_usage() from public, anon;
grant execute on function public.admin_storage_usage() to authenticated;

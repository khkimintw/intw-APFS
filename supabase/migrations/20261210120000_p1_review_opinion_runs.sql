-- 검토 의견서 생성 이력을 서버에 저장한다(예전에는 브라우저 IndexedDB라 다른 PC에서 안 보였다).
-- 관리자만 읽고 쓴다. PPT·PDF 파일은 비공개 버킷 review-opinions 에 둔다: {run id}/{ppt|pdf}/{파일명}
-- 여러 번 실행해도 안전하다. 적용 순서: 20261210110000_p1_report_versions.sql 뒤.

create table if not exists public.review_opinion_runs (
  id uuid primary key default gen_random_uuid(),
  company_id uuid references public.companies(id) on delete set null,
  company_name text not null check (char_length(company_name) <= 300),
  pdf_name text check (pdf_name is null or char_length(pdf_name) <= 240),
  pdf_path text check (pdf_path is null or char_length(pdf_path) <= 400),
  ppt_name text check (ppt_name is null or char_length(ppt_name) <= 240),
  ppt_path text check (ppt_path is null or char_length(ppt_path) <= 400),
  rows jsonb,
  meta jsonb,
  status text not null default 'done' check (status in ('done', 'failed')),
  error text check (error is null or char_length(error) <= 1000),
  edited boolean not null default false,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists review_opinion_runs_created_idx on public.review_opinion_runs (created_at desc);
create index if not exists review_opinion_runs_company_idx on public.review_opinion_runs (company_id);

alter table public.review_opinion_runs enable row level security;
drop policy if exists review_runs_admin_all on public.review_opinion_runs;
drop policy if exists review_runs_insert on public.review_opinion_runs;
drop policy if exists review_runs_rw on public.review_opinion_runs;
create policy review_runs_insert on public.review_opinion_runs for insert to authenticated
  with check ((select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role) and created_by = (select auth.uid()));
-- 다른 관리자가 만든 이력도 읽고 고칠 수 있다.
create policy review_runs_rw on public.review_opinion_runs for all to authenticated
  using ((select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role)) with check ((select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role));
revoke all on public.review_opinion_runs from anon;
grant select, insert, update, delete on public.review_opinion_runs to authenticated;

insert into storage.buckets (id, name, public, file_size_limit)
values ('review-opinions', 'review-opinions', false, 31457280)
on conflict (id) do update set public = false, file_size_limit = 31457280;

drop policy if exists review_opinions_obj_admin on storage.objects;
create policy review_opinions_obj_admin on storage.objects for all to authenticated
  using (bucket_id = 'review-opinions' and (select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role))
  with check (bucket_id = 'review-opinions' and (select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role));

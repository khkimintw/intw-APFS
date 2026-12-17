-- 유선상담 완료 표시·빈칸 채우기 + '경영체에서 컨설턴트 구함'(자체 컨설턴트).
-- 추가만 한다(기존 열·행은 건드리지 않음).

-- 1) companies 새 열
alter table public.companies add column if not exists phone_consult_done_at timestamptz;
alter table public.companies add column if not exists phone_consult_by uuid references public.profiles(id) on delete set null;
alter table public.companies add column if not exists self_consultant boolean not null default false;
alter table public.companies add column if not exists self_consultant_note text;
-- 유선상담 때 채우는 항목(엑셀에 열이 없거나 비어 있는 값)
alter table public.companies add column if not exists revenue text;
alter table public.companies add column if not exists ir_hope_period text;
alter table public.companies add column if not exists diagnosis_need text;
do $$ begin
  alter table public.companies add constraint companies_diagnosis_need_check
    check (diagnosis_need is null or diagnosis_need in ('필요', '불필요', '미정'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.companies add constraint companies_self_consultant_note_len
    check (self_consultant_note is null or char_length(self_consultant_note) <= 300);
exception when duplicate_object then null; end $$;

create index if not exists companies_self_consultant_idx on public.companies (self_consultant) where self_consultant;

-- companies는 열 단위 권한이라 새 열도 따로 열어 준다. 쓰기는 기존 RLS(companies_host_admin_update: host·admin만)가 막는다.
grant select (phone_consult_done_at, phone_consult_by, self_consultant, self_consultant_note, revenue, ir_hope_period, diagnosis_need)
  on public.companies to authenticated;
grant insert (self_consultant, self_consultant_note, revenue, ir_hope_period, diagnosis_need)
  on public.companies to authenticated;
grant update (phone_consult_done_at, phone_consult_by, self_consultant, self_consultant_note, revenue, ir_hope_period, diagnosis_need)
  on public.companies to authenticated;

-- 2) 유선상담 이력: 언제·누가·메모·채운 빈칸. 관리자(host·admin)만 읽고 쓴다. 컨설턴트·경영체 계정은 볼 수 없다.
create table if not exists public.company_call_logs (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  called_at timestamptz not null default now(),
  actor_id uuid references public.profiles(id) on delete set null default auth.uid(),
  note text check (note is null or char_length(note) <= 4000),
  filled_fields text[] not null default '{}'::text[],
  marked_done boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists company_call_logs_company_idx on public.company_call_logs (company_id, called_at desc);

alter table public.company_call_logs enable row level security;
revoke all on public.company_call_logs from public, anon, authenticated;
grant select, insert on public.company_call_logs to authenticated;

drop policy if exists company_call_logs_admin_read on public.company_call_logs;
create policy company_call_logs_admin_read on public.company_call_logs
for select to authenticated
using ((select private.current_app_role()) in ('host'::app_role, 'admin'::app_role));

drop policy if exists company_call_logs_admin_insert on public.company_call_logs;
create policy company_call_logs_admin_insert on public.company_call_logs
for insert to authenticated
with check (
  (select private.current_app_role()) in ('host'::app_role, 'admin'::app_role)
  and actor_id = (select auth.uid())
);

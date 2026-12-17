-- 관리일지 '2. 컨설팅관리일지(26.07~)'만 운영 대상으로 본다.
-- '1. 경영체 리스트 풀' 탭에서만 온 경영체는 지우지 않고 archived_at으로 숨긴다(목록·배정·팀·추천에서 제외). 되돌리려면 null로.
alter table public.companies add column if not exists archived_at timestamptz;
create index if not exists companies_live_idx on public.companies (business_name) where archived_at is null;
-- 로그인 사용자는 companies 열 단위 SELECT 권한이라 새 열도 따로 열어 줘야 목록 필터(.is('archived_at',null))가 동작한다.
grant select (archived_at) on public.companies to authenticated;

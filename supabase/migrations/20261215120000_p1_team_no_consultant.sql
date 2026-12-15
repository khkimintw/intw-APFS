-- 컨설턴트 팀 화면: 원본 엑셀에서 진단 컨설턴트가 '없음'인 경영체(배정 불필요)를 관리자만 알 수 있게.
-- companies.diagnosis_consultant 열은 일반 권한으로 읽을 수 없어서(열 권한) 함수로 노출한다.
create or replace function public.companies_without_consultant()
returns setof uuid language plpgsql stable security definer set search_path = ''
as $fn$
begin
  if (select private.current_app_role()) is null
     or (select private.current_app_role()) not in ('host'::public.app_role, 'admin'::public.app_role) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  return query select c.id from public.companies c where btrim(coalesce(c.diagnosis_consultant, '')) = '없음';
end $fn$;
revoke all on function public.companies_without_consultant() from public, anon;
grant execute on function public.companies_without_consultant() to authenticated;

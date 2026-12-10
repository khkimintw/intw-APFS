-- 컨설턴트 명단 만들기: 원본 엑셀의 "진단 컨설턴트" 이름(companies.diagnosis_consultant)을 관리자만 읽는다.
-- 열 권한과 상관없이 동작하도록 함수로 연다. 이름이 비었거나 "없음"/"기업진단"이면 제외한다.
-- 여러 번 실행해도 안전하다. 적용 순서: 20261210090000_p1_admin_confirm_account.sql 뒤.

create or replace function public.diagnosis_consultant_names() returns table (company_id uuid, name text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if (select private.current_app_role()) is null
     or (select private.current_app_role()) not in ('host'::public.app_role, 'admin'::public.app_role) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  return query
    select c.id, btrim(c.diagnosis_consultant)
      from public.companies c
     where c.diagnosis_consultant is not null
       and btrim(c.diagnosis_consultant) <> ''
       and btrim(c.diagnosis_consultant) not in ('없음', '기업진단');
end $$;
revoke all on function public.diagnosis_consultant_names() from public, anon;
grant execute on function public.diagnosis_consultant_names() to authenticated;

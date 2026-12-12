-- 컨설턴트 "내 일정"에 담당 경영체의 IR 회차 일정(자료 마감·리허설·발표)을 보여주기 위해
-- 승인된 활성 컨설턴트에게 ir_events 읽기만 허용한다. 추가·수정·삭제는 그대로 관리자만(ir_events_admin_all).
-- 여러 번 실행해도 안전하다. 적용 순서: 20261201100000_p1_ir_rounds.sql 뒤.

create or replace function private.is_active_consultant() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.active and p.approved and p.user_kind = 'consultant'
      and (select private.current_app_role()) = 'user'::public.app_role
  );
$$;
revoke all on function private.is_active_consultant() from public, anon;
grant execute on function private.is_active_consultant() to authenticated;

drop policy if exists ir_events_consultant_read on public.ir_events;
create policy ir_events_consultant_read on public.ir_events for select to authenticated
  using ((select private.is_active_consultant()));

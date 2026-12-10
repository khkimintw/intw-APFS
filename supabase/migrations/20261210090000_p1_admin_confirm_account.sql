-- 이메일 가입 계정 확인 처리.
-- Supabase 기본 SMTP는 팀 구성원 주소로만 메일을 보내므로 확인 메일이 도착하지 않는다.
-- 관리자가 계정을 승인할 때 이메일 확인을 함께 처리한다. 여러 번 실행해도 안전하다.
-- 적용 순서: 20261204140000_p1_consultant_roster.sql 뒤.

create or replace function public.admin_confirm_account(p_profile uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare changed integer := 0;
begin
  if (select private.current_app_role()) is null
     or (select private.current_app_role()) not in ('host'::public.app_role, 'admin'::public.app_role) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  update auth.users u set email_confirmed_at = now()
   where u.id = p_profile and u.email_confirmed_at is null
     and exists (select 1 from public.profiles p where p.id = p_profile);
  get diagnostics changed = row_count;
  if changed > 0 then
    insert into public.audit_events (actor_id, entity_type, entity_id, action, summary)
    values ((select auth.uid()), 'profile', p_profile::text, 'account.email_confirmed', '관리자가 이메일 확인 처리');
  end if;
  return changed > 0;
end $$;
revoke all on function public.admin_confirm_account(uuid) from public, anon;
grant execute on function public.admin_confirm_account(uuid) to authenticated;

-- 관리자 화면용: 이메일이 아직 확인되지 않은 계정 id 목록.
create or replace function public.admin_unconfirmed_accounts() returns uuid[]
language plpgsql stable security definer set search_path = '' as $$
begin
  if (select private.current_app_role()) is null
     or (select private.current_app_role()) not in ('host'::public.app_role, 'admin'::public.app_role) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  return coalesce((select array_agg(u.id) from auth.users u
    join public.profiles p on p.id = u.id where u.email_confirmed_at is null), '{}');
end $$;
revoke all on function public.admin_unconfirmed_accounts() from public, anon;
grant execute on function public.admin_unconfirmed_accounts() to authenticated;

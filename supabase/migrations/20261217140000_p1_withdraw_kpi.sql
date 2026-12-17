-- 회원 탈퇴·다시 가입(개인정보 5년 보관 후 삭제) + 대시보드 KPI 목표·수기 보정.
-- 모든 문장은 여러 번 실행해도 안전하게 썼다.

-- ───────── A. 회원 탈퇴 · 다시 가입 ─────────

-- A-1) 탈퇴 기록 칸. 이 표는 열 단위로 읽기 권한을 주므로 새 칸도 따로 연다(쓰기는 아래 함수로만).
alter table public.profiles
  add column if not exists withdrawn_at timestamptz,
  add column if not exists withdraw_reason text,
  add column if not exists retain_until timestamptz,
  add column if not exists rejoined_at timestamptz,
  add column if not exists purged_at timestamptz;
do $$ begin
  alter table public.profiles add constraint profiles_withdraw_reason_len check (withdraw_reason is null or char_length(withdraw_reason) <= 300);
exception when duplicate_object then null; end $$;
grant select (withdrawn_at, withdraw_reason, retain_until, rejoined_at, purged_at) on public.profiles to authenticated;
create index if not exists profiles_retain_until_idx on public.profiles (retain_until)
  where withdrawn_at is not null and purged_at is null;

-- A-2) 알림 종류: 탈퇴·다시 가입
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind = any (array[
  'email_sent','email_received','settlement_due','weekly_upload_done','weekly_upload_skipped','weekly_upload_reminder',
  'outreach_due','outreach_full','outreach_reply','outreach_auto','account_withdrawn','account_rejoined']));

-- A-3) 프로필 보호 트리거: 본인 탈퇴·다시 가입 함수가 거는 표시(app.profile_self_service)가 있을 때만
--      본인 행의 활성·승인을 바꾸게 한다. 역할·유형·소속·구성원 관리 권한은 그때도 그대로 막는다.
--      탈퇴한 계정은 '복구'(admin_restore_account)나 본인 다시 가입으로만 다시 켠다(활성 단추로 켜지 않게).
create or replace function private.guard_profile_columns() returns trigger
language plpgsql security definer set search_path = '' as $$
declare r text := (select private.current_app_role())::text;
begin
  if (select auth.uid()) is null then return new; end if;
  if coalesce(current_setting('app.profile_self_service', true), '') = 'on' then
    if new.id = (select auth.uid()) and old.id = new.id
       and new.role is not distinct from old.role and new.user_kind is not distinct from old.user_kind
       and new.company_id is not distinct from old.company_id and new.can_manage_people is not distinct from old.can_manage_people then
      return new;
    end if;
    raise exception '본인 계정의 탈퇴·다시 가입만 할 수 있습니다.' using errcode = '42501';
  end if;
  if old.withdrawn_at is not null and new.withdrawn_at is not null and new.active and not old.active then
    raise exception '탈퇴한 계정은 활성 단추 대신 ''복구''로 되살려 주세요.' using errcode = '42501';
  end if;
  if (new.role is distinct from old.role or new.user_kind is distinct from old.user_kind
      or new.company_id is distinct from old.company_id or new.approved is distinct from old.approved
      or new.active is distinct from old.active) and coalesce(r, '') not in ('host','admin') then
    raise exception '역할·승인·소속은 관리자만 바꿀 수 있습니다.' using errcode = '42501';
  end if;
  if new.can_manage_people is distinct from old.can_manage_people and coalesce(r, '') <> 'host' then
    raise exception '구성원 정보 관리 권한은 소유자(host)만 줄 수 있습니다.' using errcode = '42501';
  end if;
  return new;
end $$;

-- 예전 보호 트리거(private.guard_profile_change)가 있는 DB면 같은 표시를 알아보게 맞춘다(본문은 20261204120000과 같고 맨 앞 분기만 추가).
do $do$
begin
  if to_regprocedure('private.guard_profile_change()') is not null then
    execute $f$
      create or replace function private.guard_profile_change() returns trigger
      language plpgsql security definer set search_path=public
      as $body$
      declare actor_role public.app_role;
      begin
       if auth.uid() is null then
        if current_user in ('postgres','supabase_admin') then return new; end if;
        raise insufficient_privilege using message='Authenticated profile administrator required';
       end if;
       if current_setting('app.profile_self_service', true) = 'on' then
        if new.id<>auth.uid() or old.id<>new.id or new.role is distinct from old.role or new.user_kind is distinct from old.user_kind
           or new.company_id is distinct from old.company_id then
         raise insufficient_privilege using message='Self service may change only own status';
        end if;
        return new;
       end if;
       if current_setting('app.profile_details_edit', true) = 'on' then
        if new.id<>old.id or new.role is distinct from old.role or new.user_kind is distinct from old.user_kind
           or new.company_id is distinct from old.company_id or new.approved is distinct from old.approved
           or new.active is distinct from old.active then
         raise insufficient_privilege using message='Profile administrator required';
        end if;
        return new;
       end if;
       actor_role := private.current_app_role();
       if actor_role is null or actor_role not in ('host','admin') then
        raise insufficient_privilege using message='Profile administrator required';
       end if;
       if actor_role <> 'host' and (old.role='host' or new.role='host') then
        raise insufficient_privilege using message='Only host may change host privileges';
       end if;
       if old.id=auth.uid() and old.role='host' and (new.role<>'host' or not new.active or not new.approved) then
        raise check_violation using message='Host cannot revoke own access';
       end if;
       if new.id<>old.id then raise check_violation using message='Profile identity cannot change'; end if;
       return new;
      end $body$
    $f$;
  end if;
end $do$;

-- A-4) 본인 탈퇴. 소유자는 탈퇴 불가, 마지막 관리자도 불가. 업무 기록(배정·회차·보고서·명단)은 건드리지 않는다.
create or replace function public.withdraw_my_account(p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare me public.profiles; v_reason text := nullif(btrim(coalesce(p_reason, '')), ''); v_at timestamptz := now(); v_until timestamptz;
begin
  if (select auth.uid()) is null then raise exception '로그인이 필요합니다.' using errcode = '42501'; end if;
  select * into me from public.profiles where id = (select auth.uid()) for update;
  if not found then raise exception '계정을 찾을 수 없습니다.' using errcode = '42501'; end if;
  if me.withdrawn_at is not null then raise exception '이미 탈퇴한 계정입니다.' using errcode = '22023'; end if;
  if me.role = 'host' then
    raise exception '소유자(host) 계정은 탈퇴할 수 없습니다. 다른 관리자에게 소유자를 넘긴 뒤 탈퇴해 주세요.' using errcode = '42501';
  end if;
  if me.role = 'admin' and not exists (select 1 from public.profiles p where p.id <> me.id and p.role in ('host','admin')
      and p.active and p.approved and p.withdrawn_at is null) then
    raise exception '마지막 관리자라서 탈퇴할 수 없습니다. 다른 관리자를 먼저 지정해 주세요.' using errcode = '42501';
  end if;
  v_until := v_at + interval '5 years';
  perform set_config('app.profile_self_service', 'on', true);
  update public.profiles set active = false, withdrawn_at = v_at, withdraw_reason = left(v_reason, 300),
    retain_until = v_until, rejoined_at = null where id = me.id;
  perform set_config('app.profile_self_service', '', true);
  perform private.notify_admins('account_withdrawn', '계정 탈퇴',
    coalesce(nullif(me.display_name, ''), '구성원') || '님이 탈퇴했어요 · 개인정보 보관 ' || to_char(v_until at time zone 'Asia/Seoul', 'YYYY-MM-DD') || '까지'
      || case when v_reason is not null then ' · 사유: ' || left(v_reason, 80) else '' end,
    'account-withdrawn:' || me.id || ':' || floor(extract(epoch from v_at))::bigint);
  return jsonb_build_object('withdrawn_at', v_at, 'retain_until', v_until);
end $$;
revoke all on function public.withdraw_my_account(text) from public, anon;
grant execute on function public.withdraw_my_account(text) to authenticated;

-- A-5) 본인 다시 가입: 보관 중인 이전 정보로 되살리고 승인 대기로 돌린다(관리자 승인 후 사용).
create or replace function public.rejoin_my_account()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare me public.profiles; v_at timestamptz := now();
begin
  if (select auth.uid()) is null then raise exception '로그인이 필요합니다.' using errcode = '42501'; end if;
  select * into me from public.profiles where id = (select auth.uid()) for update;
  if not found then raise exception '계정을 찾을 수 없습니다.' using errcode = '42501'; end if;
  if me.withdrawn_at is null then raise exception '탈퇴한 계정이 아닙니다.' using errcode = '22023'; end if;
  if me.purged_at is not null or (me.retain_until is not null and me.retain_until <= v_at) then
    raise exception '보관 기간이 지나 이전 정보가 없습니다. 새로 가입해 주세요.' using errcode = '22023';
  end if;
  perform set_config('app.profile_self_service', 'on', true);
  update public.profiles set active = true, approved = false, withdrawn_at = null, withdraw_reason = null,
    retain_until = null, rejoined_at = v_at where id = me.id;
  perform set_config('app.profile_self_service', '', true);
  perform private.notify_admins('account_rejoined', '다시 가입 · 승인 필요',
    coalesce(nullif(me.display_name, ''), '구성원') || '님이 이전 정보로 다시 가입했어요. 계정 및 권한에서 승인해 주세요.',
    'account-rejoined:' || me.id || ':' || floor(extract(epoch from v_at))::bigint);
  return jsonb_build_object('rejoined_at', v_at, 'approved', false);
end $$;
revoke all on function public.rejoin_my_account() from public, anon;
grant execute on function public.rejoin_my_account() to authenticated;

-- A-6) 관리자 복구: 탈퇴한 계정을 바로 사용 상태로 되살린다(소유자 계정은 소유자만).
create or replace function public.admin_restore_account(p_profile uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare r text := (select private.current_app_role())::text; t public.profiles;
begin
  if coalesce(r, '') not in ('host','admin') then raise exception '관리자만 복구할 수 있습니다.' using errcode = '42501'; end if;
  select * into t from public.profiles where id = p_profile for update;
  if not found then raise exception '계정을 찾을 수 없습니다.' using errcode = 'P0002'; end if;
  if t.withdrawn_at is null then raise exception '탈퇴한 계정이 아닙니다.' using errcode = '22023'; end if;
  if t.purged_at is not null then raise exception '보관 기간이 지나 정보가 지워진 계정은 복구할 수 없습니다.' using errcode = '22023'; end if;
  if t.role = 'host' and r <> 'host' then raise exception '소유자 계정은 소유자만 복구할 수 있습니다.' using errcode = '42501'; end if;
  update public.profiles set active = true, approved = true, withdrawn_at = null, withdraw_reason = null,
    retain_until = null, rejoined_at = now() where id = p_profile;
end $$;
revoke all on function public.admin_restore_account(uuid) from public, anon;
grant execute on function public.admin_restore_account(uuid) to authenticated;

-- A-7) 보관 기간(5년)이 지난 탈퇴 계정의 개인정보 지우기. 예약 작업(pg_cron)이 매일 부른다(직접 호출 불가).
--      프로필 개인 칸·활동 기록 안의 개인 칸·알림을 지우고, 로그인 계정은 이메일을 바꾸고 막는다(같은 이메일로 오면 새 가입).
--      업무 기록(배정·회차·보고서·의견)은 계정 id로만 연결돼 있어 그대로 둔다.
create or replace function private.purge_expired_withdrawn_profiles()
returns integer language plpgsql security definer set search_path = '' as $$
declare r record; n integer := 0;
  keys text[] := array['email','display_name','title','department','phone','bio','region','expertise','avatar_path','username','withdraw_reason'];
begin
  for r in select id from public.profiles
            where withdrawn_at is not null and purged_at is null and retain_until is not null and retain_until <= now()
            for update skip locked loop
    update public.profiles set display_name = '탈퇴한 사용자', email = null, title = null, department = null, phone = null, bio = null,
      region = null, expertise = '{}', avatar_path = null, username = null, withdraw_reason = null, company_id = null,
      active = false, approved = false, can_manage_people = false, purged_at = now()
     where id = r.id;
    update public.activity_log set old_row = case when old_row is null then null else old_row - keys end,
                                   new_row = case when new_row is null then null else new_row - keys end
     where table_name = 'profiles' and row_id = r.id::text;
    delete from public.notifications where user_id = r.id;
    update auth.users set email = 'withdrawn-' || r.id || '@deleted.invalid', raw_user_meta_data = '{}'::jsonb,
      encrypted_password = '', banned_until = 'infinity'::timestamptz where id = r.id;
    if to_regclass('auth.identities') is not null then
      execute 'delete from auth.identities where user_id = $1' using r.id;
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function private.purge_expired_withdrawn_profiles() from public, anon, authenticated;

do $do$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'profile-retention-purge';
    -- 매일 03:10 (한국 시간) = 18:10 UTC
    perform cron.schedule('profile-retention-purge', '10 18 * * *', 'select private.purge_expired_withdrawn_profiles()');
  end if;
end $do$;

-- ───────── B. 대시보드 KPI 목표·수기 보정 ─────────
-- 자동 집계는 화면이 계산하고, 여기에는 관리자가 정한 목표와 보정만 둔다. 바꾼 기록은 활동 기록(activity_log)에 남는다.
create table if not exists public.kpi_settings (
  id uuid primary key default gen_random_uuid(),
  kpi text not null unique check (kpi in ('diagnosis','consulting','ir')),
  year_target integer not null check (year_target between 1 and 100000),
  monthly_target integer check (monthly_target is null or monthly_target between 0 and 100000),
  pacing text not null default 'fixed' check (pacing in ('fixed','spread')),
  adjust_mode text not null default 'none' check (adjust_mode in ('none','add','replace')),
  adjust_value integer not null default 0 check (adjust_value between -100000 and 100000),
  adjust_note text check (adjust_note is null or char_length(adjust_note) <= 300),
  count_unnumbered_ir boolean not null default false,
  updated_by uuid references public.profiles(id) on delete set null default auth.uid(),
  updated_at timestamptz not null default now(),
  check (adjust_mode <> 'replace' or adjust_value >= 0)
);
insert into public.kpi_settings (kpi, year_target, monthly_target, updated_by) values
  ('diagnosis', 90, 6, null), ('consulting', 330, 30, null), ('ir', 15, null, null)
on conflict (kpi) do nothing;

alter table public.kpi_settings enable row level security;
revoke all on public.kpi_settings from public, anon, authenticated;
grant select, insert, update on public.kpi_settings to authenticated;
drop policy if exists kpi_settings_read on public.kpi_settings;
create policy kpi_settings_read on public.kpi_settings for select to authenticated
  using ((select private.current_app_role()) is not null);
drop policy if exists kpi_settings_admin_insert on public.kpi_settings;
create policy kpi_settings_admin_insert on public.kpi_settings for insert to authenticated
  with check ((select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role));
drop policy if exists kpi_settings_admin_update on public.kpi_settings;
create policy kpi_settings_admin_update on public.kpi_settings for update to authenticated
  using ((select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role))
  with check ((select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role));

create or replace function private.kpi_settings_touch() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.updated_at := now();
  new.updated_by := coalesce((select auth.uid()), new.updated_by);
  return new;
end $$;
revoke all on function private.kpi_settings_touch() from public, anon, authenticated;
drop trigger if exists kpi_settings_touch on public.kpi_settings;
create trigger kpi_settings_touch before insert or update on public.kpi_settings
  for each row execute function private.kpi_settings_touch();
drop trigger if exists activity_log_trg on public.kpi_settings;
create trigger activity_log_trg after insert or update or delete on public.kpi_settings
  for each row execute function private.log_activity();

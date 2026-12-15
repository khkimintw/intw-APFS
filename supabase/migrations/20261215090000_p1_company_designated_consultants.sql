-- 경영체가 직접 데려온(지정한) 컨설턴트: 헤드 없는 단독 컨설턴트. 배정된 경영체만 본다.
-- 헤드 컨설턴트는 자기 팀 구성원을 추가하고 로그인 계정까지 만들 수 있다.

alter table public.consultants add column if not exists source text not null default 'team';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'consultants_source_check') then
    alter table public.consultants add constraint consultants_source_check check (source in ('team','company'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'consultants_company_solo') then
    alter table public.consultants add constraint consultants_company_solo check (source = 'team' or (head_id is null and not is_head));
  end if;
end $$;

-- 로그인 계정 만들기(권한 확인 없음: 아래 공개 함수들이 확인한 뒤 부른다)
create or replace function private.create_consultant_login(p_consultant uuid, p_username text, p_password text)
returns jsonb language plpgsql security definer set search_path = ''
as $fn$
declare con public.consultants; uname text := lower(btrim(coalesce(p_username, ''))); uid uuid := gen_random_uuid(); mail text;
begin
  select * into con from public.consultants where id = p_consultant;
  if not found then raise exception '명단에 없는 컨설턴트입니다.' using errcode = '23503'; end if;
  if con.profile_id is not null then raise exception '%님은 이미 계정이 있어요.', con.name using errcode = '23505'; end if;
  if uname !~ '^[a-z0-9][a-z0-9._-]{2,29}$' then raise exception '아이디는 영문 소문자·숫자·. _ - 로 3~30자예요.' using errcode = '22023'; end if;
  if length(coalesce(p_password, '')) < 8 then raise exception '처음 비밀번호는 8자 이상으로 정해 주세요.' using errcode = '22023'; end if;
  mail := uname || '@id.apfs.local';
  if exists (select 1 from public.profiles where username = uname) or exists (select 1 from auth.users where lower(email) = mail) then
    raise exception '이미 쓰는 아이디예요: %', uname using errcode = '23505';
  end if;
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                          raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                          confirmation_token, recovery_token, email_change_token_new, email_change)
  values ('00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated', mail,
          extensions.crypt(p_password, extensions.gen_salt('bf')), now(),
          jsonb_build_object('provider', 'email', 'providers', jsonb_build_array('email')),
          jsonb_build_object('name', con.name), now(), now(), '', '', '', '');
  insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (gen_random_uuid(), uid, uid::text, jsonb_build_object('sub', uid::text, 'email', mail, 'email_verified', true), 'email', now(), now(), now());
  update public.profiles set display_name = con.name, username = uname, must_change_password = true,
         role = 'user', user_kind = 'consultant', approved = true, active = true,
         phone = coalesce(phone, con.phone), region = coalesce(region, con.region[1])
   where id = uid;
  update public.consultants set profile_id = uid where id = con.id;
  return jsonb_build_object('profile_id', uid, 'username', uname, 'name', con.name, 'consultant_id', con.id);
end $fn$;
revoke all on function private.create_consultant_login(uuid, text, text) from public, anon, authenticated;

-- 내가 헤드인 명단 행 id (없으면 null)
create or replace function private.my_head_id()
returns uuid language sql stable security definer set search_path = ''
as $fn$
  select c.id from public.consultants c join public.profiles p on p.id = c.profile_id
   where c.profile_id = (select auth.uid()) and c.is_head and c.active and p.active and p.approved limit 1
$fn$;
revoke all on function private.my_head_id() from public, anon;
grant execute on function private.my_head_id() to authenticated;

-- 계정 발급: 관리자는 누구나, 헤드는 자기 팀 구성원만
create or replace function public.issue_consultant_account(p_consultant uuid, p_username text, p_password text)
returns jsonb language plpgsql security definer set search_path = ''
as $fn$
declare con public.consultants; head uuid := private.my_head_id();
begin
  select * into con from public.consultants where id = p_consultant;
  if not found then raise exception '명단에 없는 컨설턴트입니다.' using errcode = '23503'; end if;
  if not ((select private.current_app_role()) in ('host','admin') or (head is not null and con.head_id = head)) then
    raise exception '계정 발급은 관리자나 소속 헤드 컨설턴트만 할 수 있습니다.' using errcode = '42501';
  end if;
  return private.create_consultant_login(p_consultant, p_username, p_password);
end $fn$;
revoke all on function public.issue_consultant_account(uuid, text, text) from public, anon;
grant execute on function public.issue_consultant_account(uuid, text, text) to authenticated;

-- 컨설턴트 추가(+계정, +경영체 배정)
--  헤드: 자기 팀 구성원만(source 'team', head = 나). 경영체 배정은 하지 않는다.
--  관리자: 팀 구성원(p_head 지정) 또는 경영체 지정 단독 컨설턴트(source 'company', p_company 필수).
create or replace function public.add_consultant_with_account(
  p_name text, p_phone text, p_source text, p_head uuid, p_username text, p_password text,
  p_company uuid default null, p_kinds text[] default null)
returns jsonb language plpgsql security definer set search_path = ''
as $fn$
declare admin boolean := (select private.current_app_role()) in ('host','admin'); head uuid := private.my_head_id();
        nm text := btrim(coalesce(p_name, '')); src text := coalesce(p_source, 'team'); hid uuid; cid uuid; k text; out jsonb;
begin
  if nm = '' or length(nm) > 40 then raise exception '이름을 확인해 주세요.' using errcode = '22023'; end if;
  if src not in ('team','company') then raise exception '구분이 올바르지 않습니다.' using errcode = '22023'; end if;
  if admin then
    hid := case when src = 'team' then p_head end;
    if hid is not null and not exists (select 1 from public.consultants where id = hid and is_head and active) then
      raise exception '헤드 컨설턴트를 다시 골라 주세요.' using errcode = '22023';
    end if;
    if src = 'company' and p_company is null then raise exception '지정한 경영체를 골라 주세요.' using errcode = '22023'; end if;
  elsif head is not null then
    if src <> 'team' or p_company is not null then raise exception '헤드는 자기 팀 구성원만 추가할 수 있어요.' using errcode = '42501'; end if;
    hid := head;
  else
    raise exception '컨설턴트 추가는 관리자나 헤드 컨설턴트만 할 수 있습니다.' using errcode = '42501';
  end if;
  insert into public.consultants(name, phone, team, source, head_id, is_head, active, created_by)
  values (nm, nullif(btrim(coalesce(p_phone, '')), ''),
          case when src = 'company' then '경영체 지정' else (select name || ' 팀' from public.consultants where id = hid) end,
          src, hid, false, true, (select auth.uid()))
  returning id into cid;
  out := private.create_consultant_login(cid, p_username, p_password);
  if p_company is not null then
    foreach k in array coalesce(p_kinds, array['custom']) loop
      if k in ('diagnosis','custom') then
        insert into public.company_assignments(company_id, consultant_id, kind, created_by)
        values (p_company, cid, k, (select auth.uid())) on conflict do nothing;
      end if;
    end loop;
  end if;
  return out;
end $fn$;
revoke all on function public.add_consultant_with_account(text, text, text, uuid, text, text, uuid, text[]) from public, anon;
grant execute on function public.add_consultant_with_account(text, text, text, uuid, text, text, uuid, text[]) to authenticated;

-- 이전 버전의 계정 발급 본문은 private 함수로 옮겼다.

-- 컨설턴트 팀(헤드·소속)과 경영체 배정(기업진단·맞춤형 컨설팅, 여러 명 가능), 아이디 로그인용 계정 발급.
-- * consultants.is_head / head_id: 헤드 컨설턴트는 본인과 head_id가 본인인 소속 컨설턴트의 경영체를 모두 본다.
-- * company_assignments: (경영체, 컨설턴트, 종류) 한 줄. 종류 = diagnosis(기업진단) | custom(맞춤형 컨설팅).
--   예전 화면 호환을 위해 companies.consultant_id/assigned_consultant_id 는 '맞춤형 첫 담당(없으면 진단 첫 담당)'으로 맞춰 둔다.
-- * 접근: 컨설턴트 계정은 자기(또는 자기 팀) 배정 경영체만. 모든 기존 정책의 '담당 계정 1명' 비교를 private.can_see_company 로 바꾼다.
-- * 계정: 관리자가 아이디(username)·처음 비밀번호로 발급(비밀번호는 DB에 해시로만 저장), 첫 로그인 때 비밀번호를 바꾼다.

-- 1) 팀 구조
alter table public.consultants add column if not exists is_head boolean not null default false;
alter table public.consultants add column if not exists head_id uuid references public.consultants(id) on delete set null;
create index if not exists consultants_head_idx on public.consultants(head_id);

-- 2) 배정
create table if not exists public.company_assignments (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  consultant_id uuid not null references public.consultants(id) on delete cascade,
  kind text not null check (kind in ('diagnosis','custom')),
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null,
  unique (company_id, consultant_id, kind)
);
create index if not exists company_assignments_consultant_idx on public.company_assignments(consultant_id);
create index if not exists company_assignments_company_idx on public.company_assignments(company_id);

-- 3) 계정
alter table public.profiles add column if not exists username text;
alter table public.profiles add column if not exists must_change_password boolean not null default false;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'profiles_username_format') then
    alter table public.profiles add constraint profiles_username_format check (username is null or username ~ '^[a-z0-9][a-z0-9._-]{2,29}$');
  end if;
end $$;
create unique index if not exists profiles_username_key on public.profiles(username);

-- 4) 보는 범위
create or replace function private.my_consultant_scope()
returns setof uuid language sql stable security definer set search_path = ''
as $fn$
  with me as (
    select c.id, c.is_head from public.consultants c join public.profiles p on p.id = c.profile_id
     where c.profile_id = (select auth.uid()) and c.active and p.active and p.approved)
  select id from me
  union
  select c.id from public.consultants c join me on c.head_id = me.id where me.is_head
$fn$;
revoke all on function private.my_consultant_scope() from public, anon;
grant execute on function private.my_consultant_scope() to authenticated;

create or replace function private.can_see_company(target uuid)
returns boolean language sql stable security definer set search_path = ''
as $fn$
  select (select private.current_app_role()) = 'user'::public.app_role
     and exists (select 1 from public.company_assignments a
                  where a.company_id = target and a.consultant_id in (select private.my_consultant_scope()))
$fn$;
revoke all on function private.can_see_company(uuid) from public, anon;
grant execute on function private.can_see_company(uuid) to authenticated;

create or replace function private.is_company_assigned(target_company uuid)
returns boolean language sql stable security definer set search_path = 'public'
as $fn$ select private.can_see_company(target_company) $fn$;

create or replace function private.can_access_company_documents(target uuid, write boolean)
returns boolean language sql stable security definer set search_path = ''
as $fn$
  select exists (
    select 1 from public.companies c join public.profiles p on p.id = (select auth.uid())
    where c.id = target and p.active and p.approved and (
      (select private.current_app_role()) in ('host','admin')
      or ((select private.current_app_role()) = 'user' and p.user_kind = 'consultant' and private.can_see_company(c.id))
      or (not write and (select private.current_app_role()) = 'user' and p.user_kind = 'client' and p.company_id = c.id)
    )
  );
$fn$;

-- 5) 기존 정책의 '담당 계정 1명' 비교를 배정 기반으로
alter policy companies_read_scope on public.companies using (
  (private.current_app_role() = any (array['host'::public.app_role, 'admin'::public.app_role]))
  or private.can_see_company(id)
  or ((private.current_app_role() = 'user'::public.app_role) and exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.company_id = companies.id))
);
do $$
declare r record; q text; w text; stmt text;
begin
  for r in select policyname, cmd, qual, with_check from pg_policies
            where schemaname = 'storage' and tablename = 'objects'
              and (coalesce(qual,'') || coalesce(with_check,'')) like '%c.assigned_consultant_id = p.id%' loop
    q := replace(r.qual, '(c.assigned_consultant_id = p.id)', 'private.can_see_company(c.id)');
    w := replace(r.with_check, '(c.assigned_consultant_id = p.id)', 'private.can_see_company(c.id)');
    stmt := format('alter policy %I on storage.objects', r.policyname);
    if q is not null then stmt := stmt || ' using (' || q || ')'; end if;
    if w is not null then stmt := stmt || ' with check (' || w || ')'; end if;
    execute stmt;
  end loop;
end $$;

-- 헤드는 소속 컨설턴트 명단을 본다
drop policy if exists consultants_team_read on public.consultants;
create policy consultants_team_read on public.consultants for select to authenticated
  using (id in (select private.my_consultant_scope()));

alter table public.company_assignments enable row level security;
revoke all on public.company_assignments from public, anon, authenticated;
grant select on public.company_assignments to authenticated;
drop policy if exists company_assignments_read on public.company_assignments;
create policy company_assignments_read on public.company_assignments for select to authenticated
  using ((select private.current_app_role()) in ('host','admin') or private.can_see_company(company_id));

-- 6) 예전 단일 담당 칸 맞추기
create or replace function private.refresh_company_primary(target uuid)
returns void language plpgsql security definer set search_path = ''
as $fn$
declare cid uuid; pid uuid;
begin
  select a.consultant_id into cid from public.company_assignments a
   where a.company_id = target order by (a.kind = 'custom') desc, a.created_at limit 1;
  select profile_id into pid from public.consultants where id = cid;
  perform set_config('app.consultant_sync', 'on', true);
  update public.companies set consultant_id = cid, assigned_consultant_id = pid
   where id = target and (consultant_id is distinct from cid or assigned_consultant_id is distinct from pid);
  perform set_config('app.consultant_sync', '', true);
end $fn$;
revoke all on function private.refresh_company_primary(uuid) from public, anon, authenticated;

create or replace function private.company_assignments_changed()
returns trigger language plpgsql security definer set search_path = ''
as $fn$
begin
  perform private.refresh_company_primary(coalesce(new.company_id, old.company_id));
  return null;
end $fn$;
revoke all on function private.company_assignments_changed() from public, anon, authenticated;
drop trigger if exists company_assignments_primary on public.company_assignments;
create trigger company_assignments_primary after insert or update or delete on public.company_assignments
  for each row execute function private.company_assignments_changed();
drop trigger if exists activity_log_trg on public.company_assignments;
create trigger activity_log_trg after insert or update or delete on public.company_assignments
  for each row execute function private.log_activity();

-- 관리자가 예전 방식(기업 수정에서 담당 1명 선택)으로 바꾸면 맞춤형 배정을 그 사람으로 바꾼다
create or replace function private.mirror_legacy_consultant()
returns trigger language plpgsql security definer set search_path = ''
as $fn$
begin
  if coalesce(current_setting('app.consultant_sync', true), '') = 'on' then return null; end if;
  if tg_op = 'UPDATE' and new.consultant_id is not distinct from old.consultant_id then return null; end if;
  if tg_op = 'INSERT' and new.consultant_id is null then return null; end if;
  delete from public.company_assignments where company_id = new.id and kind = 'custom';
  if new.consultant_id is not null then
    insert into public.company_assignments(company_id, consultant_id, kind, created_by)
    values (new.id, new.consultant_id, 'custom', (select auth.uid())) on conflict do nothing;
  end if;
  return null;
end $fn$;
revoke all on function private.mirror_legacy_consultant() from public, anon, authenticated;
drop trigger if exists companies_mirror_legacy_consultant on public.companies;
create trigger companies_mirror_legacy_consultant after insert or update of consultant_id on public.companies
  for each row execute function private.mirror_legacy_consultant();

-- 7) 배정 바꾸기(관리자 또는 해당 팀의 헤드)
create or replace function private.can_manage_assignment(p_company uuid, p_consultant uuid)
returns boolean language sql stable security definer set search_path = ''
as $fn$
  select (select private.current_app_role()) in ('host','admin')
      or (exists (select 1 from public.consultants c where c.profile_id = (select auth.uid()) and c.is_head and c.active)
          and p_consultant in (select private.my_consultant_scope())
          and (p_company is null or private.can_see_company(p_company)))
$fn$;
revoke all on function private.can_manage_assignment(uuid, uuid) from public, anon, authenticated;

create or replace function public.add_company_assignment(p_company uuid, p_consultant uuid, p_kind text)
returns public.company_assignments language plpgsql security definer set search_path = ''
as $fn$
declare row public.company_assignments;
begin
  if p_kind not in ('diagnosis','custom') then raise exception '배정 종류가 올바르지 않습니다.' using errcode = '22023'; end if;
  if not exists (select 1 from public.consultants where id = p_consultant and active) then
    raise exception '명단에 없는(또는 비활성) 컨설턴트입니다.' using errcode = '23503';
  end if;
  if not private.can_manage_assignment(p_company, p_consultant) then
    raise exception '이 배정을 바꿀 권한이 없습니다.' using errcode = '42501';
  end if;
  insert into public.company_assignments(company_id, consultant_id, kind, created_by)
  values (p_company, p_consultant, p_kind, (select auth.uid()))
  on conflict (company_id, consultant_id, kind) do update set kind = excluded.kind
  returning * into row;
  return row;
end $fn$;
revoke all on function public.add_company_assignment(uuid, uuid, text) from public, anon;
grant execute on function public.add_company_assignment(uuid, uuid, text) to authenticated;

create or replace function public.remove_company_assignment(p_id uuid)
returns void language plpgsql security definer set search_path = ''
as $fn$
declare row public.company_assignments;
begin
  select * into row from public.company_assignments where id = p_id;
  if not found then return; end if;
  if not private.can_manage_assignment(row.company_id, row.consultant_id) then
    raise exception '이 배정을 바꿀 권한이 없습니다.' using errcode = '42501';
  end if;
  delete from public.company_assignments where id = p_id;
end $fn$;
revoke all on function public.remove_company_assignment(uuid) from public, anon;
grant execute on function public.remove_company_assignment(uuid) to authenticated;

-- 옮기기: 같은 경영체·종류를 다른 컨설턴트에게(드래그). 복사는 add 를 쓴다.
create or replace function public.move_company_assignment(p_id uuid, p_consultant uuid, p_kind text default null)
returns public.company_assignments language plpgsql security definer set search_path = ''
as $fn$
declare row public.company_assignments; kind_to text;
begin
  select * into row from public.company_assignments where id = p_id;
  if not found then raise exception '배정을 찾을 수 없습니다.' using errcode = 'P0002'; end if;
  kind_to := coalesce(p_kind, row.kind);
  if not private.can_manage_assignment(row.company_id, row.consultant_id) or not private.can_manage_assignment(row.company_id, p_consultant) then
    raise exception '이 배정을 바꿀 권한이 없습니다.' using errcode = '42501';
  end if;
  delete from public.company_assignments where id = p_id;
  return public.add_company_assignment(row.company_id, p_consultant, kind_to);
end $fn$;
revoke all on function public.move_company_assignment(uuid, uuid, text) from public, anon;
grant execute on function public.move_company_assignment(uuid, uuid, text) to authenticated;

-- 8) 계정 발급(관리자만). 아이디는 영문 소문자·숫자·._- 3~30자. 로그인 이메일은 아이디@id.apfs.local(내부용).
create or replace function public.issue_consultant_account(p_consultant uuid, p_username text, p_password text)
returns jsonb language plpgsql security definer set search_path = ''
as $fn$
declare con public.consultants; uname text := lower(btrim(coalesce(p_username, ''))); uid uuid := gen_random_uuid(); mail text;
begin
  if (select private.current_app_role()) is null or (select private.current_app_role()) not in ('host','admin') then
    raise exception '계정 발급은 관리자만 할 수 있습니다.' using errcode = '42501';
  end if;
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
  return jsonb_build_object('profile_id', uid, 'username', uname, 'name', con.name);
end $fn$;
revoke all on function public.issue_consultant_account(uuid, text, text) from public, anon;
grant execute on function public.issue_consultant_account(uuid, text, text) to authenticated;

-- 본인 아이디 바꾸기(내부 로그인 주소도 함께)
create or replace function public.set_my_username(p_username text)
returns text language plpgsql security definer set search_path = ''
as $fn$
declare uname text := lower(btrim(coalesce(p_username, ''))); me uuid := (select auth.uid()); old_mail text;
begin
  if me is null then raise exception '로그인이 필요합니다.' using errcode = '42501'; end if;
  if uname !~ '^[a-z0-9][a-z0-9._-]{2,29}$' then raise exception '아이디는 영문 소문자·숫자·. _ - 로 3~30자예요.' using errcode = '22023'; end if;
  if exists (select 1 from public.profiles where username = uname and id <> me)
     or exists (select 1 from auth.users where lower(email) = uname || '@id.apfs.local' and id <> me) then
    raise exception '이미 쓰는 아이디예요.' using errcode = '23505';
  end if;
  update public.profiles set username = uname where id = me;
  select email into old_mail from auth.users where id = me;
  if old_mail like '%@id.apfs.local' then
    update auth.users set email = uname || '@id.apfs.local', updated_at = now() where id = me;
    update auth.identities set identity_data = identity_data || jsonb_build_object('email', uname || '@id.apfs.local')
     where user_id = me and provider = 'email';
    update public.profiles set email = uname || '@id.apfs.local' where id = me;
  end if;
  return uname;
end $fn$;
revoke all on function public.set_my_username(text) from public, anon;
grant execute on function public.set_my_username(text) to authenticated;

create or replace function public.mark_password_changed()
returns void language sql security definer set search_path = ''
as $fn$ update public.profiles set must_change_password = false where id = (select auth.uid()) $fn$;
revoke all on function public.mark_password_changed() from public, anon;
grant execute on function public.mark_password_changed() to authenticated;

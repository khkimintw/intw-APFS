-- 컨설턴트 명단(로스터). 로그인 계정이 없어도 담당자를 등록하고 경영체를 배정할 수 있게 한다.
-- * public.consultants: 관리자가 만드는 명단. 로그인 계정(profile_id)은 나중에 연결된다.
-- * companies.consultant_id: 명단 기준 배정. 기존 assigned_consultant_id(프로필)는 RLS·저장소 정책이 쓰므로 트리거로 맞춰 둔다.
-- 여러 번 실행해도 안전하다. 적용 순서: 20261204120000_p1_people_profiles.sql 뒤.

-- 1) 명단 표 ---------------------------------------------------------------
create table if not exists public.consultants (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 60),
  email text check (email is null or (char_length(email) <= 240 and email = lower(btrim(email)) and email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$')),
  phone text check (phone is null or char_length(phone) <= 40),
  team text check (team is null or char_length(team) <= 40),
  region text[] not null default '{}' check (cardinality(region) <= 20),
  expertise text[] not null default '{}' check (cardinality(expertise) <= 20),
  capacity integer not null default 10 check (capacity between 1 and 200),
  memo text check (memo is null or char_length(memo) <= 500),
  active boolean not null default true,
  profile_id uuid unique references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null
);
create unique index if not exists consultants_email_uidx on public.consultants (lower(email)) where email is not null;
create index if not exists consultants_team_idx on public.consultants (team);

drop trigger if exists consultants_updated_at on public.consultants;
create trigger consultants_updated_at before update on public.consultants
  for each row execute procedure private.record_updated_at();

alter table public.consultants enable row level security;
drop policy if exists consultants_admin_all on public.consultants;
create policy consultants_admin_all on public.consultants for all to authenticated
  using ((select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role))
  with check ((select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role));
-- 컨설턴트 본인은 자기 행만 읽는다. 경영체 계정과 그 밖의 사용자는 읽지 못한다(정책이 없으면 거부).
drop policy if exists consultants_self_read on public.consultants;
create policy consultants_self_read on public.consultants for select to authenticated
  using (profile_id is not null and profile_id = (select auth.uid()) and (select private.current_app_role()) is not null);
revoke all on public.consultants from anon;
grant select, insert, update, delete on public.consultants to authenticated;

-- 2) 경영체의 명단 배정 열 ---------------------------------------------------
alter table public.companies add column if not exists consultant_id uuid references public.consultants(id) on delete set null;
create index if not exists companies_consultant_idx on public.companies (consultant_id);
-- 이 표는 열 단위로 권한을 준다. 읽기는 기존 RLS(관리자 전체·컨설턴트 본인 담당), 쓰기는 아래 트리거가 관리자로 제한한다.
grant select (consultant_id), insert (consultant_id), update (consultant_id) on public.companies to authenticated;

-- 3) 계정 연결: 승인·활성 컨설턴트 계정의 이메일이 명단과 같으면 연결한다 ---------
create or replace function private.link_consultant_profile(p_profile uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare pr public.profiles;
begin
  select * into pr from public.profiles where id = p_profile;
  if not found or pr.email is null or not (pr.approved and pr.active and pr.role = 'user' and pr.user_kind = 'consultant') then return; end if;
  update public.consultants c set profile_id = pr.id
   where c.profile_id is null and lower(c.email) = lower(btrim(pr.email))
     and not exists (select 1 from public.consultants o where o.profile_id = pr.id);
end $$;
revoke all on function private.link_consultant_profile(uuid) from public, anon, authenticated;

create or replace function private.profiles_link_consultant() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform private.link_consultant_profile(new.id);
  return null;
end $$;
revoke all on function private.profiles_link_consultant() from public, anon, authenticated;
drop trigger if exists profiles_link_consultant on public.profiles;
create trigger profiles_link_consultant after insert or update of email, approved, active, role, user_kind on public.profiles
  for each row execute function private.profiles_link_consultant();

-- 4) 배정 열 동기화 --------------------------------------------------------
-- consultant_id가 바뀌면 assigned_consultant_id를 명단의 계정으로 맞추고,
-- 예전 방식으로 assigned_consultant_id만 바뀌면 그 계정의 명단 행을 consultant_id로 맞춘다.
-- 트리거 이름을 'companies_a_…'로 해서 기존 guard_company_assignment 트리거보다 먼저 돈다.
create or replace function private.sync_company_consultant() returns trigger
language plpgsql security definer set search_path = '' as $$
declare r public.consultants; explicit boolean;
begin
  explicit := case when tg_op = 'INSERT' then new.consultant_id is not null else new.consultant_id is distinct from old.consultant_id end;
  if explicit and coalesce(current_setting('app.consultant_sync', true), '') = 'on' then
    return new; -- 마이그레이션·내부 동기화: 검사와 계정 맞춤을 건너뛴다
  end if;
  if explicit then
    -- 로그인한 사용자가 직접 명단 배정을 바꾸는 것은 관리자만 할 수 있다(소유자·관리자). 마이그레이션·내부 동기화는 uid가 없다.
    if (select auth.uid()) is not null and coalesce((select private.current_app_role())::text, '') not in ('host', 'admin') then
      raise exception '명단 배정은 관리자만 바꿀 수 있습니다.' using errcode = '42501';
    end if;
    if new.consultant_id is null then
      new.assigned_consultant_id := null;
    else
      select * into r from public.consultants where id = new.consultant_id;
      if not found then raise exception '명단에 없는 컨설턴트입니다.' using errcode = '23503'; end if;
      if not r.active then raise exception '비활성 컨설턴트에게는 배정할 수 없습니다.' using errcode = '23514'; end if;
      new.assigned_consultant_id := r.profile_id;
    end if;
  elsif (tg_op = 'INSERT' and new.assigned_consultant_id is not null)
     or (tg_op = 'UPDATE' and new.assigned_consultant_id is distinct from old.assigned_consultant_id
         and coalesce(current_setting('app.consultant_sync', true), '') <> 'on') then
    if new.assigned_consultant_id is null then
      new.consultant_id := null;
    else
      select id into new.consultant_id from public.consultants where profile_id = new.assigned_consultant_id;
    end if;
  end if;
  return new;
end $$;
revoke all on function private.sync_company_consultant() from public, anon, authenticated;
drop trigger if exists companies_a_sync_consultant on public.companies;
create trigger companies_a_sync_consultant before insert or update of consultant_id, assigned_consultant_id on public.companies
  for each row execute function private.sync_company_consultant();

-- 명단 행의 계정 연결이 바뀌면 그 컨설턴트의 경영체를 모두 새 계정으로 맞춘다.
create or replace function private.sync_consultant_companies() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.profile_id is distinct from old.profile_id then
    perform set_config('app.consultant_sync', 'on', true);
    update public.companies set assigned_consultant_id = new.profile_id where consultant_id = new.id;
    perform set_config('app.consultant_sync', '', true);
  end if;
  return null;
end $$;
revoke all on function private.sync_consultant_companies() from public, anon, authenticated;
drop trigger if exists consultants_sync_companies on public.consultants;
create trigger consultants_sync_companies after update of profile_id on public.consultants
  for each row execute function private.sync_consultant_companies();

-- 연결하려는 계정은 승인·활성 컨설턴트여야 한다(회사 쪽 guard가 거절하는 상태를 미리 막는다).
create or replace function private.guard_consultant_link() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.profile_id is not null and (tg_op = 'INSERT' or new.profile_id is distinct from old.profile_id) then
    if not exists (select 1 from public.profiles p where p.id = new.profile_id and p.role = 'user' and p.user_kind = 'consultant' and p.approved and p.active) then
      raise exception '승인된 활성 컨설턴트 계정만 연결할 수 있습니다.' using errcode = '23514';
    end if;
  end if;
  return new;
end $$;
revoke all on function private.guard_consultant_link() from public, anon, authenticated;
drop trigger if exists consultants_guard_link on public.consultants;
create trigger consultants_guard_link before insert or update of profile_id on public.consultants
  for each row execute function private.guard_consultant_link();

-- 5) 기존 배정 되살리기(있다면): 프로필 담당자를 명단에 옮기고 consultant_id를 채운다 ----
insert into public.consultants (name, email, phone, team, region, expertise, active, profile_id)
select coalesce(nullif(btrim(p.display_name), ''), split_part(coalesce(p.email, 'consultant'), '@', 1)),
       nullif(lower(btrim(p.email)), ''), null, null, '{}', '{}', true,
       case when p.approved and p.active and p.role = 'user' and p.user_kind = 'consultant' then p.id end
  from public.profiles p
 where p.id in (select assigned_consultant_id from public.companies where assigned_consultant_id is not null)
   and not exists (select 1 from public.consultants c where c.profile_id = p.id)
   and (p.email is null or not exists (select 1 from public.consultants c where lower(c.email) = lower(btrim(p.email))))
on conflict do nothing;
update public.consultants c set profile_id = p.id
  from public.profiles p
 where c.profile_id is null and p.email is not null and lower(c.email) = lower(btrim(p.email))
   and p.approved and p.active and p.role = 'user' and p.user_kind = 'consultant'
   and not exists (select 1 from public.consultants o where o.profile_id = p.id);
select set_config('app.consultant_sync', 'on', false);
update public.companies co set consultant_id = c.id
  from public.consultants c
 where co.consultant_id is null and co.assigned_consultant_id is not null
   and (c.profile_id = co.assigned_consultant_id
        or (c.profile_id is null and lower(c.email) = (select lower(btrim(p.email)) from public.profiles p where p.id = co.assigned_consultant_id)));
select set_config('app.consultant_sync', '', false);

-- 6) 활동 기록·되돌리기 ----------------------------------------------------
drop trigger if exists activity_log_trg on public.consultants;
create trigger activity_log_trg after insert or update or delete on public.consultants
  for each row execute function private.log_activity();

create or replace function public.revert_activity(p_id bigint) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  role_name text := (select private.current_app_role())::text;
  target public.activity_log; e public.activity_log;
  pk text; cur jsonb; k text; cols text; vals text; n int; total int := 0;
begin
  if role_name is null or role_name not in ('host','admin') then raise exception '관리자만 되돌릴 수 있습니다.' using errcode = '42501'; end if;
  select * into target from public.activity_log where id = p_id;
  if not found then raise exception '기록을 찾을 수 없습니다.' using errcode = 'P0002'; end if;
  perform set_config('app.revert_of', p_id::text, true);
  for e in select * from public.activity_log
            where tx_id = target.tx_id and reverted_at is null and table_name <> 'storage.objects'
              and created_at between target.created_at - interval '1 day' and target.created_at + interval '1 day'
            order by (case when table_name = 'consultants' and action = 'DELETE' then 0 else 1 end), id desc for update loop
    if e.table_name not in ('companies','company_admin_private','consultation_sessions','company_document_links','ir_events','profiles','privacy_settings','consultants') then
      raise exception '되돌릴 수 없는 기록입니다.' using errcode = '22023';
    end if;
    if e.table_name in ('profiles','privacy_settings') and role_name <> 'host' then raise exception '계정 권한 변경은 소유자(host)만 되돌릴 수 있습니다.' using errcode = '42501'; end if;
    pk := case when e.table_name = 'company_admin_private' then 'company_id' else 'id' end;
    if e.action = 'INSERT' then
      execute format('delete from public.%I where %I::text = $1', e.table_name, pk) using e.row_id;
    elsif e.action = 'DELETE' then
      select string_agg(format('%I', c.column_name), ',' order by c.ordinal_position),
             string_agg(format('%I = excluded.%I', c.column_name, c.column_name), ',' order by c.ordinal_position)
        into cols, vals
        from information_schema.columns c
       where c.table_schema = 'public' and c.table_name = e.table_name and e.old_row ? c.column_name;
      execute format('insert into public.%I (%s) select %s from jsonb_populate_record(null::public.%I, $1) on conflict (%I) do update set %s',
        e.table_name, cols, cols, e.table_name, pk, vals) using e.old_row;
    else
      execute format('select to_jsonb(t) from public.%I t where %I::text = $1', e.table_name, pk) into cur using e.row_id;
      if cur is null then raise exception '항목이 이미 삭제되어 수정 내용을 되돌릴 수 없습니다. 삭제 기록을 먼저 되돌려 주세요.' using errcode = '40001'; end if;
      foreach k in array e.changed_keys loop
        if (cur->k) is distinct from (e.new_row->k) then
          raise exception '이후에 같은 항목(%)이 다시 바뀌었습니다. 더 최근 기록부터 되돌려 주세요.', k using errcode = '40001';
        end if;
      end loop;
      select string_agg(format('%I', x), ','), string_agg(format('r.%I', x), ',') into cols, vals from unnest(e.changed_keys) x;
      execute format('update public.%I t set (%s) = (select %s from jsonb_populate_record(null::public.%I, $1) r) where t.%I::text = $2',
        e.table_name, cols, vals, e.table_name, pk) using e.old_row, e.row_id;
    end if;
    update public.activity_log set reverted_at = now(), reverted_by = (select auth.uid()) where id = e.id;
    total := total + 1;
  end loop;
  perform set_config('app.revert_of', '', true);
  return total;
end $$;
revoke all on function public.revert_activity(bigint) from public, anon;
grant execute on function public.revert_activity(bigint) to authenticated;

-- 사람(구성원) 프로필 · 사진 · 개인정보 공개 범위 · 의견 보내기.
-- 모든 문장은 여러 번 실행해도 안전하게 썼다. 기존 update_own_profile(text)는 그대로 둔다.

-- 1) 프로필 칸
alter table public.profiles
  add column if not exists title text,
  add column if not exists department text,
  add column if not exists phone text,
  add column if not exists bio text,
  add column if not exists expertise text[] not null default '{}',
  add column if not exists region text,
  add column if not exists avatar_path text,
  add column if not exists can_manage_people boolean not null default false;

do $$ begin
  alter table public.profiles add constraint profiles_title_len check (title is null or char_length(title) <= 60);
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.profiles add constraint profiles_department_len check (department is null or char_length(department) <= 60);
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.profiles add constraint profiles_phone_len check (phone is null or char_length(phone) <= 40);
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.profiles add constraint profiles_bio_len check (bio is null or char_length(bio) <= 600);
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.profiles add constraint profiles_region_len check (region is null or char_length(region) <= 40);
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.profiles add constraint profiles_expertise_len check (cardinality(expertise) <= 8);
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.profiles add constraint profiles_avatar_path_shape check (avatar_path is null or avatar_path ~ '^[0-9a-f-]{36}/[A-Za-z0-9._-]+$');
exception when duplicate_object then null; end $$;

-- 1-1) 열 단위 권한: 이 표는 열마다 읽기·쓰기 권한을 준다. 일반 정보 열만 API가 읽게 하고,
--      연락처·소개·지역·전문분야는 공개 범위를 적용하는 list_people()로만 읽는다(직접 조회 불가).
grant select (title, department, avatar_path, can_manage_people) on public.profiles to authenticated;
-- 구성원 정보 관리 권한은 host 화면에서 /profiles/:id 로 바꾼다. 아래 트리거가 host 외에는 막는다.
grant update (can_manage_people) on public.profiles to authenticated;

-- 2) 권한 도우미
create or replace function private.can_manage_people() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select (p.role in ('host','admin') or p.can_manage_people)
                     from public.profiles p
                    where p.id = (select auth.uid()) and p.approved and p.active), false)
$$;
revoke all on function private.can_manage_people() from public, anon;
grant execute on function private.can_manage_people() to authenticated;

-- 3) 역할·승인·소속 보호: 관리자(host/admin)만 바꿀 수 있고, 구성원 관리 권한은 host만 부여한다.
--    로그인 정보 없는 내부 작업(auth.uid() is null)은 통과시킨다.
create or replace function private.guard_profile_columns() returns trigger
language plpgsql security definer set search_path = '' as $$
declare r text := (select private.current_app_role())::text;
begin
  if (select auth.uid()) is null then return new; end if;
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
drop trigger if exists guard_profile_columns_trg on public.profiles;
create trigger guard_profile_columns_trg before update on public.profiles
  for each row execute function private.guard_profile_columns();

-- 3-1) 기존 프로필 보호 트리거(private.guard_profile_change)가 있으면, 위의 프로필 저장 함수가 거는 표시가 있을 때
--      '이름·직함 같은 일반 칸'만 통과시키도록 맞춘다. 역할·유형·승인·활성·소속·id는 그 경우에도 그대로 막는다.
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

-- 기존 update_own_profile(text)는 같은 모양 그대로 두고 위 표시만 추가한다.
create or replace function public.update_own_profile(p_display_name text)
returns void language plpgsql security definer set search_path = '' as $$
declare v text := btrim(coalesce(p_display_name, ''));
begin
  if auth.uid() is null then raise exception 'login required' using errcode = '42501'; end if;
  if length(v) < 1 or length(v) > 100 then raise exception 'invalid display name' using errcode = '23514'; end if;
  perform set_config('app.profile_details_edit', 'on', true);
  update public.profiles set display_name = v where id = auth.uid();
  if not found then raise exception 'profile not found' using errcode = '42501'; end if;
  perform set_config('app.profile_details_edit', 'off', true);
end $$;
revoke all on function public.update_own_profile(text) from public, anon;
grant execute on function public.update_own_profile(text) to authenticated;

-- 4) 공개 범위 설정
create table if not exists public.privacy_settings (
  id text primary key check (id in ('phone','email','region','bio','expertise')),
  level text not null default 'managers' check (level in ('members','managers','admins')),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null
);
alter table public.privacy_settings enable row level security;
insert into public.privacy_settings (id, level) values
  ('phone','managers'), ('email','managers'), ('region','members'), ('bio','members'), ('expertise','members')
on conflict (id) do nothing;
drop policy if exists privacy_settings_read on public.privacy_settings;
create policy privacy_settings_read on public.privacy_settings for select to authenticated
  using ((select private.current_app_role()) is not null);
drop policy if exists privacy_settings_admin_write on public.privacy_settings;
create policy privacy_settings_admin_write on public.privacy_settings for update to authenticated
  using ((select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role))
  with check ((select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role));
revoke all on public.privacy_settings from anon;
grant select, update on public.privacy_settings to authenticated;

create or replace function private.can_see_person_field(p_owner uuid, p_field text) returns boolean
language sql stable security definer set search_path = '' as $$
  select case
    when (select auth.uid()) = p_owner then true
    when (select private.current_app_role()) is null then false
    when (select private.current_app_role())::text in ('host','admin') then true
    else case coalesce((select s.level from public.privacy_settings s where s.id = p_field), 'admins')
      when 'members' then true
      when 'managers' then (select private.can_manage_people())
      else false end
  end
$$;
revoke all on function private.can_see_person_field(uuid, text) from public, anon;
grant execute on function private.can_see_person_field(uuid, text) to authenticated;

-- 5) 사람 목록: 승인된 활성 구성원만, 공개 범위 밖의 칸은 비워서 돌려준다.
create or replace function public.list_people() returns table (
  id uuid, display_name text, role text, user_kind text, title text, department text, avatar_path text,
  can_manage_people boolean, phone text, email text, region text, bio text, expertise text[], masked text[]
) language plpgsql stable security definer set search_path = '' as $$
begin
  if (select private.current_app_role()) is null then raise exception '로그인과 승인이 필요합니다.' using errcode = '42501'; end if;
  return query
  select p.id, p.display_name, p.role::text, p.user_kind::text, p.title, p.department, p.avatar_path, p.can_manage_people,
    case when private.can_see_person_field(p.id, 'phone') then p.phone end,
    case when private.can_see_person_field(p.id, 'email') then p.email end,
    case when private.can_see_person_field(p.id, 'region') then p.region end,
    case when private.can_see_person_field(p.id, 'bio') then p.bio end,
    case when private.can_see_person_field(p.id, 'expertise') then p.expertise else '{}'::text[] end,
    array_remove(array[
      case when not private.can_see_person_field(p.id, 'phone') then 'phone' end,
      case when not private.can_see_person_field(p.id, 'email') then 'email' end,
      case when not private.can_see_person_field(p.id, 'region') then 'region' end,
      case when not private.can_see_person_field(p.id, 'bio') then 'bio' end,
      case when not private.can_see_person_field(p.id, 'expertise') then 'expertise' end], null)
  from public.profiles p
  where p.approved and p.active
  order by p.display_name;
end $$;
revoke all on function public.list_people() from public, anon;
grant execute on function public.list_people() to authenticated;

-- 6) 내 프로필 / 구성원 프로필 저장 (역할·승인·소속은 건드리지 않는다)
create or replace function private.apply_profile_fields(p_id uuid, p_fields jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare k text; v text; tags text[];
begin
  if p_fields is null or jsonb_typeof(p_fields) <> 'object' then raise exception 'invalid fields' using errcode = '22023'; end if;
  perform set_config('app.profile_details_edit', 'on', true);
  for k in select jsonb_object_keys(p_fields) loop
    if k not in ('display_name','title','department','phone','bio','expertise','region','avatar_path') then
      raise exception 'field not allowed: %', k using errcode = '22023';
    end if;
  end loop;
  if p_fields ? 'display_name' then
    v := btrim(coalesce(p_fields->>'display_name', ''));
    if char_length(v) < 1 or char_length(v) > 100 then raise exception 'invalid display name' using errcode = '23514'; end if;
    update public.profiles set display_name = v where id = p_id;
  end if;
  if p_fields ? 'title' then update public.profiles set title = nullif(btrim(p_fields->>'title'), '') where id = p_id; end if;
  if p_fields ? 'department' then update public.profiles set department = nullif(btrim(p_fields->>'department'), '') where id = p_id; end if;
  if p_fields ? 'phone' then update public.profiles set phone = nullif(btrim(p_fields->>'phone'), '') where id = p_id; end if;
  if p_fields ? 'bio' then update public.profiles set bio = nullif(btrim(p_fields->>'bio'), '') where id = p_id; end if;
  if p_fields ? 'region' then update public.profiles set region = nullif(btrim(p_fields->>'region'), '') where id = p_id; end if;
  if p_fields ? 'avatar_path' then update public.profiles set avatar_path = nullif(p_fields->>'avatar_path', '') where id = p_id; end if;
  if p_fields ? 'expertise' then
    select coalesce(array_agg(x), '{}') into tags from jsonb_array_elements_text(p_fields->'expertise') x;
    update public.profiles set expertise = tags where id = p_id;
  end if;
  perform set_config('app.profile_details_edit', 'off', true);
end $$;
revoke all on function private.apply_profile_fields(uuid, jsonb) from public, anon, authenticated;

create or replace function public.update_own_profile_details(p_fields jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if (select private.current_app_role()) is null then raise exception 'login required' using errcode = '42501'; end if;
  perform private.apply_profile_fields((select auth.uid()), p_fields);
end $$;
revoke all on function public.update_own_profile_details(jsonb) from public, anon;
grant execute on function public.update_own_profile_details(jsonb) to authenticated;

create or replace function public.manage_person_profile(p_id uuid, p_fields jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare target text;
begin
  if not private.can_manage_people() then raise exception '구성원 정보를 관리할 권한이 없습니다.' using errcode = '42501'; end if;
  select role::text into target from public.profiles where id = p_id;
  if target is null then raise exception 'profile not found' using errcode = 'P0002'; end if;
  if target = 'host' and (select private.current_app_role())::text <> 'host' and p_id <> (select auth.uid()) then
    raise exception '소유자 정보는 소유자만 고칠 수 있습니다.' using errcode = '42501';
  end if;
  perform private.apply_profile_fields(p_id, p_fields);
end $$;
revoke all on function public.manage_person_profile(uuid, jsonb) from public, anon;
grant execute on function public.manage_person_profile(uuid, jsonb) to authenticated;

-- 7) 프로필 사진 저장소 (비공개, 1MB, 이미지 3종). 경로: {프로필 id}/avatar-{시각}.{확장자}
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', false, 1048576, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public = false, file_size_limit = 1048576,
  allowed_mime_types = array['image/jpeg','image/png','image/webp'];

drop policy if exists avatars_read on storage.objects;
create policy avatars_read on storage.objects for select to authenticated
  using (bucket_id = 'avatars' and (select private.current_app_role()) is not null);
drop policy if exists avatars_insert on storage.objects;
create policy avatars_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and (select private.current_app_role()) is not null
    and ((storage.foldername(name))[1] = (select auth.uid())::text or (select private.can_manage_people())));
drop policy if exists avatars_update on storage.objects;
create policy avatars_update on storage.objects for update to authenticated
  using (bucket_id = 'avatars' and (select private.current_app_role()) is not null and ((storage.foldername(name))[1] = (select auth.uid())::text or (select private.can_manage_people())))
  with check (bucket_id = 'avatars' and (select private.current_app_role()) is not null and ((storage.foldername(name))[1] = (select auth.uid())::text or (select private.can_manage_people())));
drop policy if exists avatars_delete on storage.objects;
create policy avatars_delete on storage.objects for delete to authenticated
  using (bucket_id = 'avatars' and (select private.current_app_role()) is not null and ((storage.foldername(name))[1] = (select auth.uid())::text or (select private.can_manage_people())));

-- 8) 의견 보내기
create table if not exists public.feedback (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  kind text not null default 'idea' check (kind in ('bug','idea','question','praise')),
  message text not null check (char_length(btrim(message)) between 1 and 2000),
  page text check (page is null or char_length(page) <= 200),
  status text not null default 'new' check (status in ('new','read','done'))
);
create index if not exists feedback_created_idx on public.feedback (created_at desc);
alter table public.feedback enable row level security;
drop policy if exists feedback_insert_own on public.feedback;
create policy feedback_insert_own on public.feedback for insert to authenticated
  with check (user_id = (select auth.uid()) and (select private.current_app_role()) is not null);
drop policy if exists feedback_read on public.feedback;
create policy feedback_read on public.feedback for select to authenticated
  using (user_id = (select auth.uid()) or (select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role));
drop policy if exists feedback_admin_update on public.feedback;
create policy feedback_admin_update on public.feedback for update to authenticated
  using ((select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role))
  with check ((select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role));
revoke all on public.feedback from anon;
grant select, insert, update on public.feedback to authenticated;

-- 9) 활동 기록에 공개 범위 설정 변경을 포함한다 (profiles는 이미 포함).
drop trigger if exists activity_log_trg on public.privacy_settings;
create trigger activity_log_trg after insert or update or delete on public.privacy_settings
  for each row execute function private.log_activity();

-- 10) 되돌리기 함수가 privacy_settings 변경도 되돌리게 한다. 공개 범위 변경은 소유자(host)만 되돌린다.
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
            order by id desc for update loop
    if e.table_name not in ('companies','company_admin_private','consultation_sessions','company_document_links','ir_events','profiles','privacy_settings') then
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

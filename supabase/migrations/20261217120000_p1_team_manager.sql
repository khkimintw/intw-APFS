-- 팀 경계(팀끼리 서로 모르게) + 팀장용 '컨설턴트 관리' 화면 지원. 추가·강화만 한다(열·행은 바꾸지 않음).
-- 원칙: 관리자(host·admin)만 모든 팀을 본다. 팀장은 자기 팀만, 일반 컨설턴트는 본인만.
--
-- 1) company_assignments 읽기: 예전에는 '볼 수 있는 경영체의 모든 배정 줄'이라 다른 팀 컨설턴트 id가 섞여 보였다.
--    이제 관리자 또는 내 범위(private.my_consultant_scope: 본인 + 팀장이면 팀원) 컨설턴트의 줄만 보인다.
--    경영체 접근(private.can_see_company)은 security definer라 영향 없다.
alter policy company_assignments_read on public.company_assignments using (
  (select private.current_app_role()) in ('host','admin')
  or consultant_id in (select private.my_consultant_scope())
  -- 컨설턴트가 아닌 계정(내부 운영·경영체 계정)은 예전처럼 볼 수 있는 경영체의 배정 줄을 본다.
  or (not exists (select 1 from public.consultants c where c.profile_id = (select auth.uid()))
      and not exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.user_kind::text = 'consultant')
      and private.can_see_company(company_id))
);

-- 2) 사람 목록(list_people)에서 다른 팀 사람을 뺀다.
--    볼 수 있는 사람: 본인, 관리자, 내부 운영 계정(경영체·컨설턴트가 아닌 계정),
--    컨설턴트 계정은 같은 범위(팀장 = 팀 전체, 컨설턴트 = 본인)만, 경영체 계정은 볼 수 있는 경영체 것만.
--    관리자·구성원 정보 관리 권한자·내부 운영 계정은 지금처럼 모두 본다.
create or replace function private.can_see_person(p_target uuid) returns boolean
language sql stable security definer set search_path = '' as $fn$
  with viewer as (
    select p.id, p.role::text as role, p.user_kind::text as kind, p.company_id, p.can_manage_people
      from public.profiles p where p.id = (select auth.uid()) and p.approved and p.active
  ), target as (
    select p.id, p.role::text as role, p.user_kind::text as kind, p.company_id from public.profiles p where p.id = p_target
  )
  select coalesce((
    select case
      when v.id = t.id then true
      when v.role in ('host','admin') or v.can_manage_people then true
      when not (v.kind = 'consultant' or v.company_id is not null) then true   -- 내부 운영 계정
      when t.role in ('host','admin') then true
      when t.kind = 'consultant' or exists (select 1 from public.consultants c where c.profile_id = t.id) then
        case when v.kind = 'consultant'
          then exists (select 1 from public.consultants c where c.profile_id = t.id and c.id in (select private.my_consultant_scope()))
          else exists (select 1 from public.consultants c join public.company_assignments a on a.consultant_id = c.id
                        where c.profile_id = t.id and a.company_id = v.company_id)
        end
      when t.company_id is not null then
        (v.kind = 'consultant' and private.can_see_company(t.company_id)) or v.company_id = t.company_id
      else true
    end
    from viewer v, target t), false)
$fn$;
revoke all on function private.can_see_person(uuid) from public, anon;
grant execute on function private.can_see_person(uuid) to authenticated;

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
  where p.approved and p.active and private.can_see_person(p.id)
  order by p.display_name;
end $$;
revoke all on function public.list_people() from public, anon;
grant execute on function public.list_people() to authenticated;

-- 3) 팀장이 한 구성원 추가·계정 발급·배정 변경은 consultants / company_assignments / profiles 의 기존 활동 기록 트리거
--    (private.log_activity, actor_id = auth.uid())로 이미 남는다. 관리자 화면은 /activity?heads=1 로 팀장 계정 기록만 골라 본다.
--    활동 기록은 지금처럼 관리자만 읽는다(팀장·컨설턴트는 다른 팀 기록을 볼 수 없다).

-- 4) 자동 배정용 지역·전문분야·정원: 관리자는 누구나, 팀장은 자기 팀(본인 포함)만 고친다.
--    다른 칸(이름·연락처·팀·팀장 지정 등)은 이 함수로 바꿀 수 없다. 변경은 consultants 활동 기록 트리거로 남는다(actor = 팀장).
create or replace function public.update_team_consultant_fit(p_id uuid, p_region text[], p_expertise text[], p_capacity integer)
returns public.consultants language plpgsql security definer set search_path = ''
as $fn$
declare row public.consultants; head uuid := private.my_head_id(); admin boolean := (select private.current_app_role()) in ('host','admin');
begin
  select * into row from public.consultants where id = p_id;
  if not found then raise exception '명단에 없는 컨설턴트입니다.' using errcode = 'P0002'; end if;
  if not (admin or (head is not null and (row.id = head or row.head_id = head))) then
    raise exception '이 컨설턴트의 지역·전문분야를 바꿀 권한이 없습니다.' using errcode = '42501';
  end if;
  if p_capacity is not null and (p_capacity < 1 or p_capacity > 200) then
    raise exception '정원은 1~200 사이의 숫자로 넣어 주세요.' using errcode = '22023';
  end if;
  if cardinality(coalesce(p_region, '{}')) > 20 or cardinality(coalesce(p_expertise, '{}')) > 20 then
    raise exception '지역·전문분야는 20개까지 넣을 수 있어요.' using errcode = '22023';
  end if;
  update public.consultants
     set region = coalesce(p_region, region), expertise = coalesce(p_expertise, expertise), capacity = coalesce(p_capacity, capacity)
   where id = p_id
  returning * into row;
  return row;
end $fn$;
revoke all on function public.update_team_consultant_fit(uuid, text[], text[], integer) from public, anon;
grant execute on function public.update_team_consultant_fit(uuid, text[], text[], integer) to authenticated;

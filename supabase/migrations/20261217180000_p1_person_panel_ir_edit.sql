-- 1) 사람 상세 사이드바(PersonPanel)에서 고치기: 팀장은 자기 팀 컨설턴트 명단 행·구성원 프로필 일부를 고친다.
-- 2) 사람 상세의 '마지막 수정: 누가·언제' (활동 기록은 관리자만 읽으므로, 볼 수 있는 사람 한 줄만 돌려주는 함수).
-- 3) IR 회차 고치기: 번호를 바꾸면 연결된 경영체(companies.ir_round)도 같은 트랜잭션에서 옮기고, 같은 유형·같은 번호는 거절.
--    삭제는 안내 메일을 보낸 회차면 막고, 연결된 경영체가 있으면 옮기기·연결 풀기·그대로 두기 중 하나를 골라야 한다.
-- 4) '미배정에서 빼기'(관리자): companies.assign_excluded_* 열과 관리자 전용 함수.
-- 5) AC/VC 심사역(investor_contacts) 수정도 활동 기록에 남긴다.
-- 추가·강화만 한다. 여러 번 실행해도 안전하다. 적용 순서: 20261217120000_p1_team_manager.sql, 20261214100000_p1_outreach_mail.sql 뒤.

-- 1-a) 팀장(또는 관리자)이 명단 행을 고친다. 팀장은 자기 팀(본인 + 소속)만, 이 함수로는 팀·사용·헤드·계정 연결을 바꿀 수 없다.
create or replace function public.update_team_consultant(p_id uuid, p_fields jsonb)
returns public.consultants language plpgsql security definer set search_path = ''
as $fn$
declare
  r public.consultants; head uuid := private.my_head_id();
  admin boolean := coalesce((select private.current_app_role())::text, '') in ('host','admin');
  k text; v_name text; v_email text; v_phone text; v_memo text; v_cap integer; v_region text[]; v_exp text[];
begin
  select * into r from public.consultants where id = p_id for update;
  if not found then raise exception '명단에 없는 컨설턴트입니다.' using errcode = 'P0002'; end if;
  -- coalesce: 소속 없는 행(head_id null)에서 비교가 null이 되어 검사를 건너뛰지 않게 한다.
  if not coalesce(admin or (head is not null and (r.id = head or r.head_id = head)), false) then
    raise exception '이 컨설턴트 정보를 고칠 권한이 없습니다. 팀장은 자기 팀 구성원만 고칠 수 있어요.' using errcode = '42501';
  end if;
  if p_fields is null or jsonb_typeof(p_fields) <> 'object' or p_fields = '{}'::jsonb then
    raise exception '바꿀 내용이 없어요.' using errcode = '22023';
  end if;
  for k in select jsonb_object_keys(p_fields) loop
    if k not in ('name','phone','email','region','expertise','capacity','memo') then
      raise exception '이 화면에서 바꿀 수 없는 항목이에요: %', k using errcode = '22023';
    end if;
  end loop;
  if p_fields ? 'name' then
    v_name := btrim(coalesce(p_fields->>'name', ''));
    if char_length(v_name) < 1 or char_length(v_name) > 60 then raise exception '이름은 1~60자로 넣어 주세요.' using errcode = '22023'; end if;
  end if;
  if p_fields ? 'phone' then
    v_phone := nullif(btrim(coalesce(p_fields->>'phone', '')), '');
    if char_length(v_phone) > 40 then raise exception '연락처는 40자까지 넣을 수 있어요.' using errcode = '22023'; end if;
  end if;
  if p_fields ? 'email' then
    v_email := nullif(lower(btrim(coalesce(p_fields->>'email', ''))), '');
    if v_email is not null and (char_length(v_email) > 240 or v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$') then
      raise exception '이메일 형식이 맞지 않아요.' using errcode = '22023';
    end if;
    if v_email is not null and exists (select 1 from public.consultants c where c.id <> r.id and lower(c.email) = v_email) then
      raise exception '같은 이메일의 컨설턴트가 이미 명단에 있어요.' using errcode = '22023';
    end if;
  end if;
  if p_fields ? 'memo' then
    v_memo := nullif(btrim(coalesce(p_fields->>'memo', '')), '');
    if char_length(v_memo) > 500 then raise exception '메모는 500자까지 넣을 수 있어요.' using errcode = '22023'; end if;
  end if;
  if p_fields ? 'capacity' then
    begin v_cap := (p_fields->>'capacity')::integer; exception when others then v_cap := null; end;
    if v_cap is null or v_cap < 1 or v_cap > 200 then raise exception '정원은 1~200 사이의 숫자로 넣어 주세요.' using errcode = '22023'; end if;
  end if;
  if p_fields ? 'region' then
    if jsonb_typeof(p_fields->'region') <> 'array' then raise exception '지역 형식을 확인해 주세요.' using errcode = '22023'; end if;
    select coalesce(array_agg(distinct btrim(x)), '{}') into v_region from jsonb_array_elements_text(p_fields->'region') x where btrim(x) <> '';
  end if;
  if p_fields ? 'expertise' then
    if jsonb_typeof(p_fields->'expertise') <> 'array' then raise exception '전문분야 형식을 확인해 주세요.' using errcode = '22023'; end if;
    select coalesce(array_agg(distinct btrim(x)), '{}') into v_exp from jsonb_array_elements_text(p_fields->'expertise') x where btrim(x) <> '';
  end if;
  if cardinality(coalesce(v_region, '{}')) > 20 or cardinality(coalesce(v_exp, '{}')) > 20
     or exists (select 1 from unnest(coalesce(v_region, '{}') || coalesce(v_exp, '{}')) t where char_length(t) > 30) then
    raise exception '지역·전문분야는 20개까지, 한 칸은 30자까지 넣을 수 있어요.' using errcode = '22023';
  end if;
  update public.consultants set
    name = case when p_fields ? 'name' then v_name else name end,
    phone = case when p_fields ? 'phone' then v_phone else phone end,
    email = case when p_fields ? 'email' then v_email else email end,
    memo = case when p_fields ? 'memo' then v_memo else memo end,
    capacity = case when p_fields ? 'capacity' then v_cap else capacity end,
    region = case when p_fields ? 'region' then v_region else region end,
    expertise = case when p_fields ? 'expertise' then v_exp else expertise end
  where id = r.id
  returning * into r;
  return r;
end $fn$;
revoke all on function public.update_team_consultant(uuid, jsonb) from public, anon;
grant execute on function public.update_team_consultant(uuid, jsonb) to authenticated;

-- 1-a') 보안 고침: 20261217120000의 update_team_consultant_fit은 소속 없는 명단 행(head_id null)에서
--        비교가 null이 되어 팀장이 남의 행(팀 없는 컨설턴트)의 지역·전문분야·정원을 바꿀 수 있었다. coalesce로 막는다.
create or replace function public.update_team_consultant_fit(p_id uuid, p_region text[], p_expertise text[], p_capacity integer)
returns public.consultants language plpgsql security definer set search_path = ''
as $fn$
declare row public.consultants; head uuid := private.my_head_id(); admin boolean := (select private.current_app_role()) in ('host','admin');
begin
  select * into row from public.consultants where id = p_id;
  if not found then raise exception '명단에 없는 컨설턴트입니다.' using errcode = 'P0002'; end if;
  if not coalesce(admin or (head is not null and (row.id = head or row.head_id = head)), false) then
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

-- 1-b) 팀장이 자기 팀 구성원(로그인 계정)의 프로필 일부를 고친다: 이름·직함·연락처·지역·전문분야.
--      관리자·소유자 계정, 다른 팀 구성원은 고칠 수 없다. 본인 것은 내 프로필과 같은 칸을 고친다.
create or replace function public.update_team_member_profile(p_id uuid, p_fields jsonb)
returns void language plpgsql security definer set search_path = ''
as $fn$
declare head uuid := private.my_head_id(); target public.profiles; k text;
begin
  if (select private.current_app_role()) is null then raise exception '로그인과 승인이 필요합니다.' using errcode = '42501'; end if;
  if p_fields is null or jsonb_typeof(p_fields) <> 'object' then raise exception '바꿀 내용이 없어요.' using errcode = '22023'; end if;
  if p_id = (select auth.uid()) then perform private.apply_profile_fields(p_id, p_fields); return; end if;
  if head is null then raise exception '팀장만 팀 구성원 정보를 고칠 수 있어요.' using errcode = '42501'; end if;
  select * into target from public.profiles where id = p_id;
  if not found then raise exception '구성원을 찾을 수 없습니다.' using errcode = 'P0002'; end if;
  if target.role::text <> 'user' or not exists (select 1 from public.consultants c where c.profile_id = p_id and c.head_id = head) then
    raise exception '팀장은 자기 팀 구성원 정보만 고칠 수 있어요.' using errcode = '42501';
  end if;
  for k in select jsonb_object_keys(p_fields) loop
    if k not in ('display_name','title','phone','region','expertise') then
      raise exception '팀장이 바꿀 수 없는 항목이에요: %', k using errcode = '22023';
    end if;
  end loop;
  perform private.apply_profile_fields(p_id, p_fields);
end $fn$;
revoke all on function public.update_team_member_profile(uuid, jsonb) from public, anon;
grant execute on function public.update_team_member_profile(uuid, jsonb) to authenticated;

-- 2) 마지막 수정 한 줄(누가·언제·무엇). 관리자는 누구나, 그 밖에는 볼 수 있는 사람만(프로필: can_see_person, 명단: 내 범위).
create or replace function public.person_last_edit(p_table text, p_row text)
returns table (actor_id uuid, actor_name text, created_at timestamptz, changed_keys text[], action text)
language plpgsql stable security definer set search_path = ''
as $fn$
declare role_name text := (select private.current_app_role())::text; allowed boolean := false;
begin
  if role_name is null then raise exception '로그인과 승인이 필요합니다.' using errcode = '42501'; end if;
  if p_table not in ('profiles','consultants','investor_contacts') then raise exception '지원하지 않는 항목입니다.' using errcode = '22023'; end if;
  if p_row is null or p_row !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then raise exception '항목 id를 확인해 주세요.' using errcode = '22023'; end if;
  if role_name in ('host','admin') then allowed := true;
  elsif p_table = 'profiles' then allowed := private.can_see_person(p_row::uuid);
  elsif p_table = 'consultants' then allowed := p_row::uuid in (select private.my_consultant_scope());
  end if;
  if not allowed then raise exception '볼 수 없는 사람입니다.' using errcode = '42501'; end if;
  return query
    select l.actor_id, coalesce(nullif(btrim(p.display_name), ''), case when l.actor_id is null then '자동 처리' else '알 수 없음' end), l.created_at, l.changed_keys, l.action
      from public.activity_log l left join public.profiles p on p.id = l.actor_id
     where l.table_name = p_table and l.row_id = p_row and l.action in ('INSERT','UPDATE')
     order by l.id desc limit 1;
end $fn$;
revoke all on function public.person_last_edit(text, text) from public, anon;
grant execute on function public.person_last_edit(text, text) to authenticated;

-- 3-a) IR 일정 고치기(관리자). p_fields: round_number·kind·title·starts_at·note 중 일부.
--      발표 일정의 번호가 바뀌면 그 번호의 경영체를 새 번호로 옮기고, p_related면 같은 번호의 마감·리허설도 바꾼다.
create or replace function public.save_ir_round(p_id uuid, p_fields jsonb, p_related boolean default true)
returns jsonb language plpgsql security definer set search_path = ''
as $fn$
declare
  ev public.ir_events; k text; new_kind text; new_round integer; owner boolean; linked integer := 0;
  moved integer := 0; moved_events integer := 0; label text;
begin
  if coalesce((select private.current_app_role())::text, '') not in ('host','admin') then
    raise exception '관리자만 IR 회차를 고칠 수 있습니다.' using errcode = '42501';
  end if;
  select * into ev from public.ir_events where id = p_id for update;
  if not found then raise exception 'IR 일정을 찾을 수 없습니다.' using errcode = 'P0002'; end if;
  if p_fields is null or jsonb_typeof(p_fields) <> 'object' then raise exception '바꿀 내용이 없어요.' using errcode = '22023'; end if;
  for k in select jsonb_object_keys(p_fields) loop
    if k not in ('round_number','kind','title','starts_at','note') then raise exception '바꿀 수 없는 항목이에요: %', k using errcode = '22023'; end if;
  end loop;
  new_kind := case when p_fields ? 'kind' then p_fields->>'kind' else ev.kind end;
  if new_kind not in ('presentation','deadline','rehearsal','meeting') then raise exception '일정 유형을 확인해 주세요.' using errcode = '22023'; end if;
  new_round := case when p_fields ? 'round_number' then nullif(p_fields->>'round_number', '')::integer else ev.round_number end;
  if new_round is not null and (new_round < 1 or new_round > 999) then raise exception 'IR 회차는 1~999 사이여야 해요.' using errcode = '22023'; end if;
  -- 기존 일정은 번호 없이 둘 수 있다(번호 없는 IR은 KPI 설정에서 셀지 정한다). 새 일정의 번호 필수는 서버 입력 검사가 맡는다.
  label := case new_kind when 'presentation' then 'IR 발표' when 'deadline' then 'IR 자료 마감' when 'rehearsal' then 'IR 리허설' else '미팅' end;
  if new_kind <> 'meeting' and new_round is not null and exists (
    select 1 from public.ir_events o where o.id <> ev.id and o.kind = new_kind and o.round_number = new_round) then
    raise exception '%회차 % 일정이 이미 있어요. 그 일정을 고치거나 다른 번호를 써 주세요.', new_round, label using errcode = '22023';
  end if;
  owner := ev.kind = 'presentation' and ev.round_number is not null and not exists (
    select 1 from public.ir_events o where o.id <> ev.id and o.kind = 'presentation' and o.round_number = ev.round_number);
  if owner and new_round is distinct from ev.round_number then
    select count(*) into linked from public.companies where ir_round = ev.round_number;
    if new_round is null and linked > 0 then
      raise exception '연결된 경영체가 %곳 있어 회차 번호를 비울 수 없어요.', linked using errcode = '22023';
    end if;
    if p_related then
      if exists (select 1 from public.ir_events r where r.id <> ev.id and r.kind in ('deadline','rehearsal') and r.round_number = ev.round_number
                   and exists (select 1 from public.ir_events x where x.id <> r.id and x.kind = r.kind and x.round_number = new_round)) then
        raise exception '%회차 마감·리허설 일정이 이미 있어 함께 옮길 수 없어요. 함께 바꾸기를 끄거나 그 일정을 먼저 정리해 주세요.', new_round using errcode = '22023';
      end if;
      update public.ir_events set round_number = new_round, updated_at = now()
       where id <> ev.id and kind in ('deadline','rehearsal') and round_number = ev.round_number;
      get diagnostics moved_events = row_count;
    end if;
    update public.companies set ir_round = new_round where ir_round = ev.round_number;
    get diagnostics moved = row_count;
  end if;
  update public.ir_events set
    round_number = new_round,
    kind = new_kind,
    title = case when p_fields ? 'title' then nullif(btrim(coalesce(p_fields->>'title', '')), '') else title end,
    starts_at = case when p_fields ? 'starts_at' then (p_fields->>'starts_at')::timestamptz else starts_at end,
    note = case when p_fields ? 'note' then nullif(p_fields->>'note', '') else note end,
    updated_at = now()
  where id = ev.id
  returning * into ev;
  return jsonb_build_object('event', to_jsonb(ev), 'moved_companies', moved, 'moved_events', moved_events);
end $fn$;
revoke all on function public.save_ir_round(uuid, jsonb, boolean) from public, anon;
grant execute on function public.save_ir_round(uuid, jsonb, boolean) to authenticated;

-- 3-b) IR 일정 삭제(관리자). p_mode: move(경영체를 p_move_to 회차로) | unlink(연결 풀기) | keep(번호만 남겨 두기)
create or replace function public.delete_ir_round(p_id uuid, p_mode text default null, p_move_to integer default null)
returns jsonb language plpgsql security definer set search_path = ''
as $fn$
declare ev public.ir_events; sent integer := 0; linked integer := 0; owner boolean;
begin
  if coalesce((select private.current_app_role())::text, '') not in ('host','admin') then
    raise exception '관리자만 IR 회차를 지울 수 있습니다.' using errcode = '42501';
  end if;
  select * into ev from public.ir_events where id = p_id for update;
  if not found then raise exception 'IR 일정을 찾을 수 없습니다.' using errcode = 'P0002'; end if;
  select count(*) into sent from public.outreach_messages m join public.outreach_campaigns c on c.id = m.campaign_id
   where c.ir_event_id = ev.id and m.status = 'sent';
  if sent > 0 then
    raise exception '이 회차로 안내 메일을 %통 보냈어요. 보낸 기록을 지키려고 삭제를 막았어요. 번호·날짜가 틀렸다면 회차 고치기로 고쳐 주세요.', sent using errcode = '22023';
  end if;
  owner := ev.kind = 'presentation' and ev.round_number is not null and not exists (
    select 1 from public.ir_events o where o.id <> ev.id and o.kind = 'presentation' and o.round_number = ev.round_number);
  if owner then select count(*) into linked from public.companies where ir_round = ev.round_number; end if;
  if linked > 0 then
    if p_mode = 'move' then
      if p_move_to is null or p_move_to = ev.round_number or not exists (
        select 1 from public.ir_events o where o.id <> ev.id and o.kind = 'presentation' and o.round_number = p_move_to) then
        raise exception '경영체를 옮길 회차(발표 일정이 있는 회차)를 골라 주세요.' using errcode = '22023';
      end if;
      update public.companies set ir_round = p_move_to where ir_round = ev.round_number;
    elsif p_mode = 'unlink' then
      update public.companies set ir_round = null where ir_round = ev.round_number;
    elsif coalesce(p_mode, '') <> 'keep' then
      raise exception '이 회차에 연결된 경영체가 %곳 있어요. 다른 회차로 옮길지, 연결을 풀지, 그대로 둘지 골라 주세요.', linked using errcode = '22023';
    end if;
  end if;
  delete from public.ir_events where id = ev.id;
  return jsonb_build_object('id', ev.id, 'companies', linked, 'mode', p_mode, 'move_to', p_move_to);
end $fn$;
revoke all on function public.delete_ir_round(uuid, text, integer) from public, anon;
grant execute on function public.delete_ir_round(uuid, text, integer) to authenticated;

-- 4) 미배정에서 빼기(관리자). 읽기는 열 단위로 열고, 쓰기는 아래 함수로만.
alter table public.companies add column if not exists assign_excluded_at timestamptz;
alter table public.companies add column if not exists assign_excluded_by uuid references public.profiles(id) on delete set null;
alter table public.companies add column if not exists assign_excluded_reason text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'companies_assign_excluded_reason_len') then
    alter table public.companies add constraint companies_assign_excluded_reason_len check (assign_excluded_reason is null or char_length(assign_excluded_reason) <= 200);
  end if;
end $$;
grant select (assign_excluded_at, assign_excluded_by, assign_excluded_reason) on public.companies to authenticated;

create or replace function public.set_company_assign_exclusion(p_company uuid, p_reason text, p_ir_direct boolean default false)
returns jsonb language plpgsql security definer set search_path = ''
as $fn$
declare c public.companies; reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if coalesce((select private.current_app_role())::text, '') not in ('host','admin') then
    raise exception '관리자만 미배정에서 뺄 수 있어요.' using errcode = '42501';
  end if;
  select * into c from public.companies where id = p_company for update;
  if not found then raise exception '경영체를 찾을 수 없습니다.' using errcode = 'P0002'; end if;
  if reason is not null and char_length(reason) > 200 then raise exception '이유는 200자까지 쓸 수 있어요.' using errcode = '22023'; end if;
  if reason is null then
    -- 다시 넣기: 뺀 표시만 지운다(IR 직행 표시는 기업 정보에서 따로 고친다).
    update public.companies set assign_excluded_at = null, assign_excluded_by = null, assign_excluded_reason = null where id = c.id returning * into c;
  else
    update public.companies set assign_excluded_at = now(), assign_excluded_by = (select auth.uid()), assign_excluded_reason = reason,
      ir_direct = case when p_ir_direct then true else ir_direct end
     where id = c.id returning * into c;
  end if;
  return jsonb_build_object('id', c.id, 'assign_excluded_at', c.assign_excluded_at, 'assign_excluded_by', c.assign_excluded_by,
    'assign_excluded_reason', c.assign_excluded_reason, 'ir_direct', c.ir_direct);
end $fn$;
revoke all on function public.set_company_assign_exclusion(uuid, text, boolean) from public, anon;
grant execute on function public.set_company_assign_exclusion(uuid, text, boolean) to authenticated;

-- 5) AC/VC 심사역 명단 변경도 활동 기록에 남긴다(누가·언제 고쳤는지 사람 상세에 보인다).
drop trigger if exists activity_log_trg on public.investor_contacts;
create trigger activity_log_trg after insert or update or delete on public.investor_contacts
  for each row execute function private.log_activity();

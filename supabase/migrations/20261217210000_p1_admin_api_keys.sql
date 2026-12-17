-- 관리자 > 연동 키(API Key): Anthropic·GitHub·OpenAI 키를 Vercel 환경변수 대신 관리자 화면에서 넣는다.
-- 값은 Supabase Vault(암호화)에만 저장한다. 관리자도 저장한 값을 다시 볼 수 없다(마지막 4자리·지문만 보임, 바꾸기만 가능).
-- 값을 꺼내는 함수는 사이트 서버만 쓴다: 서버 비밀값(private.app_secrets 'feedback_claude' = 서버 환경변수 FEEDBACK_JOB_SECRET)이 맞아야 한다.
-- 다시 실행해도 안전하다. 먼저 20261217130000_p1_feedback_urgent.sql(서버 비밀값)이 적용돼 있어야 한다.

create extension if not exists supabase_vault with schema vault;

-- 1) 허용된 키 이름과 형식 검사(이름 목록 밖은 저장하지 않는다). 오류 문장에는 값이 들어가지 않는다.
create or replace function private.api_key_names() returns text[]
language sql immutable set search_path = ''
as $fn$ select array['anthropic_api_key','github_token','github_repo','claude_model','openai_api_key']::text[] $fn$;

create or replace function private.api_key_is_secret(p_name text) returns boolean
language sql immutable set search_path = ''
as $fn$ select p_name in ('anthropic_api_key','github_token','openai_api_key') $fn$;

create or replace function private.api_key_problem(p_name text, p_value text) returns text
language plpgsql immutable set search_path = pg_catalog
as $fn$
begin
  if p_name is null or not (p_name = any (private.api_key_names())) then return '지원하지 않는 키 이름이에요.'; end if;
  if p_value is null or p_value = '' then return '값을 입력해 주세요.'; end if;
  if length(p_value) > 400 or p_value ~ '\s' then return '값에 공백이 있거나 너무 길어요. 복사한 값을 그대로 붙여 넣어 주세요.'; end if;
  if p_name = 'anthropic_api_key' and p_value !~ '^sk-ant-[A-Za-z0-9_-]{20,255}$' then return 'Anthropic 키는 sk-ant- 로 시작해요.'; end if;
  if p_name = 'openai_api_key' and p_value !~ '^sk-[A-Za-z0-9_-]{20,255}$' then return 'OpenAI 키는 sk- 로 시작해요.'; end if;
  if p_name = 'github_token' and p_value !~ '^(ghp_[A-Za-z0-9]{30,100}|github_pat_[A-Za-z0-9_]{30,255})$' then return 'GitHub 토큰은 ghp_ 또는 github_pat_ 로 시작해요.'; end if;
  if p_name = 'github_repo' and p_value !~ '^[A-Za-z0-9._-]{1,100}/[A-Za-z0-9._-]{1,100}$' then return '저장소는 소유자/이름 형식이에요(예: myorg/apfs-ir-calendar).'; end if;
  if p_name = 'claude_model' and p_value !~ '^claude-[a-z0-9.-]{2,60}$' then return '모델 이름은 claude- 로 시작해요(예: claude-opus-5-5).'; end if;
  return null;
end $fn$;

-- 2) 상태 기록(값 없음): 마지막 4자리·지문(sha256 앞 12자)·누가/언제·마지막 사용/오류. 값 자체는 Vault에만 있다.
create table if not exists private.api_key_meta (
  name text primary key check (name = any (private.api_key_names())),
  vault_id uuid not null,
  last4 text check (last4 is null or char_length(last4) <= 4),
  display text check (display is null or char_length(display) <= 120), -- 비밀이 아닌 값(저장소·모델 이름)만
  fingerprint text check (fingerprint is null or fingerprint ~ '^[0-9a-f]{12}$'),
  set_by uuid,
  set_by_name text,
  set_at timestamptz not null default now(),
  last_used_at timestamptz,
  last_error text check (last_error is null or char_length(last_error) <= 300),
  last_error_at timestamptz,
  last_check_at timestamptz,
  last_check_ok boolean
);
create table if not exists private.api_key_events (
  id bigint generated always as identity primary key,
  name text not null,
  action text not null check (action in ('set','clear','check_ok','check_fail')),
  actor_id uuid,
  actor_name text,
  fingerprint text,
  created_at timestamptz not null default now()
);
revoke all on private.api_key_meta, private.api_key_events from public, anon, authenticated;

create or replace function private.assert_key_admin() returns void
language plpgsql stable security definer set search_path = pg_catalog, private
as $fn$
begin
  if coalesce((select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role), false) is not true then
    raise exception '연동 키는 소유자·관리자만 관리할 수 있어요.' using errcode = '42501';
  end if;
end $fn$;

-- 오류 문장에서 키처럼 보이는 글자를 지운다(서버도 지우지만 한 번 더).
create or replace function private.api_key_scrub(p_text text) returns text
language sql immutable set search_path = pg_catalog
as $fn$
  select left(regexp_replace(regexp_replace(coalesce(p_text, ''), '(sk-[A-Za-z0-9_-]{6,}|gh[pousr]_[A-Za-z0-9]{6,}|github_pat_[A-Za-z0-9_]{6,})', '***', 'g'), '[[:cntrl:]]', ' ', 'g'), 300)
$fn$;

-- 3) 상태 보기(소유자·관리자). 값은 절대 돌려주지 않는다.
create or replace function public.admin_api_key_status() returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public, private
as $fn$
begin
  perform private.assert_key_admin();
  return jsonb_build_object(
    'keys', (select coalesce(jsonb_agg(jsonb_build_object(
        'name', n.name, 'is_set', m.name is not null, 'secret', private.api_key_is_secret(n.name),
        'last4', m.last4, 'display', m.display, 'fingerprint', m.fingerprint,
        'set_by_name', m.set_by_name, 'set_at', m.set_at, 'last_used_at', m.last_used_at,
        'last_error', m.last_error, 'last_error_at', m.last_error_at, 'last_check_at', m.last_check_at, 'last_check_ok', m.last_check_ok
      ) order by n.ord), '[]'::jsonb)
      from unnest(private.api_key_names()) with ordinality as n(name, ord)
      left join private.api_key_meta m on m.name = n.name),
    'events', (select coalesce(jsonb_agg(jsonb_build_object('name', e.name, 'action', e.action, 'actor_name', e.actor_name, 'fingerprint', e.fingerprint, 'created_at', e.created_at) order by e.id desc), '[]'::jsonb)
      from (select * from private.api_key_events order by id desc limit 20) e));
end $fn$;

-- 4) 키 넣기/바꾸기(소유자·관리자). 값은 Vault에 암호화해 넣고, 상태 기록에는 마지막 4자리·지문만 남긴다.
create or replace function public.admin_api_key_set(p_name text, p_value text) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, private
as $fn$
declare v text := btrim(coalesce(p_value, '')); problem text; vid uuid; who text; fp text; secret_name text := 'app_api_key:' || coalesce(p_name, '');
begin
  perform private.assert_key_admin();
  problem := private.api_key_problem(p_name, v);
  if problem is not null then raise exception '%', problem using errcode = '22023'; end if;
  fp := left(encode(sha256(convert_to(v, 'UTF8')), 'hex'), 12);
  select display_name into who from public.profiles where id = auth.uid();
  select vault_id into vid from private.api_key_meta where name = p_name;
  if vid is null or not exists (select 1 from vault.secrets where id = vid) then
    select id into vid from vault.secrets where name = secret_name;
  end if;
  if vid is null then
    vid := vault.create_secret(v, secret_name, '관리자 > 연동 키 (' || p_name || ')');
  else
    perform vault.update_secret(vid, v);
  end if;
  insert into private.api_key_meta as m (name, vault_id, last4, display, fingerprint, set_by, set_by_name, set_at, last_used_at, last_error, last_error_at, last_check_at, last_check_ok)
  values (p_name, vid, case when private.api_key_is_secret(p_name) then right(v, 4) end, case when private.api_key_is_secret(p_name) then null else v end,
          fp, auth.uid(), left(who, 80), now(), null, null, null, null, null)
  on conflict (name) do update set vault_id = excluded.vault_id, last4 = excluded.last4, display = excluded.display, fingerprint = excluded.fingerprint,
    set_by = excluded.set_by, set_by_name = excluded.set_by_name, set_at = now(), last_used_at = null, last_error = null, last_error_at = null, last_check_at = null, last_check_ok = null;
  insert into private.api_key_events (name, action, actor_id, actor_name, fingerprint) values (p_name, 'set', auth.uid(), left(who, 80), fp);
  return jsonb_build_object('name', p_name, 'is_set', true, 'fingerprint', fp);
end $fn$;

-- 5) 키 지우기(소유자·관리자). Vault에서도 지운다.
create or replace function public.admin_api_key_clear(p_name text) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, private
as $fn$
declare vid uuid; who text;
begin
  perform private.assert_key_admin();
  if p_name is null or not (p_name = any (private.api_key_names())) then raise exception '지원하지 않는 키 이름이에요.' using errcode = '22023'; end if;
  select display_name into who from public.profiles where id = auth.uid();
  delete from private.api_key_meta where name = p_name returning vault_id into vid;
  delete from vault.secrets where id = vid or name = 'app_api_key:' || p_name;
  insert into private.api_key_events (name, action, actor_id, actor_name) values (p_name, 'clear', auth.uid(), left(who, 80));
  return jsonb_build_object('name', p_name, 'is_set', false);
end $fn$;

-- 6) 사이트 서버 전용: 서버 비밀값이 맞을 때만 값을 돌려준다(긴급 의견 Claude 작업·AI 분석·연결 확인).
--    로그인한 사용자가 직접 불러도 비밀값(64자 난수)을 모르면 FORBIDDEN.
create or replace function public.app_api_keys_for_job(p_secret text) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, private
as $fn$
begin
  perform private.check_feedback_secret(p_secret);
  return (select coalesce(jsonb_object_agg(m.name, d.decrypted_secret), '{}'::jsonb)
            from private.api_key_meta m join vault.decrypted_secrets d on d.id = m.vault_id
           where m.name = any (private.api_key_names()));
end $fn$;

-- 7) 사이트 서버 전용: 사용 결과 기록(성공 시각·짧은 오류, 키 글자 없음). p_check=true면 '연결 확인' 결과.
create or replace function public.app_api_key_report(p_secret text, p_name text, p_ok boolean, p_error text, p_check boolean) returns void
language plpgsql security definer set search_path = pg_catalog, public, private
as $fn$
declare who text;
begin
  perform private.check_feedback_secret(p_secret);
  if p_name is null or not (p_name = any (private.api_key_names())) then return; end if;
  update private.api_key_meta
     set last_used_at = case when p_ok and not coalesce(p_check, false) then now() else last_used_at end,
         last_error = case when p_ok then null else nullif(private.api_key_scrub(p_error), '') end,
         last_error_at = case when p_ok then last_error_at else now() end,
         last_check_at = case when coalesce(p_check, false) then now() else last_check_at end,
         last_check_ok = case when coalesce(p_check, false) then p_ok else last_check_ok end
   where name = p_name;
  if found and coalesce(p_check, false) then
    select display_name into who from public.profiles where id = auth.uid();
    insert into private.api_key_events (name, action, actor_id, actor_name) values (p_name, case when p_ok then 'check_ok' else 'check_fail' end, auth.uid(), left(who, 80));
  end if;
end $fn$;

revoke all on function private.api_key_problem(text, text), private.api_key_scrub(text), private.assert_key_admin() from public, anon, authenticated;
revoke all on function public.admin_api_key_status(), public.admin_api_key_set(text, text), public.admin_api_key_clear(text),
  public.app_api_keys_for_job(text), public.app_api_key_report(text, text, boolean, text, boolean) from public, anon;
grant execute on function public.admin_api_key_status(), public.admin_api_key_set(text, text), public.admin_api_key_clear(text),
  public.app_api_keys_for_job(text), public.app_api_key_report(text, text, boolean, text, boolean) to authenticated;

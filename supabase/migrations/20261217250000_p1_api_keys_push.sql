-- 관리자 > 연동 키: Vercel 환경변수(FEEDBACK_JOB_SECRET) 없이도 저장한 키로 긴급 의견 자동 개선·연결 확인이 돌게 한다.
-- 방식(예약 실행 outreach-tick과 같음): DB가 비밀값(private.app_secrets 'feedback_claude')을 헤더 x-feedback-secret에 붙여
-- pg_net으로 사이트 작업 주소를 부른다. 사이트는 그 헤더를 '비밀값을 확인하는 DB 함수'에 그대로 넘겨 쓸 뿐, 따로 믿지 않는다.
--   긴급 의견:  /api/v1/feedback-job          (feedback_claude_dispatch · feedback_claude_request)
--   연결 확인:  /api/v1/admin-keys/check-run  (admin_api_key_request_check)
-- 사이트 주소는 private.app_secrets 'site_url'(기본값: 운영 주소)에서 읽는다. 사용자는 주소를 바꿀 수 없다.
-- 필요: pg_net 확장(예약 실행에서 이미 켬), 20261217130000_p1_feedback_urgent.sql, 20261217210000_p1_admin_api_keys.sql.
-- 다시 실행해도 안전하다.

create extension if not exists pg_net;

-- 1) 사이트 주소(운영). 바꿀 때만: update private.app_secrets set value = 'https://…' where name = 'site_url';
insert into private.app_secrets(name, value) values ('site_url', 'https://project-xp3rf.vercel.app') on conflict (name) do nothing;

-- 2) 사이트 작업 부르기(내부 전용)
create or replace function private.site_job_ready() returns boolean
language sql stable security definer set search_path = pg_catalog, private
as $fn$
  select exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'net' and p.proname = 'http_post')
     and exists (select 1 from private.app_secrets where name = 'site_url' and value ~ '^https://[A-Za-z0-9.-]+(:[0-9]+)?$')
     and exists (select 1 from private.app_secrets where name = 'feedback_claude' and length(value) >= 32)
$fn$;

create or replace function private.site_job_post(p_path text, p_body jsonb, p_timeout_ms integer default 240000) returns boolean
language plpgsql security definer set search_path = pg_catalog, private
as $fn$
declare site text; secret text;
begin
  if p_path not in ('/api/v1/feedback-job', '/api/v1/admin-keys/check-run') or not private.site_job_ready() then return false; end if;
  select value into site from private.app_secrets where name = 'site_url';
  select value into secret from private.app_secrets where name = 'feedback_claude';
  begin
    perform net.http_post(
      url := site || p_path,
      body := coalesce(p_body, '{}'::jsonb),
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-feedback-secret', secret),
      timeout_milliseconds := p_timeout_ms);
  exception when others then return false;
  end;
  return true;
end $fn$;

-- 키가 DB에 있는지만(값 없음). 의견 저장 트리거가 쓴다.
create or replace function private.api_key_present(p_name text) returns boolean
language sql stable security definer set search_path = pg_catalog, private
as $fn$ select exists (select 1 from private.api_key_meta where name = p_name) $fn$;

revoke all on function private.site_job_ready(), private.site_job_post(text, jsonb, integer), private.api_key_present(text) from public, anon, authenticated;
grant execute on function private.api_key_present(text) to authenticated;

-- 3) 긴급 의견: 보낸 시각 기록 칸 + 첫 상태(서버 환경변수 키가 없다고 해도 DB에 키가 있으면 '대기')
alter table public.feedback add column if not exists claude_dispatched_at timestamptz;

create or replace function private.feedback_before_insert() returns trigger
language plpgsql set search_path = ''
as $fn$
begin
  if new.screenshot_path is not null and split_part(new.screenshot_path, '/', 1) <> new.user_id::text then
    raise exception 'FEEDBACK_SCREENSHOT_NOT_OWN' using errcode = '42501';
  end if;
  new.status := 'new';
  new.claude_status := case when not new.urgent then 'none'
    when new.claude_status = 'no_key' and not private.api_key_present('anthropic_api_key') then 'no_key'
    else 'queued' end;
  new.claude_summary := null; new.claude_patch := null; new.pr_url := null; new.claude_error := null;
  new.claude_started_at := null; new.claude_attempts := 0; new.claude_dispatched_at := null;
  new.claude_updated_at := case when new.urgent then now() else null end;
  return new;
end $fn$;

-- 캡처 링크(선택): Supabase 저장소의 서명 링크만 받는다. 사이트도 받을 때 주소를 다시 확인한다.
create or replace function private.feedback_shot_url_ok(p_url text) returns boolean
language sql immutable set search_path = pg_catalog
as $fn$ select p_url is null or (length(p_url) <= 2000 and p_url ~ '^https://[a-z0-9-]+\.supabase\.co/storage/v1/object/sign/feedback/[^\s]+$') $fn$;

-- 새 긴급 의견을 사이트 작업으로 보낸다(보낸 사람 본인 또는 관리자, 한 번만).
create or replace function public.feedback_claude_dispatch(p_id uuid, p_shot_url text default null) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, private
as $fn$
declare r public.feedback; ok boolean;
begin
  if auth.uid() is null then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  select * into r from public.feedback where id = p_id for update;
  if not found then raise exception 'NOT_FOUND' using errcode = 'P0002'; end if;
  if r.user_id <> auth.uid() and coalesce((select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role), false) is not true then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if not r.urgent or r.claude_status <> 'queued' or r.claude_dispatched_at is not null then
    return jsonb_build_object('state', r.claude_status, 'dispatched', false);
  end if;
  if not private.site_job_ready() then return jsonb_build_object('state', 'queued', 'dispatched', false, 'reason', 'not_ready'); end if;
  ok := private.site_job_post('/api/v1/feedback-job', jsonb_build_object('id', r.id, 'force', false, 'shot_url', case when private.feedback_shot_url_ok(p_shot_url) then p_shot_url end));
  if ok then update public.feedback set claude_dispatched_at = now() where id = r.id; end if;
  return jsonb_build_object('state', 'queued', 'dispatched', ok);
end $fn$;

-- 관리자: Claude에게 다시 맡기기(하루 한도 없음).
create or replace function public.feedback_claude_request(p_id uuid, p_shot_url text default null) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, private
as $fn$
declare r public.feedback; ok boolean;
begin
  if coalesce((select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role), false) is not true then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  select * into r from public.feedback where id = p_id for update;
  if not found then raise exception 'NOT_FOUND' using errcode = 'P0002'; end if;
  if not r.urgent then raise exception 'NOT_URGENT' using errcode = '22023'; end if;
  if r.claude_status = 'running' and r.claude_updated_at > now() - interval '15 minutes' then
    return jsonb_build_object('state', 'busy', 'dispatched', false);
  end if;
  if not private.site_job_ready() then return jsonb_build_object('state', r.claude_status, 'dispatched', false, 'reason', 'not_ready'); end if;
  ok := private.site_job_post('/api/v1/feedback-job', jsonb_build_object('id', r.id, 'force', true, 'shot_url', case when private.feedback_shot_url_ok(p_shot_url) then p_shot_url end));
  if not ok then return jsonb_build_object('state', r.claude_status, 'dispatched', false); end if;
  update public.feedback set claude_status = 'queued', claude_error = null, claude_updated_at = now(), claude_dispatched_at = now() where id = r.id;
  return jsonb_build_object('state', 'queued', 'dispatched', true);
end $fn$;

-- 작업 시작: 보통(한도 있음)은 '대기' 상태일 때만 시작한다(두 번 불려도 한 번만 돈다). 관리자 재시도(한도 null)는 그대로.
create or replace function public.feedback_claude_begin(p_secret text, p_id uuid, p_daily_limit integer) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, private
as $fn$
declare r public.feedback; used integer;
begin
  perform private.check_feedback_secret(p_secret);
  select * into r from public.feedback where id = p_id for update;
  if not found then raise exception 'NOT_FOUND' using errcode = 'P0002'; end if;
  if not r.urgent then return jsonb_build_object('state', 'not_urgent'); end if;
  if r.claude_status = 'running' and r.claude_updated_at > now() - interval '15 minutes' then
    return jsonb_build_object('state', 'busy');
  end if;
  if p_daily_limit is not null then
    if r.claude_status <> 'queued' then return jsonb_build_object('state', 'skipped'); end if;
    select count(*) into used from public.feedback
     where user_id = r.user_id and id <> r.id and claude_started_at > now() - interval '1 day';
    if used >= p_daily_limit then
      update public.feedback set claude_status = 'limited', claude_updated_at = now() where id = r.id;
      return jsonb_build_object('state', 'limited', 'used', used);
    end if;
  end if;
  update public.feedback
     set claude_status = 'running', claude_started_at = now(), claude_updated_at = now(), claude_error = null, claude_attempts = claude_attempts + 1
   where id = r.id;
  return jsonb_build_object('state', 'started', 'id', r.id, 'user_id', r.user_id, 'kind', r.kind, 'message', r.message,
    'page', r.page, 'screenshot_path', r.screenshot_path, 'created_at', r.created_at);
end $fn$;

-- 4) 연결 확인 요청(소유자·관리자) → DB가 사이트를 부르고, 사이트가 확인한 뒤 app_api_key_report로 결과를 남긴다.
create table if not exists private.api_key_check_requests (
  name text primary key,
  requested_by uuid,
  requested_by_name text,
  requested_at timestamptz not null default now()
);
revoke all on private.api_key_check_requests from public, anon, authenticated;

create or replace function public.admin_api_key_request_check(p_name text) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, private
as $fn$
declare who text; prev timestamptz; ok boolean;
begin
  perform private.assert_key_admin();
  if p_name is null or not (p_name = any (private.api_key_names())) then raise exception '지원하지 않는 키 이름이에요.' using errcode = '22023'; end if;
  if not private.site_job_ready() then return jsonb_build_object('name', p_name, 'dispatched', false, 'reason', 'not_ready'); end if;
  select requested_at into prev from private.api_key_check_requests where name = p_name;
  if prev > now() - interval '5 seconds' then return jsonb_build_object('name', p_name, 'dispatched', true, 'requested_at', prev); end if;
  ok := private.site_job_post('/api/v1/admin-keys/check-run', jsonb_build_object('name', p_name), 30000);
  if not ok then return jsonb_build_object('name', p_name, 'dispatched', false); end if;
  select display_name into who from public.profiles where id = auth.uid();
  insert into private.api_key_check_requests as q (name, requested_by, requested_by_name, requested_at) values (p_name, auth.uid(), left(who, 80), now())
  on conflict (name) do update set requested_by = excluded.requested_by, requested_by_name = excluded.requested_by_name, requested_at = now();
  return jsonb_build_object('name', p_name, 'dispatched', true, 'requested_at', now());
end $fn$;

-- 결과 기록: 사이트 작업(로그인 없음)이 남긴 확인 결과는 확인을 요청한 관리자 이름으로 남긴다.
create or replace function public.app_api_key_report(p_secret text, p_name text, p_ok boolean, p_error text, p_check boolean) returns void
language plpgsql security definer set search_path = pg_catalog, public, private
as $fn$
declare who text; actor uuid := auth.uid();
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
    if actor is null then
      select requested_by, requested_by_name into actor, who from private.api_key_check_requests where name = p_name and requested_at > now() - interval '10 minutes';
    else
      select display_name into who from public.profiles where id = actor;
    end if;
    insert into private.api_key_events (name, action, actor_id, actor_name) values (p_name, case when p_ok then 'check_ok' else 'check_fail' end, actor, left(who, 80));
  end if;
end $fn$;

-- 5) 상태 보기: 'push.ready'(DB가 사이트를 부를 수 있는지)를 함께 준다. 값은 여전히 돌려주지 않는다.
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
      from (select * from private.api_key_events order by id desc limit 20) e),
    'push', jsonb_build_object('ready', private.site_job_ready()));
end $fn$;

-- 6) 비밀이 아닌 기본값을 미리 채운다(없을 때만): 저장소 khkimintw/intw-APFS, 모델 claude-opus-5-5. 비밀 키는 비워 둔다.
do $do$
declare d record; vid uuid;
begin
  for d in select * from (values ('github_repo', 'khkimintw/intw-APFS'), ('claude_model', 'claude-opus-5-5')) as t(name, value) loop
    continue when exists (select 1 from private.api_key_meta where name = d.name);
    select id into vid from vault.secrets where name = 'app_api_key:' || d.name;
    if vid is null then vid := vault.create_secret(d.value, 'app_api_key:' || d.name, '관리자 > 연동 키 (' || d.name || ', 기본값)');
    else perform vault.update_secret(vid, d.value); end if;
    insert into private.api_key_meta (name, vault_id, last4, display, fingerprint, set_by, set_by_name, set_at)
    values (d.name, vid, null, d.value, left(encode(sha256(convert_to(d.value, 'UTF8')), 'hex'), 12), null, '기본값', now());
    insert into private.api_key_events (name, action, actor_id, actor_name, fingerprint)
    values (d.name, 'set', null, '기본값', left(encode(sha256(convert_to(d.value, 'UTF8')), 'hex'), 12));
  end loop;
end $do$;

-- 7) 권한. 사이트 작업 주소는 로그인 없이(anon 키로) 부르므로, 비밀값을 확인하는 함수 넷은 anon에게도 연다(비밀값 없이는 FORBIDDEN).
revoke all on function public.feedback_claude_dispatch(uuid, text), public.feedback_claude_request(uuid, text), public.admin_api_key_request_check(text) from public, anon;
grant execute on function public.feedback_claude_dispatch(uuid, text), public.feedback_claude_request(uuid, text), public.admin_api_key_request_check(text) to authenticated;
revoke all on function private.feedback_shot_url_ok(text) from public, anon, authenticated;
grant execute on function public.feedback_claude_begin(text, uuid, integer), public.feedback_claude_finish(text, uuid, text, text, text, text, text),
  public.app_api_keys_for_job(text), public.app_api_key_report(text, text, boolean, text, boolean) to anon;

-- 의견 보내기: 화면 캡처, 긴급(Urgent) 표시, Claude 수정안 상태.
-- Claude 관련 칸(claude_*, pr_url)은 사이트 서버만 '비밀값을 확인하는 DB 함수'로 바꾼다. 사용자는 직접 쓸 수 없다.
-- 다시 실행해도 안전하다.

-- 1) 칸 추가
alter table public.feedback
  add column if not exists urgent boolean not null default false,
  add column if not exists screenshot_path text,
  add column if not exists claude_status text not null default 'none',
  add column if not exists claude_summary text,
  add column if not exists claude_patch text,
  add column if not exists pr_url text,
  add column if not exists claude_error text,
  add column if not exists claude_started_at timestamptz,
  add column if not exists claude_updated_at timestamptz,
  add column if not exists claude_attempts integer not null default 0;

alter table public.feedback drop constraint if exists feedback_screenshot_path_check;
alter table public.feedback add constraint feedback_screenshot_path_check
  check (screenshot_path is null or screenshot_path ~ '^[0-9a-f-]{36}/[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}$');
alter table public.feedback drop constraint if exists feedback_claude_status_check;
alter table public.feedback add constraint feedback_claude_status_check
  check (claude_status in ('none','queued','running','proposed','pr_open','applied','failed','no_key','limited'));
alter table public.feedback drop constraint if exists feedback_claude_sizes_check;
alter table public.feedback add constraint feedback_claude_sizes_check
  check (coalesce(char_length(claude_summary), 0) <= 4000 and coalesce(char_length(claude_patch), 0) <= 60000 and coalesce(char_length(claude_error), 0) <= 1000);
alter table public.feedback drop constraint if exists feedback_pr_url_check;
alter table public.feedback add constraint feedback_pr_url_check
  check (pr_url is null or pr_url ~ '^https://github\.com/[A-Za-z0-9._-]+/[A-Za-z0-9._-]+/pull/[0-9]+$');

create index if not exists feedback_user_created_idx on public.feedback (user_id, created_at desc);
create index if not exists feedback_claude_started_idx on public.feedback (user_id, claude_started_at) where claude_started_at is not null;

-- 2) 새 의견: 캡처는 본인 폴더만, Claude 칸은 서버가 정한 첫 상태(대기/키 없음)만 받는다.
create or replace function private.feedback_before_insert() returns trigger
language plpgsql set search_path = ''
as $fn$
begin
  if new.screenshot_path is not null and split_part(new.screenshot_path, '/', 1) <> new.user_id::text then
    raise exception 'FEEDBACK_SCREENSHOT_NOT_OWN' using errcode = '42501';
  end if;
  new.status := 'new';
  new.claude_status := case when not new.urgent then 'none' when new.claude_status = 'no_key' then 'no_key' else 'queued' end;
  new.claude_summary := null; new.claude_patch := null; new.pr_url := null; new.claude_error := null;
  new.claude_started_at := null; new.claude_attempts := 0;
  new.claude_updated_at := case when new.urgent then now() else null end;
  return new;
end $fn$;
drop trigger if exists feedback_before_insert_trg on public.feedback;
create trigger feedback_before_insert_trg before insert on public.feedback
  for each row execute function private.feedback_before_insert();

-- 3) 열 단위 권한: 사용자는 정해진 칸만 넣고, 관리자는 처리 여부(status)만 바꾼다. 읽기 정책(본인 것 + 관리자 전체)은 그대로.
revoke insert, update on public.feedback from authenticated;
grant insert (user_id, kind, message, page, urgent, screenshot_path, claude_status) on public.feedback to authenticated;
grant update (status) on public.feedback to authenticated;

-- 4) 화면 캡처 저장소(비공개, 2MB, 이미지 3종). 경로: {계정 id}/shot-{시각}-{난수}.{확장자}
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('feedback', 'feedback', false, 2097152, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public = false, file_size_limit = 2097152,
  allowed_mime_types = array['image/jpeg','image/png','image/webp'];

drop policy if exists feedback_shots_read on storage.objects;
create policy feedback_shots_read on storage.objects for select to authenticated
  using (bucket_id = 'feedback' and (select private.current_app_role()) is not null
    and ((storage.foldername(name))[1] = (select auth.uid())::text
      or (select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role)));
drop policy if exists feedback_shots_insert on storage.objects;
create policy feedback_shots_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'feedback' and (select private.current_app_role()) is not null
    and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists feedback_shots_delete on storage.objects;
create policy feedback_shots_delete on storage.objects for delete to authenticated
  using (bucket_id = 'feedback' and (select private.current_app_role()) is not null
    and (storage.foldername(name))[1] = (select auth.uid())::text);

-- 5) 서버 비밀값. 사이트 서버 환경변수 FEEDBACK_JOB_SECRET에 같은 값을 넣어야 Claude 작업 상태를 기록할 수 있다.
--    값 확인(SQL 편집기): select value from private.app_secrets where name = 'feedback_claude';
create table if not exists private.app_secrets (name text primary key, value text not null);
insert into private.app_secrets(name, value)
values ('feedback_claude', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''))
on conflict (name) do nothing;
revoke all on private.app_secrets from public, anon, authenticated;

create or replace function private.check_feedback_secret(p_secret text) returns void
language plpgsql stable security definer set search_path = pg_catalog, private
as $fn$
begin
  if p_secret is null or length(p_secret) < 32
     or not exists (select 1 from private.app_secrets where name = 'feedback_claude' and value = p_secret) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
end $fn$;
revoke all on function private.check_feedback_secret(text) from public, anon, authenticated;

-- 6) 작업 시작: 같은 의견에 작업이 돌고 있으면(15분 안) busy, 하루 한도를 넘으면 limited.
--    p_daily_limit = null 이면(관리자가 다시 맡길 때) 한도를 보지 않는다.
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

-- 7) 작업 결과 기록.
create or replace function public.feedback_claude_finish(p_secret text, p_id uuid, p_status text, p_summary text, p_patch text, p_pr_url text, p_error text) returns void
language plpgsql security definer set search_path = pg_catalog, public, private
as $fn$
begin
  perform private.check_feedback_secret(p_secret);
  if p_status not in ('proposed','pr_open','failed','no_key') then raise exception 'INVALID_STATUS' using errcode = '22023'; end if;
  update public.feedback
     set claude_status = p_status,
         claude_summary = left(p_summary, 4000),
         claude_patch = left(p_patch, 60000),
         pr_url = case when p_pr_url ~ '^https://github\.com/[A-Za-z0-9._-]+/[A-Za-z0-9._-]+/pull/[0-9]+$' then p_pr_url else null end,
         claude_error = left(p_error, 1000),
         claude_updated_at = now()
   where id = p_id;
  if not found then raise exception 'NOT_FOUND' using errcode = 'P0002'; end if;
end $fn$;

-- 8) 관리자: '반영됨'으로 표시(처리 완료도 함께).
create or replace function public.feedback_mark_applied(p_id uuid) returns void
language plpgsql security definer set search_path = pg_catalog, public, private
as $fn$
begin
  if coalesce((select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role), false) is not true then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  update public.feedback set claude_status = 'applied', claude_updated_at = now(), status = 'done' where id = p_id;
  if not found then raise exception 'NOT_FOUND' using errcode = 'P0002'; end if;
end $fn$;

revoke all on function public.feedback_claude_begin(text, uuid, integer) from public, anon;
revoke all on function public.feedback_claude_finish(text, uuid, text, text, text, text, text) from public, anon;
revoke all on function public.feedback_mark_applied(uuid) from public, anon;
grant execute on function public.feedback_claude_begin(text, uuid, integer) to authenticated;
grant execute on function public.feedback_claude_finish(text, uuid, text, text, text, text, text) to authenticated;
grant execute on function public.feedback_mark_applied(uuid) to authenticated;

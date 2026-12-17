-- 컨설턴트 '컨설팅 가능한 날짜'(달마다 날짜 목록). 컨설턴트 본인·팀장·관리자가 고치고, 팀장·관리자가 보고 배정한다.
-- 매주 월요일 09:00(한국 시간)에 모든 컨설턴트에게 '가능 날짜 갱신' 알림을 띄운다. 배정되면 그 컨설턴트에게 알림.
-- 표는 함수로만 읽고 쓴다(권한 판단을 한 곳에서).

create table if not exists public.consultant_availability (
  consultant_id uuid not null references public.consultants(id) on delete cascade,
  month text not null check (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  days date[] not null default '{}',
  note text check (note is null or char_length(note) <= 200),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null,
  primary key (consultant_id, month)
);
alter table public.consultant_availability enable row level security;
revoke all on public.consultant_availability from anon, authenticated;

-- 이 사람(로그인한 계정)이 이 컨설턴트의 가능 날짜를 보고 고칠 수 있나: 관리자, 본인, 그 사람의 팀장
create or replace function private.can_manage_availability(p_consultant uuid) returns boolean
language sql stable security definer set search_path to 'pg_catalog','public' as $$
  select (select private.current_app_role()) in ('host'::app_role, 'admin'::app_role)
    or exists (select 1 from public.consultants c where c.id = p_consultant and c.profile_id = auth.uid())
    or exists (select 1 from public.consultants h join public.consultants c on c.id = p_consultant
               where h.profile_id = auth.uid() and h.is_head and coalesce(h.active, true) and (c.head_id = h.id or c.id = h.id));
$$;
revoke all on function private.can_manage_availability(uuid) from public, anon, authenticated;

-- 볼 수 있는 컨설턴트들의 가능 날짜(p_from~p_to 달)
create or replace function public.availability_list(p_from text, p_to text)
returns table (consultant_id uuid, month text, days date[], note text, updated_at timestamptz)
language sql stable security definer set search_path to 'pg_catalog','public' as $$
  select a.consultant_id, a.month, a.days, a.note, a.updated_at
  from public.consultant_availability a
  where a.month between p_from and p_to and private.can_manage_availability(a.consultant_id)
  order by a.month, a.consultant_id;
$$;
revoke all on function public.availability_list(text, text) from public, anon;
grant execute on function public.availability_list(text, text) to authenticated;

-- 가능 날짜 저장(한 달 통째로). p_consultant가 비면 로그인한 사람 본인.
create or replace function public.set_availability(p_consultant uuid, p_month text, p_days date[], p_note text)
returns jsonb language plpgsql security definer set search_path to 'pg_catalog','public' as $$
declare v_con public.consultants; v_start date; v_days date[]; v_self boolean; v_head public.consultants; v_week date;
begin
  if auth.uid() is null then raise exception '로그인이 필요합니다.' using errcode = '42501'; end if;
  if p_consultant is null then
    select * into v_con from public.consultants where profile_id = auth.uid() and coalesce(active, true) order by is_head desc limit 1;
    if v_con.id is null then raise exception '컨설턴트 명단과 연결된 계정만 가능 날짜를 적을 수 있어요.' using errcode = '42501'; end if;
  else
    select * into v_con from public.consultants where id = p_consultant;
    if v_con.id is null then raise exception '명단에 없는 컨설턴트입니다.' using errcode = 'P0002'; end if;
  end if;
  if not private.can_manage_availability(v_con.id) then raise exception '이 컨설턴트의 가능 날짜를 고칠 권한이 없어요.' using errcode = '42501'; end if;
  if p_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then raise exception '달을 확인해 주세요.' using errcode = '22023'; end if;
  v_start := (p_month || '-01')::date;
  select coalesce(array_agg(distinct d order by d), '{}') into v_days from unnest(coalesce(p_days, '{}')) d
    where d >= v_start and d < (v_start + interval '1 month')::date;
  insert into public.consultant_availability(consultant_id, month, days, note, updated_at, updated_by)
    values (v_con.id, p_month, v_days, nullif(btrim(coalesce(p_note, '')), ''), now(), auth.uid())
  on conflict (consultant_id, month) do update set days = excluded.days, note = excluded.note, updated_at = now(), updated_by = auth.uid();
  v_self := v_con.profile_id = auth.uid();
  v_week := date_trunc('week', now() at time zone 'Asia/Seoul')::date;
  if v_self then
    -- 내가 갱신했으면 이번 주 요청 알림은 읽음으로
    update public.notifications set read_at = now() where user_id = auth.uid() and kind = 'availability_request' and read_at is null;
    -- 팀장에게 '○○님이 가능 날짜를 갱신' (팀장 본인이 아니면, 주마다 한 번)
    if not v_con.is_head and v_con.head_id is not null then
      select * into v_head from public.consultants where id = v_con.head_id;
      if v_head.profile_id is not null and v_head.profile_id <> auth.uid() then
        insert into public.notifications(user_id, kind, title, body, dedupe_key)
        values (v_head.profile_id, 'availability_updated', left(v_con.name || '님이 가능 날짜를 갱신했어요', 120),
                left(to_char(v_start, 'FMMM') || '월 가능 ' || coalesce(array_length(v_days, 1), 0) || '일 · 컨설턴트 관리 > 가능 일정에서 보고 배정하세요.', 240),
                'avail-upd:' || v_con.id || ':' || p_month || ':' || v_week)
        on conflict (user_id, dedupe_key) do update set read_at = null, created_at = now(), body = excluded.body;
      end if;
    end if;
  end if;
  return jsonb_build_object('consultant_id', v_con.id, 'month', p_month, 'days', v_days, 'updated_at', now());
end $$;
revoke all on function public.set_availability(uuid, text, date[], text) from public, anon;
grant execute on function public.set_availability(uuid, text, date[], text) to authenticated;

-- 알림 종류 추가
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind = any (array[
  'account_rejoined','account_withdrawn','email_received','email_sent','monthly_report_due','outreach_auto','outreach_due','outreach_full','outreach_reply',
  'settlement_due','weekly_upload_done','weekly_upload_reminder','weekly_upload_skipped',
  'availability_request','availability_updated','assignment_new']));

-- 매주 월요일 09:00(한국): 계정이 있는 모든 활성 컨설턴트에게 갱신 요청
create or replace function private.availability_weekly_request() returns integer
language plpgsql security definer set search_path to 'pg_catalog','public' as $$
declare v_week date := date_trunc('week', now() at time zone 'Asia/Seoul')::date; v_count integer;
begin
  insert into public.notifications(user_id, kind, title, body, dedupe_key)
  select distinct c.profile_id, 'availability_request', '이번 주 컨설팅 가능 날짜를 알려 주세요',
    '이번 달·다음 달 가능한 날짜를 눌러 갱신해 주세요. 팀장이 보고 배정해요.', 'avail-req:' || v_week
  from public.consultants c join public.profiles p on p.id = c.profile_id
  where coalesce(c.active, true) and coalesce(c.source, 'team') <> 'company' and coalesce(p.active, true)
  on conflict (user_id, dedupe_key) do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end $$;
revoke all on function private.availability_weekly_request() from public, anon, authenticated;

do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'availability-weekly';
    perform cron.schedule('availability-weekly', '0 0 * * 1', 'select private.availability_weekly_request()');
  end if;
end $$;

-- 배정되면 그 컨설턴트에게 알림
create or replace function private.notify_assignment_new() returns trigger
language plpgsql security definer set search_path to 'pg_catalog','public' as $$
declare v_profile uuid; v_name text;
begin
  select c.profile_id into v_profile from public.consultants c where c.id = new.consultant_id;
  if v_profile is null or v_profile = auth.uid() then return new; end if;
  select business_name into v_name from public.companies where id = new.company_id;
  insert into public.notifications(user_id, kind, title, body, company_id, dedupe_key)
  values (v_profile, 'assignment_new', left('새 배정: ' || coalesce(v_name, '경영체') || ' (' || case when new.kind = 'diagnosis' then '기업진단' else '맞춤형 컨설팅' end || ')', 120),
          '담당 경영체에서 일정을 잡고 진행해 주세요.', new.company_id, 'assign:' || new.company_id || ':' || new.kind || ':' || new.consultant_id)
  on conflict (user_id, dedupe_key) do update set read_at = null, created_at = now();
  return new;
end $$;
drop trigger if exists company_assignments_notify on public.company_assignments;
create trigger company_assignments_notify after insert or update of consultant_id on public.company_assignments
  for each row execute function private.notify_assignment_new();

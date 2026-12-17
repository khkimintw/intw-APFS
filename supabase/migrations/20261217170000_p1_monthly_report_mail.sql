-- 월간 보고서 발송(농금원): 기업진단·컨설팅 보고서 ZIP 2개를 메일 한 통으로 보낸다.
-- * monthly_report_settings: 받는 사람·참조·제목·본문·알림 날짜(한 줄). 관리자만 읽고 쓴다.
-- * monthly_report_mails: 보낸 기록(달, 받는 사람, 건수, 파일 목록, 크기, 보낸 사람, 공급자 id, 상태·오류). 관리자만.
-- * monthly-report-files 버킷: 화면에서 직접 추가한 PDF. 관리자만.
-- * 알림: 매달 알림 날짜(기본 5일)가 지났는데 지난달 메일을 안 보냈으면 관리자 전원에게 알림(monthly_report_due).
--   pg_cron이 매일 09:05(한국 시간)에 확인하고, 관리자가 화면을 열 때도 한 번 확인한다(중복 알림 없음).
-- 여러 번 실행해도 안전하다. 적용 순서: 20261217150000 뒤.

-- 1) 설정
create table if not exists public.monthly_report_settings (
  id smallint primary key default 1 check (id = 1),
  to_emails text[] not null default '{}' check (cardinality(to_emails) <= 10),
  cc_emails text[] not null default '{}' check (cardinality(cc_emails) <= 10),
  subject text check (subject is null or char_length(subject) <= 300),
  body text check (body is null or char_length(body) <= 5000),
  due_day integer not null default 5 check (due_day between 1 and 28),
  updated_by uuid references public.profiles(id) on delete set null default auth.uid(),
  updated_at timestamptz not null default now()
);
alter table public.monthly_report_settings enable row level security;
revoke all on public.monthly_report_settings from public, anon, authenticated;
grant select, insert, update on public.monthly_report_settings to authenticated;
drop policy if exists monthly_report_settings_admin on public.monthly_report_settings;
create policy monthly_report_settings_admin on public.monthly_report_settings for all to authenticated
  using ((select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role))
  with check ((select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role));

create or replace function private.monthly_report_settings_touch() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.updated_at := now();
  new.updated_by := coalesce((select auth.uid()), new.updated_by);
  return new;
end $$;
revoke all on function private.monthly_report_settings_touch() from public, anon, authenticated;
drop trigger if exists monthly_report_settings_touch on public.monthly_report_settings;
create trigger monthly_report_settings_touch before insert or update on public.monthly_report_settings
  for each row execute function private.monthly_report_settings_touch();

-- 2) 보낸 기록
create table if not exists public.monthly_report_mails (
  id uuid primary key default gen_random_uuid(),
  month text not null check (month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  to_emails text[] not null default '{}',
  cc_emails text[] not null default '{}',
  subject text not null default '' check (char_length(subject) <= 400),
  diagnosis_count integer not null default 0 check (diagnosis_count >= 0),
  consulting_count integer not null default 0 check (consulting_count >= 0),
  files jsonb not null default '[]'::jsonb,
  total_bytes bigint not null default 0 check (total_bytes >= 0),
  status text not null default 'pending' check (status in ('pending', 'sent', 'failed')),
  error_message text check (error_message is null or char_length(error_message) <= 300),
  provider_id text check (provider_id is null or char_length(provider_id) <= 200),
  sent_by uuid references public.profiles(id) on delete set null default auth.uid(),
  sent_by_name text check (sent_by_name is null or char_length(sent_by_name) <= 120),
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
create index if not exists monthly_report_mails_month_idx on public.monthly_report_mails (month, created_at desc);
-- 같은 달 '보내는 중'은 한 건만(두 창에서 동시에 눌러도 한 통만)
create unique index if not exists monthly_report_mails_one_pending on public.monthly_report_mails (month) where status = 'pending';

alter table public.monthly_report_mails enable row level security;
revoke all on public.monthly_report_mails from public, anon, authenticated;
grant select on public.monthly_report_mails to authenticated;
grant insert (month, to_emails, cc_emails, subject, diagnosis_count, consulting_count, files, total_bytes, status, sent_by, sent_by_name)
  on public.monthly_report_mails to authenticated;
grant update (status, error_message, provider_id, sent_at, total_bytes) on public.monthly_report_mails to authenticated;
drop policy if exists monthly_report_mails_read on public.monthly_report_mails;
create policy monthly_report_mails_read on public.monthly_report_mails for select to authenticated
  using ((select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role));
drop policy if exists monthly_report_mails_insert on public.monthly_report_mails;
create policy monthly_report_mails_insert on public.monthly_report_mails for insert to authenticated
  with check ((select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role)
    and sent_by = (select auth.uid()) and status = 'pending');
drop policy if exists monthly_report_mails_update on public.monthly_report_mails;
create policy monthly_report_mails_update on public.monthly_report_mails for update to authenticated
  using ((select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role) and status = 'pending')
  with check ((select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role));

-- 3) 직접 추가한 PDF 저장소: {YYYY-MM}/{uuid}__{파일명}
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('monthly-report-files', 'monthly-report-files', false, 31457280, array['application/pdf'])
on conflict (id) do update set public = false, file_size_limit = 31457280, allowed_mime_types = array['application/pdf'];

drop policy if exists monthly_report_files_select on storage.objects;
create policy monthly_report_files_select on storage.objects for select to authenticated using (
  bucket_id = 'monthly-report-files' and (select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role));
drop policy if exists monthly_report_files_insert on storage.objects;
create policy monthly_report_files_insert on storage.objects for insert to authenticated with check (
  bucket_id = 'monthly-report-files' and split_part(name, '/', 1) ~ '^\d{4}-(0[1-9]|1[0-2])$'
  and (select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role));
drop policy if exists monthly_report_files_delete on storage.objects;
create policy monthly_report_files_delete on storage.objects for delete to authenticated using (
  bucket_id = 'monthly-report-files' and (select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role));

-- 4) 알림 종류 추가. 지금 허용된 종류 + 이미 쓰인 종류를 모두 남기고 monthly_report_due를 더한다
--    (다른 마이그레이션이 종류를 더했어도 지우지 않도록).
do $do$
declare kinds text[];
begin
  select array_agg(distinct k) into kinds from (
    select unnest(array['email_sent','email_received','settlement_due','weekly_upload_done','weekly_upload_skipped','weekly_upload_reminder',
      'outreach_due','outreach_full','outreach_reply','outreach_auto','account_withdrawn','account_rejoined','monthly_report_due']) as k
    union select distinct kind from public.notifications
    union select (regexp_matches(pg_get_constraintdef(c.oid), '''([a-z_]+)''', 'g'))[1]
      from pg_constraint c where c.conname = 'notifications_kind_check' and c.conrelid = 'public.notifications'::regclass
  ) s;
  alter table public.notifications drop constraint if exists notifications_kind_check;
  execute 'alter table public.notifications add constraint notifications_kind_check check (kind = any (array['
    || (select string_agg(quote_literal(k), ',' order by k) from unnest(kinds) k) || ']))';
end $do$;

-- 5) 안 보냈을 때 알림. 지난달을 'sent'로 보낸 기록이 없고 오늘(한국 시간)이 알림 날짜 이후면
--    알림 날짜에 한 번, 5일 뒤 한 번 더 관리자 전원에게 알린다.
create or replace function public.monthly_report_reminders() returns integer
language plpgsql security definer set search_path = pg_catalog, public, private as $$
declare
  today date := (now() at time zone 'Asia/Seoul')::date;
  prev text := to_char((date_trunc('month', today) - interval '1 month')::date, 'YYYY-MM');
  due integer := coalesce((select due_day from public.monthly_report_settings where id = 1), 5);
  label text := extract(year from (date_trunc('month', today) - interval '1 month'))::int || '년 ' || extract(month from (date_trunc('month', today) - interval '1 month'))::int || '월';
  made integer := 0;
begin
  -- 로그인한 사람이 부르면 관리자만. 예약 작업(로그인 없음, postgres)은 그대로 진행.
  if (select auth.uid()) is not null and coalesce((select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role), false) = false then
    return 0;
  end if;
  if extract(day from today) < due then return 0; end if;
  if exists (select 1 from public.monthly_report_mails where month = prev and status = 'sent') then return 0; end if;
  perform private.notify_admins('monthly_report_due', label || ' 보고서를 농금원에 아직 안 보냈어요',
    '보고·정산 > 월간 보고서 발송에서 기업진단·컨설팅 보고서 ZIP을 확인하고 보내 주세요(매달 ' || due || '일까지).',
    'monthly-report:' || prev || ':due');
  made := made + 1;
  if extract(day from today) >= due + 5 then
    perform private.notify_admins('monthly_report_due', label || ' 보고서 발송이 늦어지고 있어요',
      '알림 날짜(' || due || '일)에서 5일이 지났습니다. 월간 보고서 발송 화면을 확인해 주세요.',
      'monthly-report:' || prev || ':late');
    made := made + 1;
  end if;
  return made;
end $$;
revoke all on function public.monthly_report_reminders() from public, anon;
grant execute on function public.monthly_report_reminders() to authenticated;

do $do$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'monthly-report-reminder';
    -- 매일 09:05 (한국 시간) = 00:05 UTC
    perform cron.schedule('monthly-report-reminder', '5 0 * * *', 'select public.monthly_report_reminders()');
  end if;
end $do$;

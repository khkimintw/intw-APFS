-- 주간 엑셀 업로드 상태: 업로드 완료·이번 주 건너뛰기·미업로드 알림.
-- 보고 주간은 토요일~금요일(한국 시간). 알림은 인트윈 관리자(소유자·관리자, 활성·승인) 전원에게 간다.

alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('email_sent','email_received','settlement_due','weekly_upload_done','weekly_upload_skipped','weekly_upload_reminder'));

create table if not exists public.weekly_upload_skips (
  week_start date primary key,
  skipped_by uuid references public.profiles(id) on delete set null,
  reason text not null default '' check (char_length(reason) <= 200),
  created_at timestamptz not null default now()
);
alter table public.weekly_upload_skips enable row level security;
revoke all on public.weekly_upload_skips from public, anon, authenticated;
grant select on public.weekly_upload_skips to authenticated;
drop policy if exists weekly_upload_skips_admin_read on public.weekly_upload_skips;
create policy weekly_upload_skips_admin_read on public.weekly_upload_skips for select to authenticated
  using ((select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role));

-- 한국 시간 기준 이번 보고 주(토~금)
create or replace function private.reporting_week(p_day date default (now() at time zone 'Asia/Seoul')::date)
returns table(week_start date, week_end date) language sql stable set search_path = pg_catalog
as $fn$ select (p_day + ((5 - extract(dow from p_day)::int + 7) % 7) - 6)::date, (p_day + ((5 - extract(dow from p_day)::int + 7) % 7))::date $fn$;
revoke all on function private.reporting_week(date) from public, anon, authenticated;

create or replace function private.notify_admins(p_kind text, p_title text, p_body text, p_dedupe text)
returns void language plpgsql security definer set search_path = pg_catalog, public, private
as $fn$
begin
  insert into public.notifications(user_id, kind, title, body, dedupe_key)
  select p.id, p_kind, left(p_title, 120), left(coalesce(p_body, ''), 240), p_dedupe
    from public.profiles p
   where p.active and p.approved and p.role in ('host'::public.app_role, 'admin'::public.app_role)
  on conflict (user_id, dedupe_key) do nothing;
end
$fn$;
revoke all on function private.notify_admins(text, text, text, text) from public, anon, authenticated;

-- 업로드(신규 또는 중복 확인이 1건 이상)되면 관리자 전원에게 완료 알림
create or replace function private.notify_weekly_upload_done()
returns trigger language plpgsql security definer set search_path = pg_catalog, public, private
as $fn$
declare who text; wk date;
begin
  if new.undone_at is not null or coalesce(new.inserted_count, 0) + coalesce(new.duplicate_count, 0) = 0 then return new; end if;
  select display_name into who from public.profiles where id = new.actor_id;
  select week_start into wk from private.reporting_week((new.created_at at time zone 'Asia/Seoul')::date);
  perform private.notify_admins('weekly_upload_done', '이번 주 엑셀 업로드 완료',
    coalesce(who, '관리자') || '님이 ' || coalesce(nullif(new.source_filename, ''), '엑셀') || '을 올렸어요 · 신규 ' || coalesce(new.inserted_count, 0) || '곳 · 중복 ' || coalesce(new.duplicate_count, 0) || '곳',
    'weekly-upload:' || wk || ':done:' || new.id);
  return new;
end
$fn$;
revoke all on function private.notify_weekly_upload_done() from public, anon, authenticated;
drop trigger if exists weekly_upload_done_notifications on public.company_import_batches;
create trigger weekly_upload_done_notifications
after insert or update of inserted_count, duplicate_count on public.company_import_batches
for each row execute function private.notify_weekly_upload_done();

-- 이번 주 상태(관리자가 화면을 열 때 호출). 수·목·금에 아직 안 올렸고 건너뛰지도 않았으면 하루 한 번 알림을 만든다.
create or replace function public.weekly_upload_status()
returns jsonb language plpgsql security definer set search_path = pg_catalog, public, private
as $fn$
declare
  today date := (now() at time zone 'Asia/Seoul')::date;
  ws date; we date; done_at timestamptz; skip record; manual int; dow int := extract(dow from today)::int;
begin
  if (select private.current_app_role()) is null or (select private.current_app_role()) not in ('host'::public.app_role, 'admin'::public.app_role) then
    raise exception '관리자만 확인할 수 있습니다.' using errcode = '42501';
  end if;
  select week_start, week_end into ws, we from private.reporting_week(today);
  select max(b.created_at) into done_at from public.company_import_batches b
   where b.undone_at is null and coalesce(b.inserted_count, 0) + coalesce(b.duplicate_count, 0) > 0
     and (b.created_at at time zone 'Asia/Seoul')::date between ws and we;
  select s.*, p.display_name as by_name into skip from public.weekly_upload_skips s left join public.profiles p on p.id = s.skipped_by where s.week_start = ws;
  select count(*) into manual from public.companies c
   where c.source_row_number is null and (c.created_at at time zone 'Asia/Seoul')::date between ws and we;
  if done_at is null and skip.week_start is null and dow in (3, 4, 5) then
    perform private.notify_admins('weekly_upload_reminder', '이번 주 엑셀을 아직 안 올렸어요',
      case when dow = 5 then '오늘(금)이 이번 주 마지막 날이에요. ' else '' end || '엑셀 업로드에서 올리거나, 기업 목록에서 직접 등록했다면 ''이번 주 건너뛰기''를 눌러 주세요.',
      'weekly-upload:' || ws || ':remind:' || today);
  end if;
  return jsonb_build_object('week_start', ws, 'week_end', we, 'uploaded_at', done_at, 'manual_count', manual,
    'skipped', skip.week_start is not null, 'skip_reason', skip.reason, 'skipped_by', skip.by_name, 'skipped_at', skip.created_at);
end
$fn$;
revoke all on function public.weekly_upload_status() from public, anon;
grant execute on function public.weekly_upload_status() to authenticated;

create or replace function public.skip_weekly_upload(p_reason text)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public, private
as $fn$
declare ws date; who text; reason text := left(btrim(coalesce(p_reason, '')), 200);
begin
  if (select private.current_app_role()) is null or (select private.current_app_role()) not in ('host'::public.app_role, 'admin'::public.app_role) then
    raise exception '관리자만 건너뛸 수 있습니다.' using errcode = '42501';
  end if;
  select week_start into ws from private.reporting_week();
  insert into public.weekly_upload_skips(week_start, skipped_by, reason) values (ws, auth.uid(), reason)
  on conflict (week_start) do update set skipped_by = excluded.skipped_by, reason = excluded.reason, created_at = now();
  select display_name into who from public.profiles where id = auth.uid();
  perform private.notify_admins('weekly_upload_skipped', '이번 주 엑셀 업로드는 건너뛰어요',
    coalesce(who, '관리자') || '님이 건너뛰기로 했어요' || case when reason <> '' then ' · ' || reason else '' end,
    'weekly-upload:' || ws || ':skip:' || extract(epoch from now())::bigint);
  return public.weekly_upload_status();
end
$fn$;
revoke all on function public.skip_weekly_upload(text) from public, anon;
grant execute on function public.skip_weekly_upload(text) to authenticated;

create or replace function public.unskip_weekly_upload()
returns jsonb language plpgsql security definer set search_path = pg_catalog, public, private
as $fn$
begin
  if (select private.current_app_role()) is null or (select private.current_app_role()) not in ('host'::public.app_role, 'admin'::public.app_role) then
    raise exception '관리자만 되돌릴 수 있습니다.' using errcode = '42501';
  end if;
  delete from public.weekly_upload_skips where week_start = (select week_start from private.reporting_week());
  return public.weekly_upload_status();
end
$fn$;
revoke all on function public.unskip_weekly_upload() from public, anon;
grant execute on function public.unskip_weekly_upload() to authenticated;

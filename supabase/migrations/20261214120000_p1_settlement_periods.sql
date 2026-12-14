-- 분기 정산: 분기별 정산 마감일, 컨설턴트별 정산 제출·확인, 마감 전 앱 안 알림.
-- * settlement_periods: 2027년 1분기 … 처럼 분기마다 한 줄. 마감일 기본값은 분기 마지막 날(4분기 → 12월 31일).
--   관리자와 컨설턴트 모두 바꿀 수 있고(화면에서 '정말 변경하시겠습니까?' 확인), 바뀐 내용은 활동 기록에 남는다.
-- * settlement_submissions: (분기, 컨설턴트 명단) 한 줄. 컨설턴트가 '제출', 관리자가 '확인'.
-- * private.settlement_reminders(): 로그인한 컨설턴트 본인에게만 마감 14일·7일·1일 전, 지난 뒤 알림을 한 번씩 만든다(메일 발송 없음).

create table if not exists public.settlement_periods (
  id uuid primary key default gen_random_uuid(),
  year integer not null check (year between 2020 and 2100),
  quarter integer not null check (quarter between 1 and 4),
  due_on date not null,
  note text check (note is null or char_length(note) <= 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null,
  unique (year, quarter)
);

create table if not exists public.settlement_submissions (
  id uuid primary key default gen_random_uuid(),
  period_id uuid not null references public.settlement_periods(id) on delete cascade,
  consultant_id uuid not null references public.consultants(id) on delete cascade,
  status text not null default '제출' check (status in ('제출','확인')),
  submitted_at timestamptz,
  submitted_by uuid references public.profiles(id) on delete set null,
  confirmed_at timestamptz,
  confirmed_by uuid references public.profiles(id) on delete set null,
  note text check (note is null or char_length(note) <= 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (period_id, consultant_id)
);
create index if not exists settlement_submissions_consultant_idx on public.settlement_submissions (consultant_id);

-- 2026년 1분기 ~ 2028년 4분기. 마감일 = 분기 마지막 날.
insert into public.settlement_periods (year, quarter, due_on)
select y, q, (make_date(y, q * 3, 1) + interval '1 month - 1 day')::date
  from generate_series(2026, 2028) y, generate_series(1, 4) q
on conflict (year, quarter) do nothing;

-- 작성자·시각은 서버가 아닌 DB가 채운다.
create or replace function private.settlement_touch() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.updated_at := now();
  if tg_table_name = 'settlement_periods' then
    new.updated_by := (select auth.uid());
  elsif tg_op = 'INSERT' or new.status is distinct from old.status then
    if new.status = '제출' then
      new.submitted_at := now(); new.submitted_by := (select auth.uid()); new.confirmed_at := null; new.confirmed_by := null;
    else
      new.confirmed_at := now(); new.confirmed_by := (select auth.uid());
      if new.submitted_at is null then new.submitted_at := now(); end if;
    end if;
  end if;
  return new;
end $$;
revoke all on function private.settlement_touch() from public, anon, authenticated;
drop trigger if exists settlement_periods_touch on public.settlement_periods;
create trigger settlement_periods_touch before update on public.settlement_periods for each row execute function private.settlement_touch();
drop trigger if exists settlement_submissions_touch on public.settlement_submissions;
create trigger settlement_submissions_touch before insert or update on public.settlement_submissions for each row execute function private.settlement_touch();

-- 활동 기록(변경 전/후)
drop trigger if exists activity_log_trg on public.settlement_periods;
create trigger activity_log_trg after insert or update or delete on public.settlement_periods for each row execute function private.log_activity();
drop trigger if exists activity_log_trg on public.settlement_submissions;
create trigger activity_log_trg after insert or update or delete on public.settlement_submissions for each row execute function private.log_activity();

-- 권한: 승인된 계정은 분기 목록을 읽는다. 마감일은 관리자·컨설턴트가 바꾼다(분기 추가·삭제는 관리자만).
alter table public.settlement_periods enable row level security;
alter table public.settlement_submissions enable row level security;
revoke all on public.settlement_periods, public.settlement_submissions from public, anon, authenticated;
grant select, insert, delete on public.settlement_periods to authenticated;
grant update (due_on, note) on public.settlement_periods to authenticated;
grant select, insert, delete on public.settlement_submissions to authenticated;
grant update (status, note) on public.settlement_submissions to authenticated;

create policy settlement_periods_read on public.settlement_periods for select to authenticated
  using ((select private.current_app_role()) in ('host','admin')
    or exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.active and p.approved and p.user_kind = 'consultant'));
create policy settlement_periods_admin_insert on public.settlement_periods for insert to authenticated
  with check ((select private.current_app_role()) in ('host','admin'));
create policy settlement_periods_admin_delete on public.settlement_periods for delete to authenticated
  using ((select private.current_app_role()) in ('host','admin'));
create policy settlement_periods_due_update on public.settlement_periods for update to authenticated
  using ((select private.current_app_role()) in ('host','admin')
    or exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.active and p.approved and p.user_kind = 'consultant'))
  with check (true);

-- 제출 기록: 관리자는 모두, 컨설턴트는 본인(명단에 연결된 계정) 것만. 컨설턴트는 '확인'으로 바꿀 수 없다.
create policy settlement_submissions_read on public.settlement_submissions for select to authenticated
  using ((select private.current_app_role()) in ('host','admin')
    or consultant_id in (select c.id from public.consultants c where c.profile_id = (select auth.uid())));
create policy settlement_submissions_insert on public.settlement_submissions for insert to authenticated
  with check ((select private.current_app_role()) in ('host','admin')
    or (status = '제출' and consultant_id in (select c.id from public.consultants c where c.profile_id = (select auth.uid()))));
create policy settlement_submissions_update on public.settlement_submissions for update to authenticated
  using ((select private.current_app_role()) in ('host','admin')
    or (status = '제출' and consultant_id in (select c.id from public.consultants c where c.profile_id = (select auth.uid()))))
  with check ((select private.current_app_role()) in ('host','admin')
    or (status = '제출' and consultant_id in (select c.id from public.consultants c where c.profile_id = (select auth.uid()))));
create policy settlement_submissions_delete on public.settlement_submissions for delete to authenticated
  using ((select private.current_app_role()) in ('host','admin')
    or (status = '제출' and consultant_id in (select c.id from public.consultants c where c.profile_id = (select auth.uid()))));

-- 앱 안 알림: 정산 알림 종류 추가
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('email_sent','email_received','settlement_due','weekly_upload_done','weekly_upload_skipped','weekly_upload_reminder'));

-- 로그인한 컨설턴트 본인에게만, 마감이 다가온(또는 지난) 미제출 분기의 알림을 만든다. 같은 단계 알림은 한 번만.
-- 그 분기에 맡은 경영체의 회차가 있어야 정산 대상이다. 반환: 새로 만든 알림 수.
create or replace function public.settlement_reminders() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  roster uuid;
  today date := (now() at time zone 'Asia/Seoul')::date;
  p public.settlement_periods;
  left_days integer; stage text; title text; made integer := 0; n integer;
begin
  if me is null then return 0; end if;
  select c.id into roster from public.consultants c
    join public.profiles pr on pr.id = c.profile_id
   where c.profile_id = me and pr.active and pr.approved limit 1;
  if roster is null then return 0; end if;
  for p in select * from public.settlement_periods
            where due_on between today - 30 and today + 14 order by due_on loop
    if exists (select 1 from public.settlement_submissions s where s.period_id = p.id and s.consultant_id = roster) then continue; end if;
    if not exists (
      select 1 from public.consultation_sessions cs join public.companies co on co.id = cs.company_id
       where co.consultant_id = roster
         and cs.scheduled_on between make_date(p.year, p.quarter * 3 - 2, 1) and (make_date(p.year, p.quarter * 3, 1) + interval '1 month - 1 day')::date
    ) then continue; end if;
    left_days := p.due_on - today;
    stage := case when left_days < 0 then 'overdue' when left_days <= 1 then 'd1' when left_days <= 7 then 'd7' else 'd14' end;
    title := p.year || '년 ' || p.quarter || '분기 정산 ' || case when left_days < 0 then '마감이 지났습니다' when left_days = 0 then '마감 오늘' else '마감 D-' || left_days end;
    insert into public.notifications (user_id, kind, title, body, dedupe_key)
    values (me, 'settlement_due', title,
            '정산 마감일: ' || to_char(p.due_on, 'YYYY-MM-DD') || '. 보고·정산 내역을 확인하고 정산 제출을 표시해 주세요.',
            'settlement:' || p.id || ':' || stage)
    on conflict (user_id, dedupe_key) do nothing;
    get diagnostics n = row_count; made := made + n;
  end loop;
  return made;
end $$;
revoke all on function public.settlement_reminders() from public, anon;
grant execute on function public.settlement_reminders() to authenticated;

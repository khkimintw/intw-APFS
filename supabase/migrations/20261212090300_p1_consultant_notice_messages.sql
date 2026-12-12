-- 배정 완료 → 담당 컨설턴트 안내 메일 기록. 컨설턴트(명단)당 한 통씩, 그때 적어 보낸 경영체 목록(company_ids)을 남긴다.
-- 2단계 "배정 안내 메일" 화면이 이 기록으로 컨설턴트별 발송/미발송/추가 배정을 보여 준다.
-- 경영체 안내 메일(company_email_messages)과 같은 규칙: 관리자만 읽고 쓰며, 본인이 만든 행만 상태를 바꾼다.
-- 여러 번 실행해도 안전하다. 적용 순서: 20261204140000_p1_consultant_roster.sql 뒤.

create table if not exists public.consultant_notice_messages (
  id uuid primary key default gen_random_uuid(),
  consultant_id uuid not null references public.consultants(id) on delete cascade,
  actor_id uuid references public.profiles(id) on delete set null,
  recipient text not null check (char_length(recipient) <= 240),
  subject text not null check (char_length(subject) between 1 and 300),
  body text not null check (char_length(body) between 1 and 8000),
  company_ids uuid[] not null default '{}' check (cardinality(company_ids) <= 500),
  provider_email_id text,
  status text not null default 'pending' check (status in ('pending','sent','failed')),
  error_message text check (error_message is null or char_length(error_message) <= 300),
  sent_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists consultant_notice_messages_consultant_created_idx
  on public.consultant_notice_messages(consultant_id, created_at desc);

alter table public.consultant_notice_messages enable row level security;
revoke all on public.consultant_notice_messages from public, anon, authenticated;
grant select, insert on public.consultant_notice_messages to authenticated;
-- 보낸 뒤 바꿀 수 있는 것은 발송 결과뿐(받는 사람·본문·경영체 목록은 고칠 수 없다).
grant update (status, provider_email_id, error_message, sent_at) on public.consultant_notice_messages to authenticated;
-- 컨설턴트당 '보내는 중' 기록은 1건만: 동시에 눌러도 메일이 두 번 나가지 않게.
create unique index if not exists consultant_notice_messages_one_pending
  on public.consultant_notice_messages(consultant_id) where status = 'pending';

drop policy if exists consultant_notice_messages_admin_read on public.consultant_notice_messages;
create policy consultant_notice_messages_admin_read
  on public.consultant_notice_messages for select to authenticated
  using ((select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role));

drop policy if exists consultant_notice_messages_admin_insert on public.consultant_notice_messages;
create policy consultant_notice_messages_admin_insert
  on public.consultant_notice_messages for insert to authenticated
  with check (
    actor_id = (select auth.uid())
    and (select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role)
  );

drop policy if exists consultant_notice_messages_admin_update on public.consultant_notice_messages;
create policy consultant_notice_messages_admin_update
  on public.consultant_notice_messages for update to authenticated
  using (
    actor_id = (select auth.uid())
    and (select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role)
  )
  with check (
    actor_id = (select auth.uid())
    and (select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role)
  );

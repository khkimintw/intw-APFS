-- IR 회차별 안내 메일(AC/VC 모집·확정, 경영체 확정·전체 안내).
-- 자동 발송은 하지 않는다: 일정에 맞춰 화면에 알림만 띄우고, 담당자가 들어가 받는 사람·첨부를 확인한 뒤 직접 보낸다.
-- 모두 관리자(host/admin)만 읽고 쓴다. 첨부 파일은 비공개 버킷 outreach-files: {campaign id}/{파일}
-- 여러 번 실행해도 안전하다. 적용 순서: 20261201100000_p1_ir_rounds.sql 뒤.

-- AC/VC 심사역 명단(예전 엑셀 'AC/VC 리스트', '가은엑셀').
create table if not exists public.investor_contacts (
  id uuid primary key default gen_random_uuid(),
  org text check (org is null or char_length(org) <= 200),
  name text not null check (char_length(name) between 1 and 100),
  title text check (title is null or char_length(title) <= 100),
  email text not null check (char_length(email) between 3 and 240),
  phone text check (phone is null or char_length(phone) <= 40),
  recent_participant boolean not null default false,
  last_year integer check (last_year is null or last_year between 2000 and 2100),
  note text check (note is null or char_length(note) <= 1000),
  active boolean not null default true,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists investor_contacts_email_key on public.investor_contacts (lower(btrim(email)));

-- IR 회차(발표 일정) 하나에 캠페인 하나: 행사 정보, 단계별 문안·기본 첨부, 완료 표시.
create table if not exists public.outreach_campaigns (
  id uuid primary key default gen_random_uuid(),
  ir_event_id uuid not null unique references public.ir_events(id) on delete cascade,
  settings jsonb not null default '{}'::jsonb,
  templates jsonb not null default '{}'::jsonb,
  done jsonb not null default '{}'::jsonb,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 회차별 AC/VC 회신 상태: 참여 희망(applied) / 확정(confirmed) / 불참(declined).
create table if not exists public.outreach_participants (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.outreach_campaigns(id) on delete cascade,
  contact_id uuid not null references public.investor_contacts(id) on delete cascade,
  status text not null check (status in ('applied','confirmed','declined')),
  note text check (note is null or char_length(note) <= 500),
  updated_by uuid references public.profiles(id) on delete set null default auth.uid(),
  updated_at timestamptz not null default now(),
  unique (campaign_id, contact_id)
);

-- 보낸 메일 기록(받는 사람 1명당 1행). 받는 사람마다 첨부가 다를 수 있어 첨부 목록을 함께 남긴다.
create table if not exists public.outreach_messages (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.outreach_campaigns(id) on delete cascade,
  step text not null check (char_length(step) <= 40),
  contact_id uuid references public.investor_contacts(id) on delete set null,
  company_id uuid references public.companies(id) on delete set null,
  recipient text not null check (char_length(recipient) <= 240),
  subject text not null check (char_length(subject) between 1 and 300),
  body text not null check (char_length(body) between 1 and 12000),
  attachments jsonb not null default '[]'::jsonb,
  actor_id uuid references public.profiles(id) on delete set null,
  provider_email_id text,
  status text not null default 'pending' check (status in ('pending','sent','failed')),
  error_message text check (error_message is null or char_length(error_message) <= 300),
  sent_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists outreach_messages_campaign_idx on public.outreach_messages (campaign_id, created_at desc);
-- 같은 사람·같은 단계의 '보내는 중' 기록은 1건만: 두 창에서 동시에 눌러도 한 통만 나간다.
create unique index if not exists outreach_messages_one_pending
  on public.outreach_messages (campaign_id, step, coalesce(contact_id, company_id)) where status = 'pending';

alter table public.investor_contacts enable row level security;
alter table public.outreach_campaigns enable row level security;
alter table public.outreach_participants enable row level security;
alter table public.outreach_messages enable row level security;
revoke all on public.investor_contacts, public.outreach_campaigns, public.outreach_participants, public.outreach_messages from public, anon, authenticated;
grant select, insert, update, delete on public.investor_contacts, public.outreach_campaigns, public.outreach_participants to authenticated;
grant select, insert on public.outreach_messages to authenticated;
-- 보낸 뒤 바꿀 수 있는 것은 발송 결과뿐.
grant update (status, provider_email_id, error_message, sent_at) on public.outreach_messages to authenticated;

drop policy if exists investor_contacts_admin on public.investor_contacts;
create policy investor_contacts_admin on public.investor_contacts for all to authenticated
  using ((select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role))
  with check ((select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role));
drop policy if exists outreach_campaigns_admin on public.outreach_campaigns;
create policy outreach_campaigns_admin on public.outreach_campaigns for all to authenticated
  using ((select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role))
  with check ((select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role));
drop policy if exists outreach_participants_admin on public.outreach_participants;
create policy outreach_participants_admin on public.outreach_participants for all to authenticated
  using ((select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role))
  with check ((select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role));
drop policy if exists outreach_messages_admin_read on public.outreach_messages;
create policy outreach_messages_admin_read on public.outreach_messages for select to authenticated
  using ((select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role));
drop policy if exists outreach_messages_admin_insert on public.outreach_messages;
create policy outreach_messages_admin_insert on public.outreach_messages for insert to authenticated
  with check (actor_id = (select auth.uid()) and (select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role));
drop policy if exists outreach_messages_admin_update on public.outreach_messages;
create policy outreach_messages_admin_update on public.outreach_messages for update to authenticated
  using (actor_id = (select auth.uid()) and (select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role))
  with check (actor_id = (select auth.uid()) and (select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role));

insert into storage.buckets (id, name, public, file_size_limit)
values ('outreach-files', 'outreach-files', false, 15728640)
on conflict (id) do update set public = false, file_size_limit = 15728640;

drop policy if exists outreach_files_obj_admin on storage.objects;
create policy outreach_files_obj_admin on storage.objects for all to authenticated
  using (bucket_id = 'outreach-files' and (select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role))
  with check (bucket_id = 'outreach-files' and (select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role));

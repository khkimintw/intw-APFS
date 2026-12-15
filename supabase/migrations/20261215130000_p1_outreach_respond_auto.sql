-- AC/VC 모집: 메일 속 응답 버튼(참석 가능/어려움) + 선착순 자동 확정(애매하면 사람 확인) + 모집 메일 자동 발송(예약 실행).
-- 받는 분은 로그인하지 않는다: 사람마다 다른 응답 링크(토큰)로만 자기 응답을 남길 수 있다.

-- 1) 응답 기록
alter table public.outreach_participants
  add column if not exists source text not null default 'manual',
  add column if not exists responded_at timestamptz,
  add column if not exists needs_review boolean not null default false;
alter table public.outreach_participants drop constraint if exists outreach_participants_source_check;
alter table public.outreach_participants add constraint outreach_participants_source_check check (source in ('manual','button','auto'));

create table if not exists public.outreach_tokens (
  token text primary key check (token ~ '^[a-f0-9]{40}$'),
  campaign_id uuid not null references public.outreach_campaigns(id) on delete cascade,
  contact_id uuid not null references public.investor_contacts(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (campaign_id, contact_id)
);
alter table public.outreach_tokens enable row level security;
revoke all on public.outreach_tokens from anon, authenticated;
-- 정책 없음: 아래 함수들만 읽고 쓴다.

alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind = any (array[
  'email_sent','email_received','settlement_due','weekly_upload_done','weekly_upload_skipped','weekly_upload_reminder',
  'outreach_due','outreach_full','outreach_reply','outreach_auto']));

create or replace function private.norm_org(p text) returns text language sql immutable set search_path = ''
as $$ select lower(regexp_replace(coalesce(p, ''), '\(주\)|㈜|주식회사|유한회사|\s+', '', 'g')) $$;

create or replace function private.outreach_token_for(p_campaign uuid, p_contact uuid) returns text
language plpgsql security definer set search_path = pg_catalog, public, private
as $fn$
declare t text;
begin
  insert into public.outreach_tokens(token, campaign_id, contact_id)
  values (encode(extensions.gen_random_bytes(20), 'hex'), p_campaign, p_contact)
  on conflict (campaign_id, contact_id) do nothing;
  select token into t from public.outreach_tokens where campaign_id = p_campaign and contact_id = p_contact;
  return t;
end $fn$;
revoke all on function private.outreach_token_for(uuid, uuid) from public, anon, authenticated;

-- 관리자가 직접 보낼 때 받는 분의 응답 링크
create or replace function public.outreach_token(p_campaign uuid, p_contact uuid) returns text
language plpgsql security definer set search_path = pg_catalog, public, private
as $fn$
begin
  if (select private.current_app_role()) is null or (select private.current_app_role()) not in ('host','admin') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  return private.outreach_token_for(p_campaign, p_contact);
end $fn$;
revoke all on function public.outreach_token(uuid, uuid) from public, anon;
grant execute on function public.outreach_token(uuid, uuid) to authenticated;

-- 2) 응답 페이지에 보여 줄 정보(그 토큰의 주인 것만)
create or replace function public.outreach_response_info(p_token text) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public, private
as $fn$
declare r record;
begin
  if coalesce(p_token, '') !~ '^[a-f0-9]{40}$' then return null; end if;
  select c.name, c.org, c.title, camp.settings, e.id as event_id, e.round_number, e.starts_at, p.status, p.responded_at
    into r
    from public.outreach_tokens t
    join public.investor_contacts c on c.id = t.contact_id
    join public.outreach_campaigns camp on camp.id = t.campaign_id
    join public.ir_events e on e.id = camp.ir_event_id
    left join public.outreach_participants p on p.campaign_id = t.campaign_id and p.contact_id = t.contact_id
   where t.token = p_token;
  if not found then return null; end if;
  return jsonb_build_object('name', r.name, 'org', r.org, 'title', r.title,
    'settings', jsonb_build_object('title', r.settings->>'title', 'time', r.settings->>'time', 'place', r.settings->>'place', 'reply_to', r.settings->>'reply_to'),
    'event', jsonb_build_object('id', r.event_id, 'round_number', r.round_number, 'starts_at', r.starts_at, 'kind', 'presentation'),
    'status', r.status, 'responded_at', r.responded_at,
    'closed', (r.starts_at at time zone 'Asia/Seoul')::date < (now() at time zone 'Asia/Seoul')::date);
end $fn$;
revoke all on function public.outreach_response_info(text) from public;
grant execute on function public.outreach_response_info(text) to anon, authenticated;

-- 3) 응답 남기기. 자동 확정이 켜져 있으면 선착순·운용사당 1명·정원까지 확정하고, 애매하면 '확인 필요'로 사람에게 넘긴다.
create or replace function public.outreach_respond(p_token text, p_answer text) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, private
as $fn$
declare
  t record; camp record; ev record; c record; cur record;
  quota int; auto boolean; confirmed_n int; taken text;
  new_status text; reason text := null; review boolean := false; src text := 'button';
  round_label text; head text;
begin
  if p_answer not in ('yes', 'no') then raise exception 'BAD_ANSWER' using errcode = '22023'; end if;
  if coalesce(p_token, '') !~ '^[a-f0-9]{40}$' then raise exception 'NOT_FOUND' using errcode = 'P0002'; end if;
  select * into t from public.outreach_tokens where token = p_token;
  if not found then raise exception 'NOT_FOUND' using errcode = 'P0002'; end if;
  -- 같은 회차 응답은 한 번에 하나씩(선착순이 정확하도록)
  select * into camp from public.outreach_campaigns where id = t.campaign_id for update;
  select * into ev from public.ir_events where id = camp.ir_event_id;
  if (ev.starts_at at time zone 'Asia/Seoul')::date < (now() at time zone 'Asia/Seoul')::date then
    raise exception 'CLOSED' using errcode = '22023';
  end if;
  select id, name, org into c from public.investor_contacts where id = t.contact_id;
  select status into cur from public.outreach_participants where campaign_id = t.campaign_id and contact_id = t.contact_id;
  quota := greatest(1, coalesce(nullif(camp.settings->>'quota', '')::int, 10));
  auto := coalesce(camp.settings->>'auto_confirm', '') in ('on', 'true');

  if p_answer = 'no' then
    if cur.status = 'declined' then return jsonb_build_object('status', 'declined', 'changed', false); end if;
    new_status := 'declined';
    if cur.status = 'confirmed' then review := true; reason := '확정됐던 분이 참석 어려움으로 바꿨어요'; end if;
  else
    if cur.status in ('confirmed', 'applied') then return jsonb_build_object('status', cur.status, 'changed', false); end if;
    select count(*) into confirmed_n from public.outreach_participants where campaign_id = t.campaign_id and status = 'confirmed';
    select ic.name into taken
      from public.outreach_participants p join public.investor_contacts ic on ic.id = p.contact_id
     where p.campaign_id = t.campaign_id and p.contact_id <> t.contact_id and p.status in ('confirmed', 'applied')
       and private.norm_org(ic.org) <> '' and private.norm_org(ic.org) = private.norm_org(c.org)
     order by (p.status = 'confirmed') desc limit 1;
    new_status := 'applied';
    if not auto then null;
    elsif private.norm_org(c.org) = '' then review := true; reason := '운용사 정보가 없어 자동 확정하지 않았어요';
    elsif taken is not null then review := true; reason := '같은 운용사에서 ' || taken || '님이 먼저 응답했어요';
    elsif confirmed_n >= quota then review := true; reason := '정원(' || quota || '명)이 이미 찼어요';
    elsif cur.status = 'declined' then review := true; reason := '불참이라고 했다가 참석 가능으로 바꿨어요';
    else new_status := 'confirmed'; src := 'auto';
    end if;
  end if;

  insert into public.outreach_participants(campaign_id, contact_id, status, note, updated_by, updated_at, source, responded_at, needs_review)
  values (t.campaign_id, t.contact_id, new_status, reason, null, now(), src, now(), review)
  on conflict (campaign_id, contact_id) do update
    set status = excluded.status, note = excluded.note, updated_by = null, updated_at = now(),
        source = excluded.source, responded_at = now(), needs_review = excluded.needs_review;

  round_label := coalesce(ev.round_number || '회차', 'IR');
  select count(*) into confirmed_n from public.outreach_participants where campaign_id = t.campaign_id and status = 'confirmed';
  head := round_label || ' ' || c.name || coalesce('(' || nullif(c.org, '') || ')', '') || ' ';
  perform private.notify_admins('outreach_reply',
    head || case when p_answer = 'no' then '참석 어려움' when new_status = 'confirmed' then '참석 가능 → 자동 확정' when review then '참석 가능 · 확인 필요' else '참석 가능' end,
    coalesce(reason || ' · ', '') || '확정 ' || confirmed_n || '/' || quota || '명',
    'outreach:reply:' || t.campaign_id || ':' || t.contact_id || ':' || p_answer || ':' || floor(extract(epoch from clock_timestamp()) * 1000)::bigint);
  if new_status = 'confirmed' and confirmed_n >= quota then
    perform private.notify_admins('outreach_full', round_label || ' AC/VC 확정 ' || confirmed_n || '명, 정원이 찼어요',
      '확정 메일을 보내 주세요.', 'outreach:' || ev.id || ':full:' || confirmed_n);
  end if;
  return jsonb_build_object('status', new_status, 'changed', true, 'review', review);
end $fn$;
revoke all on function public.outreach_respond(text, text) from public;
grant execute on function public.outreach_respond(text, text) to anon, authenticated;

-- 4) 예약 실행(모집 메일 자동 발송·알림). 사이트 서버가 이 비밀값으로만 부를 수 있다.
create table if not exists private.app_secrets (name text primary key, value text not null);
insert into private.app_secrets(name, value) values ('outreach_cron', encode(extensions.gen_random_bytes(32), 'hex')) on conflict (name) do nothing;
create table if not exists private.cron_state (name text primary key, last_call_at timestamptz, last_ok_at timestamptz);
insert into private.cron_state(name) values ('outreach') on conflict (name) do nothing;
revoke all on private.app_secrets, private.cron_state from public, anon, authenticated;

create or replace function private.check_cron(p_secret text) returns void language plpgsql stable security definer set search_path = pg_catalog, private
as $fn$
begin
  if p_secret is null or not exists (select 1 from private.app_secrets where name = 'outreach_cron' and value = p_secret) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
end $fn$;
revoke all on function private.check_cron(text) from public, anon, authenticated;

create or replace function public.outreach_cron_context(p_secret text) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public, private
as $fn$
begin
  perform private.check_cron(p_secret);
  return jsonb_build_object(
    'settings', (select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) from public.app_settings),
    'contacts', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'org', org, 'name', name, 'title', title, 'email', email, 'recent_participant', recent_participant, 'last_year', last_year, 'active', active)), '[]'::jsonb) from public.investor_contacts),
    'items', (select coalesce(jsonb_agg(jsonb_build_object(
        'event', jsonb_build_object('id', e.id, 'round_number', e.round_number, 'kind', e.kind, 'title', e.title, 'starts_at', e.starts_at),
        'campaign', (select jsonb_build_object('id', oc.id, 'ir_event_id', oc.ir_event_id, 'settings', oc.settings, 'templates', oc.templates, 'done', oc.done) from public.outreach_campaigns oc where oc.ir_event_id = e.id),
        'participants', (select coalesce(jsonb_agg(jsonb_build_object('contact_id', p.contact_id, 'status', p.status)), '[]'::jsonb) from public.outreach_participants p join public.outreach_campaigns oc on oc.id = p.campaign_id where oc.ir_event_id = e.id),
        'messages', (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'step', m.step, 'contact_id', m.contact_id, 'company_id', m.company_id, 'status', m.status, 'sent_at', m.sent_at, 'created_at', m.created_at)), '[]'::jsonb) from public.outreach_messages m join public.outreach_campaigns oc on oc.id = m.campaign_id where oc.ir_event_id = e.id),
        'companies', (select coalesce(jsonb_agg(jsonb_build_object('id', co.id, 'business_name', co.business_name, 'ir_round', co.ir_round, 'status', co.status,
                        'contact_email', (select pr.contact_email from public.company_admin_private pr where pr.company_id = co.id limit 1),
                        'representative_email', (select pr.representative_email from public.company_admin_private pr where pr.company_id = co.id limit 1))), '[]'::jsonb)
                      from public.companies co where e.round_number is not null and co.ir_round = e.round_number)
      ) order by e.starts_at), '[]'::jsonb)
      from public.ir_events e
     where e.kind = 'presentation' and e.starts_at > now() - interval '2 days' and e.starts_at < now() + interval '40 days'));
end $fn$;

-- 한 통 보내기 전에 기록(보내는 중). 이미 보냈거나 보내는 중이면 null → 건너뛴다.
create or replace function public.outreach_cron_begin(p_secret text, p_campaign uuid, p_step text, p_contact uuid, p_recipient text, p_subject text, p_body text, p_attachments jsonb)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public, private
as $fn$
declare mid uuid;
begin
  perform private.check_cron(p_secret);
  if exists (select 1 from public.outreach_messages where campaign_id = p_campaign and step = p_step and contact_id = p_contact and status in ('sent', 'pending')) then return null; end if;
  begin
    insert into public.outreach_messages(campaign_id, step, contact_id, recipient, subject, body, attachments, actor_id, status)
    values (p_campaign, p_step, p_contact, p_recipient, p_subject, p_body, coalesce(p_attachments, '[]'::jsonb), null, 'pending')
    returning id into mid;
  exception when unique_violation then return null;
  end;
  return jsonb_build_object('id', mid, 'token', private.outreach_token_for(p_campaign, p_contact));
end $fn$;

create or replace function public.outreach_cron_finish(p_secret text, p_id uuid, p_provider text, p_error text) returns void
language plpgsql security definer set search_path = pg_catalog, public, private
as $fn$
begin
  perform private.check_cron(p_secret);
  if p_error is null then
    update public.outreach_messages set status = 'sent', sent_at = now(), provider_email_id = left(p_provider, 200), error_message = null where id = p_id and status = 'pending';
  else
    update public.outreach_messages set status = 'failed', error_message = left(p_error, 300) where id = p_id and status = 'pending';
  end if;
end $fn$;

create or replace function public.outreach_cron_notify(p_secret text, p_kind text, p_title text, p_body text, p_dedupe text) returns void
language plpgsql security definer set search_path = pg_catalog, public, private
as $fn$
begin
  perform private.check_cron(p_secret);
  if p_kind not in ('outreach_due', 'outreach_full', 'outreach_auto') or coalesce(p_dedupe, '') !~ '^outreach:' then
    raise exception 'BAD_KIND' using errcode = '22023';
  end if;
  perform private.notify_admins(p_kind, p_title, p_body, left(p_dedupe, 200));
end $fn$;

create or replace function public.outreach_cron_ok(p_secret text) returns void
language plpgsql security definer set search_path = pg_catalog, public, private
as $fn$
begin
  perform private.check_cron(p_secret);
  update private.cron_state set last_ok_at = now() where name = 'outreach';
end $fn$;

revoke all on function public.outreach_cron_context(text) from public;
revoke all on function public.outreach_cron_begin(text, uuid, text, uuid, text, text, text, jsonb) from public;
revoke all on function public.outreach_cron_finish(text, uuid, text, text) from public;
revoke all on function public.outreach_cron_notify(text, text, text, text, text) from public;
revoke all on function public.outreach_cron_ok(text) from public;
grant execute on function public.outreach_cron_context(text) to anon;
grant execute on function public.outreach_cron_begin(text, uuid, text, uuid, text, text, text, jsonb) to anon;
grant execute on function public.outreach_cron_finish(text, uuid, text, text) to anon;
grant execute on function public.outreach_cron_notify(text, text, text, text, text) to anon;
grant execute on function public.outreach_cron_ok(text) to anon;

-- 1분마다 확인: 오늘 알림 시각이 지났는데 아직 처리 안 했으면 사이트 서버를 부른다(실패하면 2분 뒤 다시).
-- 처리한 뒤에도 30분마다 한 번(나중에 켠 자동 발송·새 알림을 위해).
create extension if not exists pg_net;
create extension if not exists pg_cron;

create or replace function private.outreach_cron_tick() returns void
language plpgsql security definer set search_path = pg_catalog, public, private
as $fn$
declare
  at_time time; today_ts timestamptz; st record;
begin
  at_time := coalesce((select value from public.app_settings where key = 'notify_time' and value ~ '^([01]\d|2[0-3]):[0-5]\d$')::time, '10:00'::time);
  today_ts := (((now() at time zone 'Asia/Seoul')::date + at_time)::timestamp) at time zone 'Asia/Seoul';
  if now() < today_ts then return; end if;
  select * into st from private.cron_state where name = 'outreach';
  if st.last_ok_at >= today_ts and extract(minute from now())::int % 30 <> 0 then return; end if;
  if st.last_call_at > now() - interval '2 minutes' and (st.last_ok_at is null or st.last_ok_at < st.last_call_at) then return; end if;
  update private.cron_state set last_call_at = now() where name = 'outreach';
  perform net.http_post(
    url := 'https://project-xp3rf.vercel.app/api/cron/outreach',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select value from private.app_secrets where name = 'outreach_cron')),
    body := '{}'::jsonb,
    timeout_milliseconds := 240000);
end $fn$;
revoke all on function private.outreach_cron_tick() from public, anon, authenticated;

select cron.unschedule(jobid) from cron.job where jobname = 'outreach-tick';
select cron.schedule('outreach-tick', '* * * * *', 'select private.outreach_cron_tick()');

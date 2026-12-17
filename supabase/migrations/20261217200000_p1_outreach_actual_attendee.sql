-- AC/VC 모집 응답: '실제 참석자(실참여자)'와 '받는 분 정보 수정 요청'을 따로 저장한다.
--  - 응답 화면에서 받는 분 본인 정보(미리 채워 보여 줌)를 고치면 명단을 바로 덮어쓰지 않고 reported_info({칸: {from, to}})로 남긴다.
--    관리자가 '받은 정보로 고치기'를 누르면 명단(investor_contacts)에 반영되고 활동 기록(트리거)에 남는다.
--  - 실제 참석자가 받는 분과 다르면(성함이 다르면) actual_attendee(성함·소속·직책·이메일·연락처) + actual_differs = true.
--    확정 메일은 실제 참석자 이메일로 보내고 받는 분은 참조(CC)로 넣는다(outreach_messages.cc).
-- 규칙은 modules/outreachResponse.js(responseRecord)와 같다.

alter table public.outreach_participants add column if not exists reported_info jsonb;
alter table public.outreach_participants add column if not exists reported_at timestamptz;
alter table public.outreach_participants add column if not exists actual_attendee jsonb;
alter table public.outreach_participants add column if not exists actual_differs boolean not null default false;
alter table public.outreach_participants drop constraint if exists outreach_participants_reported_info_check;
alter table public.outreach_participants add constraint outreach_participants_reported_info_check
  check (reported_info is null or (jsonb_typeof(reported_info) = 'object' and pg_column_size(reported_info) < 4000));
alter table public.outreach_participants drop constraint if exists outreach_participants_actual_attendee_check;
alter table public.outreach_participants add constraint outreach_participants_actual_attendee_check
  check (actual_attendee is null or (jsonb_typeof(actual_attendee) = 'object' and pg_column_size(actual_attendee) < 2000));

alter table public.outreach_messages add column if not exists cc text;
alter table public.outreach_messages drop constraint if exists outreach_messages_cc_check;
alter table public.outreach_messages add constraint outreach_messages_cc_check check (cc is null or length(cc) <= 240);

-- 권한(관리자 RLS는 그대로). 새 열도 쓰고 읽을 수 있게 다시 명시한다. 보낸 메일은 여전히 발송 결과 열만 고칠 수 있다.
grant select, insert, update, delete on public.outreach_participants to authenticated;
grant select, insert on public.outreach_messages to authenticated;

-- 같은 사람 비교: 띄어쓰기·대소문자 무시
create or replace function private.norm_name(p text) returns text language sql immutable set search_path = ''
as $$ select lower(regexp_replace(coalesce(p, ''), '\s+', '', 'g')) $$;

-- 지난 대리 참석 응답도 실제 참석자로 옮겨 둔다.
update public.outreach_participants p
   set actual_attendee = jsonb_build_object('name', coalesce(p.response->>'name', ''), 'org', coalesce(p.response->>'org', ''), 'title', coalesce(p.response->>'title', ''),
         'email', lower(coalesce(p.response->>'email', '')), 'phone', coalesce(p.response->>'phone', '')),
       actual_differs = true
  from public.investor_contacts c
 where c.id = p.contact_id and p.response->>'answer' = 'proxy' and coalesce(p.response->>'name', '') <> ''
   and private.norm_name(p.response->>'name') <> private.norm_name(c.name) and p.actual_attendee is null;

-- 응답 남기기. p_answer: yes | proxy | no.
-- p_detail: {name, org, title, phone, email, consent} = 참석하실 분(yes면 받는 분 본인, proxy면 대신 참석하실 분)
--           + self: {name, org, title, phone, email} = proxy일 때 받는 분 본인 정보 확인값.
create or replace function public.outreach_respond(p_token text, p_answer text, p_detail jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, private
as $fn$
declare
  t record; camp record; ev record; c record; cur record;
  quota int; auto boolean; confirmed_n int; taken text;
  new_status text; reason text := null; review boolean := false; src text := 'button';
  round_label text; head text; d jsonb := coalesce(p_detail, '{}'::jsonb); resp jsonb;
  v_name text; v_org text; v_title text; v_phone text; v_email text; org_key text; was_proxy boolean;
  v_differs boolean := false; v_attendee jsonb := null; self jsonb := null; reported jsonb := '{}'::jsonb;
  k text; val text; cur_val text; extra text := '';
  email_re constant text := '^[^\s@<>(),;:]+@[^\s@<>(),;:]+\.[^\s@<>(),;:]+$';
begin
  if p_answer not in ('yes', 'proxy', 'no') then raise exception 'BAD_ANSWER' using errcode = '22023'; end if;
  if coalesce(p_token, '') !~ '^[a-f0-9]{40}$' then raise exception 'NOT_FOUND' using errcode = 'P0002'; end if;
  select * into t from public.outreach_tokens where token = p_token;
  if not found then raise exception 'NOT_FOUND' using errcode = 'P0002'; end if;
  -- 같은 회차 응답은 한 번에 하나씩(선착순이 정확하도록)
  select * into camp from public.outreach_campaigns where id = t.campaign_id for update;
  select * into ev from public.ir_events where id = camp.ir_event_id;
  if (ev.starts_at at time zone 'Asia/Seoul')::date < (now() at time zone 'Asia/Seoul')::date then
    raise exception 'CLOSED' using errcode = '22023';
  end if;
  select id, name, org, title, email, phone into c from public.investor_contacts where id = t.contact_id;
  select status, response, reported_info, actual_differs into cur from public.outreach_participants where campaign_id = t.campaign_id and contact_id = t.contact_id;
  quota := greatest(1, coalesce(nullif(camp.settings->>'quota', '')::int, 10));
  auto := coalesce(camp.settings->>'auto_confirm', '') in ('on', 'true');

  if p_answer = 'no' then
    resp := jsonb_build_object('answer', 'no', 'at', now());
  else
    if jsonb_typeof(d) <> 'object' or coalesce(d->>'consent', '') not in ('true', 'yes', 'on') then
      raise exception 'CONSENT_REQUIRED' using errcode = '22023';
    end if;
    v_name := left(btrim(regexp_replace(coalesce(d->>'name', ''), '\s+', ' ', 'g')), 50);
    v_org := left(btrim(regexp_replace(coalesce(d->>'org', ''), '\s+', ' ', 'g')), 100);
    v_title := left(btrim(regexp_replace(coalesce(d->>'title', ''), '\s+', ' ', 'g')), 50);
    v_phone := left(btrim(coalesce(d->>'phone', '')), 40);
    v_email := lower(left(btrim(coalesce(d->>'email', '')), 240));
    if p_answer = 'yes' then
      v_name := coalesce(nullif(v_name, ''), c.name); v_org := coalesce(nullif(v_org, ''), c.org, '');
      v_email := coalesce(nullif(v_email, ''), lower(btrim(c.email)));
    end if;
    if v_name = '' or v_org = '' or v_email !~ email_re
       or (v_phone <> '' and v_phone !~ '^[0-9+\-\s().]{7,40}$')
       or (p_answer = 'proxy' and v_phone = '') then
      raise exception 'BAD_DETAIL' using errcode = '22023';
    end if;
    resp := jsonb_build_object('answer', p_answer, 'name', v_name, 'org', v_org, 'title', v_title, 'phone', v_phone, 'email', v_email,
      'consent_at', now(), 'at', now());
    -- 실제 참석자: 성함이 받는 분과 다르면 다른 사람
    v_differs := private.norm_name(v_name) <> private.norm_name(c.name);
    if v_differs then
      v_attendee := jsonb_build_object('name', v_name, 'org', v_org, 'title', v_title, 'email', v_email, 'phone', v_phone);
    end if;
    -- 받는 분 본인 정보 확인값 → 명단과 다른 칸만 '정보 수정 요청'
    self := case when p_answer = 'proxy' then d->'self' when v_differs then null else d end;
    if self is not null and jsonb_typeof(self) = 'object' then
      foreach k in array array['name', 'org', 'title', 'email', 'phone'] loop
        val := left(btrim(regexp_replace(coalesce(self->>k, ''), '\s+', ' ', 'g')), case k when 'org' then 100 when 'email' then 240 when 'phone' then 40 else 50 end);
        if k = 'email' then val := lower(val); if val !~ email_re then val := ''; end if; end if;
        if k = 'phone' and val !~ '^[0-9+\-\s().]{7,40}$' then val := ''; end if;
        cur_val := case k when 'name' then c.name when 'org' then c.org when 'title' then c.title when 'email' then c.email else c.phone end;
        if val <> '' and (case k when 'email' then lower(btrim(coalesce(cur_val, ''))) <> val
                                 when 'phone' then regexp_replace(coalesce(cur_val, ''), '\D', '', 'g') <> regexp_replace(val, '\D', '', 'g')
                                 else private.norm_name(cur_val) <> private.norm_name(val) end) then
          reported := reported || jsonb_build_object(k, jsonb_build_object('from', coalesce(cur_val, ''), 'to', val));
        end if;
      end loop;
    end if;
  end if;
  if reported = '{}'::jsonb then reported := null; end if;
  if v_differs then extra := ' · 실참여자 다름: ' || v_name || coalesce(' (' || nullif(v_org, '') || ')', ''); end if;
  if reported is not null then extra := extra || ' · 정보 수정 요청(' || (select string_agg(case key when 'name' then '성함' when 'org' then '소속' when 'title' then '직책' when 'email' then '이메일' else '연락처' end, '·') from jsonb_object_keys(reported) key) || ')'; end if;

  if p_answer = 'no' then
    if cur.status = 'declined' then return jsonb_build_object('status', 'declined', 'changed', false); end if;
    new_status := 'declined';
    if cur.status = 'confirmed' then review := true; reason := '확정됐던 분이 참석 어려움으로 바꿨어요'; end if;
  elsif cur.status in ('confirmed', 'applied') then
    -- 이미 가능으로 응답한 분이 정보를 고치거나, 본인↔대리를 바꾼 경우: 상태는 그대로, 바뀐 내용만 저장
    was_proxy := coalesce(cur.response->>'answer', 'yes') = 'proxy';
    new_status := cur.status;
    if was_proxy <> (p_answer = 'proxy') then
      review := true;
      reason := case when p_answer = 'proxy' then '본인 참석에서 대리 참석(' || v_name || ', ' || v_org || ')으로 바꿨어요' else '대리 참석에서 본인 참석으로 바꿨어요' end;
    elsif v_differs and not coalesce(cur.actual_differs, false) then
      review := true; reason := '참석 가능으로 응답했지만 적은 성함이 받은 분과 달라요';
    elsif cur.response is not null and (cur.response - 'at' - 'consent_at') = (resp - 'at' - 'consent_at')
          and coalesce(cur.reported_info, 'null'::jsonb) = coalesce(reported, 'null'::jsonb) then
      return jsonb_build_object('status', cur.status, 'changed', false);
    end if;
    update public.outreach_participants
       set response = resp, responded_at = now(), updated_at = now(), updated_by = null,
           needs_review = needs_review or review, note = coalesce(reason, note),
           reported_info = reported, reported_at = case when reported is null then null else now() end,
           actual_attendee = v_attendee, actual_differs = v_differs
     where campaign_id = t.campaign_id and contact_id = t.contact_id;
    if review or extra <> '' then
      perform private.notify_admins('outreach_reply', coalesce(ev.round_number || '회차', 'IR') || ' ' || c.name || ' 응답 변경' || case when review then ' · 확인 필요' else '' end,
        left(coalesce(reason, '응답 내용을 고쳤어요') || extra, 300),
        'outreach:reply:' || t.campaign_id || ':' || t.contact_id || ':change:' || floor(extract(epoch from clock_timestamp()) * 1000)::bigint);
    end if;
    return jsonb_build_object('status', cur.status, 'changed', true, 'review', review);
  else
    org_key := private.norm_org(case when p_answer = 'proxy' then v_org else coalesce(nullif(c.org, ''), v_org) end);
    select count(*) into confirmed_n from public.outreach_participants where campaign_id = t.campaign_id and status = 'confirmed';
    select ic.name into taken
      from public.outreach_participants p join public.investor_contacts ic on ic.id = p.contact_id
     where p.campaign_id = t.campaign_id and p.contact_id <> t.contact_id and p.status in ('confirmed', 'applied')
       and org_key <> ''
       and (private.norm_org(ic.org) = org_key or private.norm_org(p.response->>'org') = org_key)
     order by (p.status = 'confirmed') desc limit 1;
    new_status := 'applied';
    if p_answer = 'proxy' then reason := '대리 참석: ' || v_name || ' (' || v_org || coalesce(' ' || nullif(v_title, ''), '') || ')'; end if;
    if not auto then null;
    elsif org_key = '' then review := true; reason := '운용사 정보가 없어 자동 확정하지 않았어요';
    elsif p_answer = 'proxy' and org_key <> private.norm_org(c.org) then review := true; reason := reason || ' · 다른 운용사 분이라 확인이 필요해요';
    elsif p_answer = 'yes' and v_differs then review := true; reason := '참석 가능으로 응답했지만 적은 성함(' || v_name || ')이 받은 분과 달라요';
    elsif taken is not null then review := true; reason := coalesce(reason || ' · ', '') || '같은 운용사에서 ' || taken || '님이 먼저 응답했어요';
    elsif confirmed_n >= quota then review := true; reason := coalesce(reason || ' · ', '') || '정원(' || quota || '명)이 이미 찼어요';
    elsif cur.status = 'declined' then review := true; reason := coalesce(reason || ' · ', '') || '불참이라고 했다가 참석 가능으로 바꿨어요';
    else new_status := 'confirmed'; src := 'auto';
    end if;
  end if;

  insert into public.outreach_participants(campaign_id, contact_id, status, note, updated_by, updated_at, source, responded_at, needs_review, response,
                                           reported_info, reported_at, actual_attendee, actual_differs)
  values (t.campaign_id, t.contact_id, new_status, reason, null, now(), src, now(), review, resp,
          reported, case when reported is null then null else now() end, v_attendee, v_differs)
  on conflict (campaign_id, contact_id) do update
    set status = excluded.status, note = excluded.note, updated_by = null, updated_at = now(),
        source = excluded.source, responded_at = now(), needs_review = excluded.needs_review, response = excluded.response,
        -- 불참으로 바꿔도 앞서 받은 정보 수정 요청은 남긴다
        reported_info = case when p_answer = 'no' then outreach_participants.reported_info else excluded.reported_info end,
        reported_at = case when p_answer = 'no' then outreach_participants.reported_at else excluded.reported_at end,
        actual_attendee = excluded.actual_attendee, actual_differs = excluded.actual_differs;

  round_label := coalesce(ev.round_number || '회차', 'IR');
  select count(*) into confirmed_n from public.outreach_participants where campaign_id = t.campaign_id and status = 'confirmed';
  head := round_label || ' ' || c.name || coalesce('(' || nullif(c.org, '') || ')', '') || ' ';
  perform private.notify_admins('outreach_reply',
    head || case when p_answer = 'no' then '참석 어려움'
                 when p_answer = 'proxy' then '대리 참석' || case when new_status = 'confirmed' then ' → 자동 확정' when review then ' · 확인 필요' else '' end
                 when new_status = 'confirmed' then '참석 가능 → 자동 확정' when review then '참석 가능 · 확인 필요' else '참석 가능' end,
    left(coalesce(reason || ' · ', '') || '확정 ' || confirmed_n || '/' || quota || '명' || extra, 300),
    'outreach:reply:' || t.campaign_id || ':' || t.contact_id || ':' || p_answer || ':' || floor(extract(epoch from clock_timestamp()) * 1000)::bigint);
  if new_status = 'confirmed' and confirmed_n >= quota then
    perform private.notify_admins('outreach_full', round_label || ' AC/VC 확정 ' || confirmed_n || '명, 정원이 찼어요',
      '확정 메일을 보내 주세요.', 'outreach:' || ev.id || ':full:' || confirmed_n);
  end if;
  return jsonb_build_object('status', new_status, 'changed', true, 'review', review);
end $fn$;
revoke all on function public.outreach_respond(text, text, jsonb) from public;
grant execute on function public.outreach_respond(text, text, jsonb) to anon, authenticated;

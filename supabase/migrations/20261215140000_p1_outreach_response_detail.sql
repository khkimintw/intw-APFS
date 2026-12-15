-- AC/VC 모집 응답 화면을 구글폼 대신 쓰도록:
--  - 참석 가능 / 대리 참석(다른 심사역) / 참석 어려움 세 가지
--  - 가능·대리일 때 성함·소속·직책·연락처·이메일 + 개인정보 수집·이용 동의(필수)를 함께 받는다(이미 아는 정보는 미리 채워 보여 줌)
--  - 명단에 '몇 차 안내 대상인지'(tier 1~4)를 저장해 차수별 받는 사람을 정확히 고른다(인트윈 'ACVC 모집안내메일 리스트' 시트 구분)

alter table public.investor_contacts add column if not exists tier smallint;
alter table public.investor_contacts drop constraint if exists investor_contacts_tier_check;
alter table public.investor_contacts add constraint investor_contacts_tier_check check (tier is null or tier between 1 and 4);

alter table public.outreach_participants add column if not exists response jsonb;
alter table public.outreach_participants drop constraint if exists outreach_participants_response_check;
alter table public.outreach_participants add constraint outreach_participants_response_check check (response is null or (jsonb_typeof(response) = 'object' and pg_column_size(response) < 4000));

-- 응답 화면 정보: 받는 분 본인 정보(미리 채우기용). 연락처는 끝 4자리만.
create or replace function public.outreach_response_info(p_token text) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public, private
as $fn$
declare r record;
begin
  if coalesce(p_token, '') !~ '^[a-f0-9]{40}$' then return null; end if;
  select c.name, c.org, c.title, c.email, c.phone, camp.settings, e.id as event_id, e.round_number, e.starts_at, p.status, p.responded_at, p.response
    into r
    from public.outreach_tokens t
    join public.investor_contacts c on c.id = t.contact_id
    join public.outreach_campaigns camp on camp.id = t.campaign_id
    join public.ir_events e on e.id = camp.ir_event_id
    left join public.outreach_participants p on p.campaign_id = t.campaign_id and p.contact_id = t.contact_id
   where t.token = p_token;
  if not found then return null; end if;
  return jsonb_build_object('name', r.name, 'org', r.org, 'title', r.title, 'email', r.email,
    'phone_tail', nullif(right(regexp_replace(coalesce(r.phone, ''), '\D', '', 'g'), 4), ''),
    'settings', jsonb_build_object('title', r.settings->>'title', 'time', r.settings->>'time', 'place', r.settings->>'place',
      'content', r.settings->>'content', 'field', r.settings->>'field', 'fee', r.settings->>'fee', 'reply_to', r.settings->>'reply_to', 'sender', r.settings->>'sender'),
    'event', jsonb_build_object('id', r.event_id, 'round_number', r.round_number, 'starts_at', r.starts_at, 'kind', 'presentation'),
    'status', r.status, 'responded_at', r.responded_at, 'response', r.response,
    'closed', (r.starts_at at time zone 'Asia/Seoul')::date < (now() at time zone 'Asia/Seoul')::date);
end $fn$;
revoke all on function public.outreach_response_info(text) from public;
grant execute on function public.outreach_response_info(text) to anon, authenticated;

drop function if exists public.outreach_respond(text, text);
-- 응답 남기기. p_answer: yes | proxy | no. p_detail: {name, org, title, phone, email, consent}
-- 자동 확정이 켜져 있으면 선착순·운용사당 1명·정원까지 확정하고, 애매하면 '확인 필요'로 사람에게 넘긴다.
-- 대리 참석은 같은 운용사 분일 때만 자동 확정(다른 운용사면 확인 필요).
create or replace function public.outreach_respond(p_token text, p_answer text, p_detail jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, private
as $fn$
declare
  t record; camp record; ev record; c record; cur record;
  quota int; auto boolean; confirmed_n int; taken text;
  new_status text; reason text := null; review boolean := false; src text := 'button';
  round_label text; head text; d jsonb := coalesce(p_detail, '{}'::jsonb); resp jsonb;
  v_name text; v_org text; v_title text; v_phone text; v_email text; org_key text; was_proxy boolean;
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
  select status, response into cur from public.outreach_participants where campaign_id = t.campaign_id and contact_id = t.contact_id;
  quota := greatest(1, coalesce(nullif(camp.settings->>'quota', '')::int, 10));
  auto := coalesce(camp.settings->>'auto_confirm', '') in ('on', 'true');

  if p_answer = 'no' then
    resp := jsonb_build_object('answer', 'no', 'at', now());
  else
    if jsonb_typeof(d) <> 'object' or coalesce(d->>'consent', '') not in ('true', 'yes', 'on') then
      raise exception 'CONSENT_REQUIRED' using errcode = '22023';
    end if;
    v_name := left(btrim(coalesce(d->>'name', '')), 50);
    v_org := left(btrim(coalesce(d->>'org', '')), 100);
    v_title := left(btrim(coalesce(d->>'title', '')), 50);
    v_phone := left(btrim(coalesce(d->>'phone', '')), 40);
    v_email := lower(left(btrim(coalesce(d->>'email', '')), 240));
    if p_answer = 'yes' then
      v_name := coalesce(nullif(v_name, ''), c.name); v_org := coalesce(nullif(v_org, ''), c.org, '');
      v_email := coalesce(nullif(v_email, ''), lower(btrim(c.email)));
    end if;
    if v_name = '' or v_org = '' or v_email !~ '^[^\s@<>(),;:]+@[^\s@<>(),;:]+\.[^\s@<>(),;:]+$'
       or (v_phone <> '' and v_phone !~ '^[0-9+\-\s().]{7,40}$')
       or (p_answer = 'proxy' and v_phone = '') then
      raise exception 'BAD_DETAIL' using errcode = '22023';
    end if;
    resp := jsonb_build_object('answer', p_answer, 'name', v_name, 'org', v_org, 'title', v_title, 'phone', v_phone, 'email', v_email,
      'consent_at', now(), 'at', now());
  end if;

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
    elsif cur.response is not null and (cur.response - 'at' - 'consent_at') = (resp - 'at' - 'consent_at') then
      return jsonb_build_object('status', cur.status, 'changed', false);
    end if;
    update public.outreach_participants
       set response = resp, responded_at = now(), updated_at = now(), updated_by = null,
           needs_review = needs_review or review, note = coalesce(reason, note)
     where campaign_id = t.campaign_id and contact_id = t.contact_id;
    if review then
      perform private.notify_admins('outreach_reply', coalesce(ev.round_number || '회차', 'IR') || ' ' || c.name || ' 응답 변경 · 확인 필요', reason,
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
    elsif taken is not null then review := true; reason := coalesce(reason || ' · ', '') || '같은 운용사에서 ' || taken || '님이 먼저 응답했어요';
    elsif confirmed_n >= quota then review := true; reason := coalesce(reason || ' · ', '') || '정원(' || quota || '명)이 이미 찼어요';
    elsif cur.status = 'declined' then review := true; reason := coalesce(reason || ' · ', '') || '불참이라고 했다가 참석 가능으로 바꿨어요';
    else new_status := 'confirmed'; src := 'auto';
    end if;
  end if;

  insert into public.outreach_participants(campaign_id, contact_id, status, note, updated_by, updated_at, source, responded_at, needs_review, response)
  values (t.campaign_id, t.contact_id, new_status, reason, null, now(), src, now(), review, resp)
  on conflict (campaign_id, contact_id) do update
    set status = excluded.status, note = excluded.note, updated_by = null, updated_at = now(),
        source = excluded.source, responded_at = now(), needs_review = excluded.needs_review, response = excluded.response;

  round_label := coalesce(ev.round_number || '회차', 'IR');
  select count(*) into confirmed_n from public.outreach_participants where campaign_id = t.campaign_id and status = 'confirmed';
  head := round_label || ' ' || c.name || coalesce('(' || nullif(c.org, '') || ')', '') || ' ';
  perform private.notify_admins('outreach_reply',
    head || case when p_answer = 'no' then '참석 어려움'
                 when p_answer = 'proxy' then '대리 참석' || case when new_status = 'confirmed' then ' → 자동 확정' when review then ' · 확인 필요' else '' end
                 when new_status = 'confirmed' then '참석 가능 → 자동 확정' when review then '참석 가능 · 확인 필요' else '참석 가능' end,
    coalesce(reason || ' · ', '') || '확정 ' || confirmed_n || '/' || quota || '명',
    'outreach:reply:' || t.campaign_id || ':' || t.contact_id || ':' || p_answer || ':' || floor(extract(epoch from clock_timestamp()) * 1000)::bigint);
  if new_status = 'confirmed' and confirmed_n >= quota then
    perform private.notify_admins('outreach_full', round_label || ' AC/VC 확정 ' || confirmed_n || '명, 정원이 찼어요',
      '확정 메일을 보내 주세요.', 'outreach:' || ev.id || ':full:' || confirmed_n);
  end if;
  return jsonb_build_object('status', new_status, 'changed', true, 'review', review);
end $fn$;
revoke all on function public.outreach_respond(text, text, jsonb) from public;
grant execute on function public.outreach_respond(text, text, jsonb) to anon, authenticated;

-- 같은 운용사 비교: 괄호 설명((구.…), (공동업무집행조합원), (유))을 빼고, 'BNK(비엔케이)'는 한글 이름으로. modules/outreach.js normOrg와 같은 규칙.
create or replace function private.norm_org(p text) returns text language sql immutable set search_path = ''
as $$ select lower(regexp_replace(regexp_replace(coalesce(p, ''), '[A-Za-z]+\(([가-힣]+)\)', '\1', 'g'), '\([^)]*\)|㈜|주식회사|유한회사|\s+', '', 'g')) $$;

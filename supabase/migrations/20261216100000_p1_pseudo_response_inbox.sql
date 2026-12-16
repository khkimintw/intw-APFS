-- 가상(Pseudo) 테스트 메일의 응답을 보낸 관리자의 가상 화면으로 돌려주는 작은 수신함.
-- 실제 명단·응답 테이블과는 따로 두고, 관리자가 테스트 메일을 보낼 때 등록한 링크(서명값)만 응답을 남길 수 있다.
create table if not exists private.pseudo_responses (
  sig text primary key check (sig ~ '^[A-Za-z0-9_-]{32}$'),
  owner uuid not null,
  contact_id text not null check (length(contact_id) <= 80),
  event_id text not null check (length(event_id) <= 80),
  answer text check (answer in ('yes', 'proxy', 'no')),
  detail jsonb check (detail is null or octet_length(detail::text) < 4000),
  responded_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists pseudo_responses_owner on private.pseudo_responses (owner, responded_at desc);
revoke all on private.pseudo_responses from public, anon, authenticated;

-- 관리자: 테스트 메일을 보낼 때 링크를 등록한다.
create or replace function public.outreach_pseudo_register(p_sig text, p_contact text, p_event text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if (select private.current_app_role()) is null or (select private.current_app_role()) not in ('host', 'admin') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  delete from private.pseudo_responses where created_at < now() - interval '15 days';
  insert into private.pseudo_responses (sig, owner, contact_id, event_id)
  values (p_sig, auth.uid(), left(coalesce(p_contact, ''), 80), left(coalesce(p_event, ''), 80))
  on conflict (sig) do nothing;
end $$;

-- 받는 사람(로그인 없음): 등록된 링크에만 마지막 응답을 덮어쓴다.
create or replace function public.outreach_pseudo_respond(p_sig text, p_answer text, p_detail jsonb)
returns boolean language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if p_answer not in ('yes', 'proxy', 'no') or (p_detail is not null and octet_length(p_detail::text) >= 4000) then return false; end if;
  update private.pseudo_responses set answer = p_answer, detail = p_detail, responded_at = now()
   where sig = p_sig and created_at > now() - interval '14 days';
  get diagnostics n = row_count;
  return n > 0;
end $$;

-- 관리자: 내가 보낸 테스트 메일에 들어온 응답.
create or replace function public.outreach_pseudo_inbox()
returns table (sig text, contact_id text, event_id text, answer text, detail jsonb, responded_at timestamptz)
language sql security definer set search_path = '' stable as $$
  select r.sig, r.contact_id, r.event_id, r.answer, r.detail, r.responded_at
    from private.pseudo_responses r
   where r.owner = auth.uid() and r.responded_at is not null and r.responded_at > now() - interval '14 days'
     and (select private.current_app_role()) in ('host', 'admin')
   order by r.responded_at
   limit 200;
$$;

revoke all on function public.outreach_pseudo_register(text, text, text), public.outreach_pseudo_respond(text, text, jsonb), public.outreach_pseudo_inbox() from public;
grant execute on function public.outreach_pseudo_register(text, text, text), public.outreach_pseudo_inbox() to authenticated;
grant execute on function public.outreach_pseudo_respond(text, text, jsonb) to anon, authenticated;

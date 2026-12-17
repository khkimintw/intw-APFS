-- 안내 메일 참조(CC): 관리자 N명 + 추가 주소(최대 5개, 합쳐 10명)를 메일마다 참조로, 또는 보내기 뒤 요약 1통으로.
--  - 설정은 outreach_campaigns.settings(jsonb)의 cc_admins(관리자 id 목록) · cc_extra(주소 목록) · cc_summary(auto|on|off). 새 회차가 이어받는다.
--  - outreach_messages.cc: 한 통의 참조 주소를 쉼표로 이은 글. 실참여자 메일(원래 받은 분)과 관리자 참조가 함께 들어가 240자 제한을 2400자로 넓힌다.
--    기존 값(주소 1개)은 그대로 유효하다.
--  - 예약 자동 발송(로그인 없음)은 아래 두 DB 함수로 관리자 주소를 읽고 발송 기록에 참조를 남긴다.
-- 규칙: modules/outreachCc.js

alter table public.outreach_messages add column if not exists cc text;
alter table public.outreach_messages drop constraint if exists outreach_messages_cc_check;
alter table public.outreach_messages add constraint outreach_messages_cc_check check (cc is null or length(cc) <= 2400);

-- 자동 발송: 참조로 고른 관리자 id → 승인·활성 host/admin 계정의 이름·이메일만.
create or replace function public.outreach_cron_admin_cc(p_secret text, p_ids uuid[]) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public, private
as $fn$
begin
  perform private.check_cron(p_secret);
  return (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.display_name, 'email', lower(btrim(p.email)))), '[]'::jsonb)
            from public.profiles p
           where p.id = any((coalesce(p_ids, '{}'::uuid[]))[1:10])
             and p.role in ('host', 'admin') and p.approved and p.active
             and coalesce(btrim(p.email), '') ~ '^[^\s@<>(),;:]+@[^\s@<>(),;:]+\.[^\s@<>(),;:]+$');
end $fn$;

-- 자동 발송: '보내는 중' 기록에 참조 주소를 남긴다(보내기 전, 같은 실행 안에서만).
create or replace function public.outreach_cron_set_cc(p_secret text, p_id uuid, p_cc text) returns void
language plpgsql security definer set search_path = pg_catalog, public, private
as $fn$
begin
  perform private.check_cron(p_secret);
  update public.outreach_messages set cc = nullif(left(coalesce(p_cc, ''), 2400), '') where id = p_id and status = 'pending';
end $fn$;

revoke all on function public.outreach_cron_admin_cc(text, uuid[]) from public;
revoke all on function public.outreach_cron_set_cc(text, uuid, text) from public;
grant execute on function public.outreach_cron_admin_cc(text, uuid[]) to anon;
grant execute on function public.outreach_cron_set_cc(text, uuid, text) to anon;

-- 권한은 그대로: 관리자(authenticated)는 보낼 때 cc를 넣어(insert) 저장하고, 보낸 뒤에는 발송 결과 열만 고칠 수 있다.
grant select, insert on public.outreach_messages to authenticated;

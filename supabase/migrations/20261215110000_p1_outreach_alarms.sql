-- 안내 메일 알림: 보낼 날 전날·당일 정해진 시각(기본 10:00)에 관리자 전원에게, 정원이 차면 확정 메일 알림.
-- 알림 계산은 서버(관리자 화면이 열려 있을 때 1분마다)에서 하고, 여기서는 관리자 전원에게 한 번씩만 넣는다.
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind = any (array[
  'email_sent','email_received','settlement_due','weekly_upload_done','weekly_upload_skipped','weekly_upload_reminder','outreach_due','outreach_full']));

create or replace function public.notify_admins_once(p_kind text, p_title text, p_body text, p_dedupe text)
returns integer language plpgsql security definer set search_path = pg_catalog, public, private
as $fn$
declare n integer;
begin
  if (select private.current_app_role()) is null or (select private.current_app_role()) not in ('host','admin') then
    raise exception '관리자만 알림을 만들 수 있습니다.' using errcode = '42501';
  end if;
  if p_kind not in ('outreach_due','outreach_full') or coalesce(p_dedupe, '') !~ '^outreach:' then
    raise exception '알림 종류를 확인해 주세요.' using errcode = '22023';
  end if;
  insert into public.notifications(user_id, kind, title, body, dedupe_key)
  select p.id, p_kind, left(p_title, 120), left(coalesce(p_body, ''), 240), left(p_dedupe, 200)
    from public.profiles p
   where p.active and p.approved and p.role in ('host'::public.app_role, 'admin'::public.app_role)
  on conflict (user_id, dedupe_key) do nothing;
  get diagnostics n = row_count;
  return n;
end $fn$;
revoke all on function public.notify_admins_once(text, text, text, text) from public, anon;
grant execute on function public.notify_admins_once(text, text, text, text) to authenticated;

insert into public.app_settings(key, value, updated_by) values ('notify_time', '10:00', null), ('notify_day_before', 'on', null) on conflict (key) do nothing;

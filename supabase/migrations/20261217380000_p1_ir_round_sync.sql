-- IR 회차 일정 ↔ 경영체 IR 날짜 동기화. 기준은 IR 캘린더의 회차(ir_events, kind='presentation').
-- 1) 회차 날짜를 옮기면: 그 회차 경영체 중 날짜가 비었거나 예전 회차 날짜와 같은 날이던 곳을 같이 옮긴다
--    (경영체마다 다른 발표 시각은 그대로 두고 날짜만 옮긴다). 다른 날로 따로 정해 둔 곳은 두고 화면에 '회차 일정과 다름'으로 보인다.
--    담당 컨설턴트와 그 팀장에게 'IR 일정 변경' 알림.
-- 2) 경영체에 회차를 정하면(날짜를 따로 넣지 않은 경우) 회차 날짜를 채운다.
-- 3) 지금 회차는 있는데 날짜가 빈 경영체는 회차 날짜로 채운다(빈 칸만, 다른 값은 건드리지 않는다).

alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind = any (array[
  'account_rejoined','account_withdrawn','email_received','email_sent','monthly_report_due','outreach_auto','outreach_due','outreach_full',
  'outreach_reply','settlement_due','weekly_upload_done','weekly_upload_reminder','weekly_upload_skipped','availability_request',
  'availability_updated','assignment_new','ir_changed']));

create or replace function private.ir_round_moved() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  moved record;
  day_text text := to_char(new.starts_at at time zone 'Asia/Seoul', 'MM/DD HH24:MI');
begin
  if new.kind <> 'presentation' or new.round_number is null or new.starts_at is null
     or new.starts_at is not distinct from old.starts_at then return new; end if;
  for moved in
    update public.companies c
       set ir_scheduled_at = case when c.ir_scheduled_at is null or old.starts_at is null then new.starts_at
                                  else c.ir_scheduled_at + (new.starts_at - old.starts_at) end,
           -- 자료 마감·리허설도 같은 만큼 옮긴다(발표보다 늦어지지 않게)
           ir_material_due_at = case when c.ir_material_due_at is null or old.starts_at is null then c.ir_material_due_at else c.ir_material_due_at + (new.starts_at - old.starts_at) end,
           ir_rehearsal_at = case when c.ir_rehearsal_at is null or old.starts_at is null then c.ir_rehearsal_at else c.ir_rehearsal_at + (new.starts_at - old.starts_at) end
     where c.ir_round = new.round_number and coalesce(c.status, '') <> '포기'
       and (c.ir_scheduled_at is null or old.starts_at is null
            or (c.ir_scheduled_at at time zone 'Asia/Seoul')::date = (old.starts_at at time zone 'Asia/Seoul')::date)
    returning c.id, c.business_name, c.consultant_id
  loop
    -- 담당 컨설턴트 본인 + 그 팀장(계정이 있는 사람만)
    insert into public.notifications (user_id, kind, title, body, company_id, dedupe_key)
    select distinct p.profile_id, 'ir_changed',
           left(new.round_number || '회차 IR 일정이 바뀌었어요', 120),
           left(coalesce(moved.business_name, '경영체') || ' · 새 일정 ' || day_text || ' (IR 캘린더에서 옮김)', 240),
           moved.id, 'ir:' || moved.id || ':' || extract(epoch from new.starts_at)::bigint
      from (select con.profile_id from public.consultants con where con.id = moved.consultant_id
            union select head.profile_id from public.consultants con join public.consultants head on head.id = con.head_id where con.id = moved.consultant_id) p
     where p.profile_id is not null
    on conflict (user_id, dedupe_key) do nothing;
  end loop;
  return new;
end $$;

drop trigger if exists ir_events_sync_companies on public.ir_events;
create trigger ir_events_sync_companies after update of starts_at on public.ir_events
  for each row execute function private.ir_round_moved();

create or replace function private.company_ir_round_fill() returns trigger
language plpgsql security definer set search_path = '' as $$
declare round_at timestamptz;
begin
  if new.ir_round is null then return new; end if;
  if tg_op = 'UPDATE' and (new.ir_round is not distinct from old.ir_round or new.ir_scheduled_at is distinct from old.ir_scheduled_at) then return new; end if;
  if tg_op = 'INSERT' and new.ir_scheduled_at is not null then return new; end if;
  select e.starts_at into round_at from public.ir_events e
   where e.kind = 'presentation' and e.round_number = new.ir_round and e.starts_at is not null order by e.starts_at limit 1;
  if round_at is not null then new.ir_scheduled_at := round_at; end if;
  return new;
end $$;

drop trigger if exists companies_ir_round_fill on public.companies;
create trigger companies_ir_round_fill before insert or update of ir_round on public.companies
  for each row execute function private.company_ir_round_fill();

update public.companies c set ir_scheduled_at = e.starts_at
  from public.ir_events e
 where e.kind = 'presentation' and e.round_number = c.ir_round and e.starts_at is not null and c.ir_scheduled_at is null;

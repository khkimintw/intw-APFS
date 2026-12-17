-- 자료 업로드·Drive 링크 알림.
-- 경영체 자료(파일)나 Drive 링크가 새로 들어오면 관리자와 그 경영체 담당 컨설턴트·헤드에게 알린다(올린 사람 본인은 빼고).
-- 여러 개를 한 번에 올려도 알림이 쏟아지지 않게, 받는 사람마다 '경영체 × 하루(한국 시간)'에 한 건만 두고
-- 새로 올 때마다 그 알림을 '오늘 N건 · 최근 파일'로 고쳐 다시 안 읽음으로 올린다.
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind = any (array[
  'account_rejoined','account_withdrawn','email_received','email_sent','monthly_report_due','outreach_auto','outreach_due','outreach_full',
  'outreach_reply','settlement_due','weekly_upload_done','weekly_upload_reminder','weekly_upload_skipped','availability_request',
  'availability_updated','assignment_new','ir_changed','file_uploaded']));

create or replace function private.category_label(category text) returns text language sql immutable set search_path = '' as $$
  select case category
    when 'ir_materials' then 'IR 자료' when 'business_plan' then '사업계획서' when 'diagnosis_report' then '기업진단보고서'
    when 'consulting_report_1' then '컨설팅 보고서 1회차' when 'consulting_report_2' then '컨설팅 보고서 2회차' when 'consulting_report_3' then '컨설팅 보고서 3회차'
    when 'performance_confirmation' then '수행 확인서' when 'ai_report' then '사수래 AI 보고서' when 'review_opinion' then '검토의견서' else '기타 자료' end;
$$;

create or replace function private.notify_company_upload(target uuid, actor uuid, item_label text, file_label text, area text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  company_name text;
  day_key text := to_char(now() at time zone 'Asia/Seoul', 'YYYYMMDD');
  day_start timestamptz := date_trunc('day', now() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul';
  total int;
  actor_name text;
begin
  select c.business_name into company_name from public.companies c where c.id = target;
  if company_name is null then return; end if;
  select p.display_name into actor_name from public.profiles p where p.id = actor;
  select (select count(*) from storage.objects o where o.bucket_id = 'company-documents' and split_part(o.name, '/', 1) = target::text
            and split_part(o.name, '/', 2) <> 'trash' and o.created_at >= day_start)
       + (select count(*) from public.company_document_links l where l.company_id = target and l.created_at >= day_start)
    into total;
  insert into public.notifications (user_id, kind, title, body, company_id, dedupe_key)
  select r.id, 'file_uploaded',
         left(company_name || ' · 새 자료 ' || greatest(total, 1) || '건(오늘)', 120),
         left(item_label || ' · ' || coalesce(nullif(file_label, ''), '파일') || coalesce(' · ' || actor_name || ' 올림', ''), 240),
         target, area || ':' || target || ':' || day_key
    from (
      select p.id from public.profiles p where p.role in ('host','admin') and p.active and p.approved
      union
      select con.profile_id from public.companies c join public.consultants con on con.id = c.consultant_id where c.id = target
      union
      select head.profile_id from public.companies c join public.consultants con on con.id = c.consultant_id join public.consultants head on head.id = con.head_id where c.id = target
    ) r
   where r.id is not null and r.id is distinct from actor
  on conflict (user_id, dedupe_key) do update
     set title = excluded.title, body = excluded.body, read_at = null, created_at = now();
end;
$$;
revoke all on function private.notify_company_upload(uuid, uuid, text, text, text) from public, anon, authenticated;

create or replace function private.on_company_document_uploaded() returns trigger
language plpgsql security definer set search_path = '' as $$
declare target uuid;
begin
  if new.bucket_id <> 'company-documents' or split_part(new.name, '/', 2) = 'trash' or split_part(new.name, '/', 1) !~* '^[0-9a-f-]{36}$' then return new; end if;
  target := split_part(new.name, '/', 1)::uuid;
  begin
    perform private.notify_company_upload(target, coalesce((select auth.uid()), nullif(new.owner_id, '')::uuid),
      private.category_label(split_part(new.name, '/', 2)), regexp_replace(split_part(new.name, '/', 3), '^[0-9a-f-]{36}__', '', 'i'), 'file');
  exception when others then null; -- 알림 실패가 업로드를 막지 않게
  end;
  return new;
end;
$$;
drop trigger if exists company_document_uploaded_notify on storage.objects;
create trigger company_document_uploaded_notify after insert on storage.objects
  for each row execute function private.on_company_document_uploaded();

create or replace function private.on_company_link_added() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.source is distinct from 'manual' then return new; end if; -- 시트에서 가져온 링크(일괄)는 알리지 않음
  begin
    perform private.notify_company_upload(new.company_id, coalesce((select auth.uid()), new.created_by),
      private.category_label(new.category) || ' Drive 링크' || case when new.version > 1 then ' V' || new.version else '' end, new.title,
      case when new.category in ('ai_report','review_opinion') then 'out' else 'file' end);
  exception when others then null;
  end;
  return new;
end;
$$;
drop trigger if exists company_link_added_notify on public.company_document_links;
create trigger company_link_added_notify after insert on public.company_document_links
  for each row execute function private.on_company_link_added();

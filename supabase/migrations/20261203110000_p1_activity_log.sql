-- 사용자 활동 기록과 되돌리기.
-- 업무 테이블의 생성·수정·삭제를 트리거로 남기고(변경 전/후 행), 관리자가 한 동작(같은 트랜잭션) 단위로 되돌린다.
-- 경영체 자료 파일은 삭제 대신 {회사}/trash/... 로 옮겨 두어 되돌릴 수 있게 한다.

create table if not exists public.activity_log (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  tx_id bigint not null default txid_current(),
  actor_id uuid references public.profiles(id) on delete set null,
  table_name text not null,
  row_id text not null,
  company_id uuid,
  action text not null check (action in ('INSERT','UPDATE','DELETE')),
  old_row jsonb,
  new_row jsonb,
  changed_keys text[],
  revert_of bigint references public.activity_log(id) on delete set null,
  reverted_at timestamptz,
  reverted_by uuid references public.profiles(id) on delete set null
);
create index if not exists activity_log_created_idx on public.activity_log (created_at desc);
create index if not exists activity_log_tx_idx on public.activity_log (tx_id);
create index if not exists activity_log_company_idx on public.activity_log (company_id, created_at desc);
create index if not exists activity_log_actor_idx on public.activity_log (actor_id, created_at desc);

alter table public.activity_log enable row level security;
create policy activity_log_admin_read on public.activity_log
  for select to authenticated using ((select private.current_app_role()) in ('host','admin'));
grant select on public.activity_log to authenticated;

create or replace function private.log_activity() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  o jsonb; n jsonb; keys text[]; rid text; cid uuid; tname text := tg_table_name; head text;
  rev bigint := nullif(current_setting('app.revert_of', true), '')::bigint;
begin
  if tg_op <> 'INSERT' then o := to_jsonb(old); end if;
  if tg_op <> 'DELETE' then n := to_jsonb(new); end if;
  if tg_table_schema = 'storage' then
    if coalesce(n->>'bucket_id', o->>'bucket_id') <> 'company-documents' then return null; end if;
    tname := 'storage.objects';
    if o is not null then o := jsonb_build_object('id', o->'id', 'name', o->'name', 'owner_id', o->'owner_id', 'size', o->'metadata'->'size', 'mimetype', o->'metadata'->'mimetype'); end if;
    if n is not null then n := jsonb_build_object('id', n->'id', 'name', n->'name', 'owner_id', n->'owner_id', 'size', n->'metadata'->'size', 'mimetype', n->'metadata'->'mimetype'); end if;
  end if;
  if tg_op = 'UPDATE' then
    select array_agg(k order by k) into keys from jsonb_object_keys(n) k
     where k not in ('updated_at','updated_by','size','mimetype') and (o->k) is distinct from (n->k);
    if keys is null then return null; end if;
  end if;
  rid := coalesce(n->>'id', o->>'id', n->>'company_id', o->>'company_id');
  if tname = 'companies' then cid := rid::uuid;
  elsif tname = 'storage.objects' then
    head := split_part(coalesce(n->>'name', o->>'name'), '/', 1);
    if head ~* '^[0-9a-f-]{36}$' then cid := head::uuid; end if;
  elsif coalesce(n->>'company_id', o->>'company_id') ~* '^[0-9a-f-]{36}$' then
    cid := coalesce(n->>'company_id', o->>'company_id')::uuid;
  end if;
  insert into public.activity_log (actor_id, table_name, row_id, company_id, action, old_row, new_row, changed_keys, revert_of)
  values ((select auth.uid()), tname, rid, cid, tg_op, o, n, keys, rev);
  return null;
end $$;

do $$
declare t text;
begin
  foreach t in array array['companies','company_admin_private','consultation_sessions','company_document_links','ir_events','profiles'] loop
    execute format('drop trigger if exists activity_log_trg on public.%I', t);
    execute format('create trigger activity_log_trg after insert or update or delete on public.%I for each row execute function private.log_activity()', t);
  end loop;
end $$;
drop trigger if exists activity_log_trg on storage.objects;
create trigger activity_log_trg after insert or update or delete on storage.objects
  for each row execute function private.log_activity();

-- 한 기록이 속한 동작(같은 트랜잭션)의 DB 변경을 최신 것부터 되돌린다. 파일 이동은 서버 API가 처리한다.
create or replace function public.revert_activity(p_id bigint) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  role_name text := (select private.current_app_role())::text;
  target public.activity_log; e public.activity_log;
  pk text; cur jsonb; k text; cols text; vals text; n int; total int := 0;
begin
  if role_name is null or role_name not in ('host','admin') then raise exception '관리자만 되돌릴 수 있습니다.' using errcode = '42501'; end if;
  select * into target from public.activity_log where id = p_id;
  if not found then raise exception '기록을 찾을 수 없습니다.' using errcode = 'P0002'; end if;
  perform set_config('app.revert_of', p_id::text, true);
  for e in select * from public.activity_log
            where tx_id = target.tx_id and reverted_at is null and table_name <> 'storage.objects'
              and created_at between target.created_at - interval '1 day' and target.created_at + interval '1 day'
            order by id desc for update loop
    if e.table_name not in ('companies','company_admin_private','consultation_sessions','company_document_links','ir_events','profiles') then
      raise exception '되돌릴 수 없는 기록입니다.' using errcode = '22023';
    end if;
    if e.table_name = 'profiles' and role_name <> 'host' then raise exception '계정 권한 변경은 소유자(host)만 되돌릴 수 있습니다.' using errcode = '42501'; end if;
    pk := case when e.table_name = 'company_admin_private' then 'company_id' else 'id' end;
    if e.action = 'INSERT' then
      execute format('delete from public.%I where %I::text = $1', e.table_name, pk) using e.row_id;
    elsif e.action = 'DELETE' then
      select string_agg(format('%I', c.column_name), ',' order by c.ordinal_position),
             string_agg(format('%I = excluded.%I', c.column_name, c.column_name), ',' order by c.ordinal_position)
        into cols, vals
        from information_schema.columns c
       where c.table_schema = 'public' and c.table_name = e.table_name and e.old_row ? c.column_name;
      execute format('insert into public.%I (%s) select %s from jsonb_populate_record(null::public.%I, $1) on conflict (%I) do update set %s',
        e.table_name, cols, cols, e.table_name, pk, vals) using e.old_row;
    else
      execute format('select to_jsonb(t) from public.%I t where %I::text = $1', e.table_name, pk) into cur using e.row_id;
      if cur is null then raise exception '항목이 이미 삭제되어 수정 내용을 되돌릴 수 없습니다. 삭제 기록을 먼저 되돌려 주세요.' using errcode = '40001'; end if;
      foreach k in array e.changed_keys loop
        if (cur->k) is distinct from (e.new_row->k) then
          raise exception '이후에 같은 항목(%)이 다시 바뀌었습니다. 더 최근 기록부터 되돌려 주세요.', k using errcode = '40001';
        end if;
      end loop;
      select string_agg(format('%I', x), ','), string_agg(format('r.%I', x), ',') into cols, vals from unnest(e.changed_keys) x;
      execute format('update public.%I t set (%s) = (select %s from jsonb_populate_record(null::public.%I, $1) r) where t.%I::text = $2',
        e.table_name, cols, vals, e.table_name, pk) using e.old_row, e.row_id;
    end if;
    update public.activity_log set reverted_at = now(), reverted_by = (select auth.uid()) where id = e.id;
    total := total + 1;
  end loop;
  perform set_config('app.revert_of', '', true);
  return total;
end $$;
revoke all on function public.revert_activity(bigint) from public, anon;
grant execute on function public.revert_activity(bigint) to authenticated;

-- 서버가 파일을 원래 자리로 옮긴 뒤 기록을 '되돌림'으로 표시한다.
create or replace function public.mark_activity_reverted(p_id bigint) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if (select private.current_app_role()) is null or (select private.current_app_role())::text not in ('host','admin') then
    raise exception '관리자만 되돌릴 수 있습니다.' using errcode = '42501';
  end if;
  update public.activity_log set reverted_at = now(), reverted_by = (select auth.uid())
   where id = p_id and table_name = 'storage.objects' and reverted_at is null;
end $$;
revoke all on function public.mark_activity_reverted(bigint) from public, anon;
grant execute on function public.mark_activity_reverted(bigint) to authenticated;

-- 경영체 자료 휴지통: {회사}/trash/{시각}/{구분}/{파일}
create policy p1_company_documents_trash_read on storage.objects for select to authenticated using (
  bucket_id = 'company-documents' and split_part(name, '/', 1) ~* '^[0-9a-f-]{36}$' and split_part(name, '/', 2) = 'trash'
  and exists (select 1 from public.companies c join public.profiles p on p.id = (select auth.uid())
              where c.id = split_part(objects.name, '/', 1)::uuid and p.active and p.approved
                and ((select private.current_app_role()) in ('host','admin') or objects.owner_id = (select auth.uid())::text)));
create policy p1_company_documents_trash_insert on storage.objects for insert to authenticated with check (
  bucket_id = 'company-documents' and split_part(name, '/', 1) ~* '^[0-9a-f-]{36}$' and split_part(name, '/', 2) = 'trash'
  and exists (select 1 from public.companies c join public.profiles p on p.id = (select auth.uid())
              where c.id = split_part(objects.name, '/', 1)::uuid and p.active and p.approved
                and ((select private.current_app_role()) in ('host','admin')
                     or ((select private.current_app_role()) = 'user' and ((p.user_kind = 'consultant' and c.assigned_consultant_id = p.id) or (p.user_kind = 'client' and p.company_id = c.id))))));
create policy p1_company_documents_move on storage.objects for update to authenticated using (
  bucket_id = 'company-documents' and split_part(name, '/', 1) ~* '^[0-9a-f-]{36}$'
  and split_part(name, '/', 2) in ('trash','ir_materials','business_plan','diagnosis_report','consulting_report_1','consulting_report_2','consulting_report_3','performance_confirmation','other')
  and exists (select 1 from public.companies c join public.profiles p on p.id = (select auth.uid())
              where c.id = split_part(objects.name, '/', 1)::uuid and p.active and p.approved
                and ((select private.current_app_role()) in ('host','admin')
                     or (objects.owner_id = (select auth.uid())::text and (select private.current_app_role()) = 'user'
                         and ((p.user_kind = 'consultant' and c.assigned_consultant_id = p.id) or (p.user_kind = 'client' and p.company_id = c.id))))))
 with check (
  bucket_id = 'company-documents' and split_part(name, '/', 1) ~* '^[0-9a-f-]{36}$'
  and split_part(name, '/', 2) in ('trash','ir_materials','business_plan','diagnosis_report','consulting_report_1','consulting_report_2','consulting_report_3','performance_confirmation','other')
  and exists (select 1 from public.companies c join public.profiles p on p.id = (select auth.uid())
              where c.id = split_part(objects.name, '/', 1)::uuid and p.active and p.approved
                and ((select private.current_app_role()) in ('host','admin')
                     or ((select private.current_app_role()) = 'user' and ((p.user_kind = 'consultant' and c.assigned_consultant_id = p.id) or (p.user_kind = 'client' and p.company_id = c.id))))));

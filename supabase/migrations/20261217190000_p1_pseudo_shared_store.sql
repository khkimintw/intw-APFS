-- 가상 화면(Pseudo) 공유 저장소: 가상 화면에서 한 모든 일(추가·수정·삭제·메일 기록·응답·설정 …)을 관리자끼리 함께 본다.
-- 실제 업무 표와는 완전히 따로다. 기록 단위(collection, id)로 저장하고, version(순번)으로 '그 뒤에 바뀐 것'만 받아 간다(modules/pseudoSync.js).
-- 지우는 길은 관리자의 '예시로 되돌리기'뿐이고, 되돌리기·복원 전에는 항상 백업(pseudo_backups)을 남긴다.
-- 가상 화면은 관리자(host/admin)만 켤 수 있으므로 읽기·쓰기도 관리자만. 변경이 잦아 activity_log는 달지 않는다.
-- 여러 번 실행해도 안전하다.

create sequence if not exists public.pseudo_records_version_seq;

create table if not exists public.pseudo_records (
  collection text not null check (collection ~ '^[A-Za-z_][A-Za-z0-9_]{0,59}$'),
  id text not null check (char_length(id) between 1 and 200),
  data jsonb not null default 'null'::jsonb check (pg_column_size(data) <= 2000000),
  deleted boolean not null default false,
  version bigint not null default nextval('public.pseudo_records_version_seq'),
  updated_by uuid references public.profiles(id) on delete set null default auth.uid(),
  updated_at timestamptz not null default now(),
  primary key (collection, id)
);
create index if not exists pseudo_records_version_idx on public.pseudo_records (version);

-- 바뀔 때마다 새 순번·시각·바꾼 사람
create or replace function private.pseudo_records_touch() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.version := nextval('public.pseudo_records_version_seq');
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end $$;
drop trigger if exists pseudo_records_touch on public.pseudo_records;
create trigger pseudo_records_touch before update on public.pseudo_records for each row execute function private.pseudo_records_touch();

-- 되돌리기·복원 전 백업(공유 가상 데이터 전체). 최근 것만 남긴다.
create table if not exists public.pseudo_backups (
  id uuid primary key default gen_random_uuid(),
  reason text not null default '' check (char_length(reason) <= 100),
  record_count integer not null default 0,
  rows jsonb not null default '[]'::jsonb,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists pseudo_backups_created_idx on public.pseudo_backups (created_at desc);

alter table public.pseudo_records enable row level security;
alter table public.pseudo_backups enable row level security;
revoke all on public.pseudo_records, public.pseudo_backups from public, anon, authenticated;
grant select on public.pseudo_records to authenticated;
grant insert (collection, id, data, deleted) on public.pseudo_records to authenticated;
grant update (data, deleted) on public.pseudo_records to authenticated;
grant usage on sequence public.pseudo_records_version_seq to authenticated;
grant select on public.pseudo_backups to authenticated;
grant insert (reason, record_count, rows) on public.pseudo_backups to authenticated;
grant delete on public.pseudo_backups to authenticated;

drop policy if exists pseudo_records_admin on public.pseudo_records;
create policy pseudo_records_admin on public.pseudo_records for all to authenticated
  using ((select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role))
  with check ((select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role));
drop policy if exists pseudo_backups_admin on public.pseudo_backups;
create policy pseudo_backups_admin on public.pseudo_backups for all to authenticated
  using ((select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role))
  with check ((select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role));

-- 기록 묶음 올리기(추가·수정·지움 표시). 같은 기록은 나중에 온 것이 이긴다. 돌려주는 값: 지금 가장 큰 순번.
create or replace function public.pseudo_sync_apply(p_rows jsonb) returns bigint
language plpgsql security invoker set search_path = '' as $$
begin
  if (select private.current_app_role()) is distinct from 'host'::public.app_role and (select private.current_app_role()) is distinct from 'admin'::public.app_role then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 400 then raise exception 'invalid rows' using errcode = '22023'; end if;
  insert into public.pseudo_records (collection, id, data, deleted)
  select r->>'collection', r->>'id', case when coalesce((r->>'deleted')::boolean, false) then 'null'::jsonb else coalesce(r->'data', 'null'::jsonb) end, coalesce((r->>'deleted')::boolean, false)
  from jsonb_array_elements(p_rows) r
  on conflict (collection, id) do update set data = excluded.data, deleted = excluded.deleted;
  return (select coalesce(max(version), 0) from public.pseudo_records);
end $$;

-- 지금 상태를 백업에 남긴다(되돌리기·복원 전). 최근 20개만 둔다.
create or replace function private.pseudo_backup_now(p_reason text) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare v_id uuid;
begin
  insert into public.pseudo_backups (reason, record_count, rows)
  select left(coalesce(p_reason, ''), 100), count(*), coalesce(jsonb_agg(jsonb_build_object('collection', collection, 'id', id, 'data', data)), '[]'::jsonb)
  from public.pseudo_records where not deleted
  returning id into v_id;
  delete from public.pseudo_backups where id in (select id from public.pseudo_backups order by created_at desc offset 20);
  return v_id;
end $$;

-- 예시로 되돌리기: 먼저 백업 → 모든 기록을 지움 표시 → 받은 기록(예시 데이터 첫 묶음)을 넣는다. 나머지 묶음은 pseudo_sync_apply로.
create or replace function public.pseudo_sync_reset(p_rows jsonb, p_reason text default '예시로 되돌리기') returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare v_backup uuid;
begin
  if (select private.current_app_role()) is distinct from 'host'::public.app_role and (select private.current_app_role()) is distinct from 'admin'::public.app_role then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  v_backup := private.pseudo_backup_now(p_reason);
  update public.pseudo_records set deleted = true, data = 'null'::jsonb where not deleted;
  return jsonb_build_object('backup_id', v_backup, 'version', public.pseudo_sync_apply(coalesce(p_rows, '[]'::jsonb)));
end $$;

-- 백업으로 되돌리기(되돌리기 취소 등). 7일 안의 백업만. 되돌리기 전 지금 상태도 백업한다.
create or replace function public.pseudo_sync_restore(p_backup uuid) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare v_rows jsonb; v_backup uuid; r jsonb;
begin
  if (select private.current_app_role()) is distinct from 'host'::public.app_role and (select private.current_app_role()) is distinct from 'admin'::public.app_role then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select rows into v_rows from public.pseudo_backups where id = p_backup and created_at > now() - interval '7 days';
  if v_rows is null then raise exception 'backup not found' using errcode = 'P0002'; end if;
  v_backup := private.pseudo_backup_now('되돌리기 전 자동 백업');
  update public.pseudo_records set deleted = true, data = 'null'::jsonb where not deleted;
  insert into public.pseudo_records (collection, id, data, deleted)
  select x->>'collection', x->>'id', coalesce(x->'data', 'null'::jsonb), false from jsonb_array_elements(v_rows) x
  on conflict (collection, id) do update set data = excluded.data, deleted = false;
  return jsonb_build_object('backup_id', v_backup, 'restored', jsonb_array_length(v_rows), 'version', (select coalesce(max(version), 0) from public.pseudo_records));
end $$;

revoke all on function public.pseudo_sync_apply(jsonb), public.pseudo_sync_reset(jsonb, text), public.pseudo_sync_restore(uuid), private.pseudo_backup_now(text), private.pseudo_records_touch() from public, anon;
grant execute on function public.pseudo_sync_apply(jsonb), public.pseudo_sync_reset(jsonb, text), public.pseudo_sync_restore(uuid) to authenticated;
grant execute on function private.pseudo_backup_now(text), private.pseudo_records_touch() to authenticated;

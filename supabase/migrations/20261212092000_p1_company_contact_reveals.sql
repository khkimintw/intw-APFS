-- 경영체 연락처 보기: 대표자·담당자 번호를 한 번에 열고, 누가 언제 열었는지 남긴다.
-- 관리자(host·admin)는 모든 경영체, 컨설턴트는 담당 경영체만 열 수 있다.
-- 기록은 함수 안에서만 남기므로 클라이언트가 직접 쓰거나 고칠 수 없다.

create table if not exists public.company_contact_reveals (
  id bigint generated always as identity primary key,
  company_id uuid not null references public.companies(id) on delete cascade,
  actor_id uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists company_contact_reveals_company_idx
  on public.company_contact_reveals (company_id, created_at desc);
create index if not exists company_contact_reveals_actor_idx
  on public.company_contact_reveals (actor_id, created_at desc);

alter table public.company_contact_reveals enable row level security;
revoke all on public.company_contact_reveals from public, anon, authenticated;
grant select on public.company_contact_reveals to authenticated;
drop policy if exists company_contact_reveals_admin_read on public.company_contact_reveals;
create policy company_contact_reveals_admin_read on public.company_contact_reveals
for select to authenticated
using ((select private.current_app_role()) in ('host'::app_role, 'admin'::app_role));

create or replace function public.reveal_company_contacts(p_company_id uuid)
returns table (
  representative_name text,
  representative_phone text,
  contact_name text,
  contact_phone text,
  revealed_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  role_name text := (select private.current_app_role())::text;
  ts timestamptz := now();
begin
  if role_name is null then
    raise exception '연락처를 볼 권한이 없습니다.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.companies c where c.id = p_company_id) then
    raise exception '경영체를 찾을 수 없습니다.' using errcode = 'P0002';
  end if;
  if not (role_name in ('host', 'admin') or private.is_company_assigned(p_company_id)) then
    raise exception '연락처를 볼 권한이 없습니다.' using errcode = '42501';
  end if;
  insert into public.company_contact_reveals (company_id, actor_id, created_at)
  values (p_company_id, auth.uid(), ts);
  return query
    select
      coalesce(nullif(btrim(p.representative_name), ''), nullif(btrim(c.representative_name), '')),
      coalesce(nullif(btrim(p.representative_phone), ''), nullif(btrim(c.representative_phone), '')),
      nullif(btrim(p.contact_name), ''),
      nullif(btrim(p.contact_phone), ''),
      ts
    from public.companies c
    left join public.company_admin_private p on p.company_id = c.id
    where c.id = p_company_id;
end;
$$;
revoke all on function public.reveal_company_contacts(uuid) from public, anon;
grant execute on function public.reveal_company_contacts(uuid) to authenticated;

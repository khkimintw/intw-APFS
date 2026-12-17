-- 경영체 분류(대구분·소구분)와 창업 연혁 구간.
-- 대구분·소구분: 예전 엑셀 원본 항목(source_payload)에 있던 값을 열로 옮겨 화면에서 고르고 고칠 수 있게 한다.
-- startup_stage: 비워 두면 화면이 설립연도로 자동 계산한다. 직접 고르면 그 값을 쓴다.
alter table public.companies
  add column if not exists category_major text,
  add column if not exists category_minor text,
  add column if not exists startup_stage text;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'companies_startup_stage_check') then
    alter table public.companies add constraint companies_startup_stage_check
      check (startup_stage is null or startup_stage in ('1~3년 미만','4~7년 이내','7년 이상'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'companies_category_len_check') then
    alter table public.companies add constraint companies_category_len_check
      check (coalesce(length(category_major),0) <= 100 and coalesce(length(category_minor),0) <= 100);
  end if;
end $$;

-- 다른 업무 열과 같은 권한(읽기는 열 단위 권한)
grant select (category_major, category_minor, startup_stage) on public.companies to authenticated;

-- 예전 엑셀 값 옮기기(줄바꿈·여러 칸 공백은 한 칸으로)
update public.companies c set
  category_major = coalesce(c.category_major, nullif(btrim(regexp_replace(p.source_payload->>'대구분', '\s+', ' ', 'g')), '')),
  category_minor = coalesce(c.category_minor, nullif(btrim(regexp_replace(p.source_payload->>'소구분', '\s+', ' ', 'g')), ''))
from public.company_admin_private p
where p.company_id = c.id
  and (coalesce(p.source_payload->>'대구분','') <> '' or coalesce(p.source_payload->>'소구분','') <> '')
  and (c.category_major is null or c.category_minor is null);

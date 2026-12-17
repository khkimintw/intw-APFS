-- 단가 표 하나로: 회차 종류 × 권역(수도권/지방) × 용도(외부용=농금원 청구 / 내부용=인트윈 내부 지급).
-- 앞 마이그레이션의 settlement_internal_rates(내부용만, 비어 있음)를 대신한다. 관리자만 읽고 쓴다.
drop table if exists public.settlement_internal_rates;

create table if not exists public.settlement_rates (
  audience text not null check (audience in ('external','internal')),
  kind text not null check (kind in ('diagnosis','consulting','consultingRemote','irDeck','presentation')),
  region text not null check (region in ('capital','local')),
  amount integer not null check (amount between 0 and 100000000),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null,
  primary key (audience, kind, region)
);
drop trigger if exists settlement_rates_touch on public.settlement_rates;
create trigger settlement_rates_touch before insert or update on public.settlement_rates
  for each row execute function private.settlement_internal_touch();

alter table public.settlement_rates enable row level security;
revoke all on public.settlement_rates from public, anon, authenticated;
grant select, insert, update, delete on public.settlement_rates to authenticated;
drop policy if exists settlement_rates_admin on public.settlement_rates;
create policy settlement_rates_admin on public.settlement_rates for all to authenticated
  using ((select private.current_app_role()) in ('host','admin'))
  with check ((select private.current_app_role()) in ('host','admin'));

-- 외부용 기본값 = 청구내역 단가(권역 같음). 내부용은 관리자가 정한다.
insert into public.settlement_rates (audience, kind, region, amount)
select 'external', k.kind, r.region, k.amount
from (values ('diagnosis',420000),('consulting',420000),('consultingRemote',210000),('irDeck',420000),('presentation',3560000)) k(kind, amount)
cross join (values ('capital'),('local')) r(region)
on conflict do nothing;

-- 내부용(컨설턴트 지급) 금액. 관리자만 읽고 쓴다.
-- * settlement_internal_rates: 회차 종류별 기본 단가(진단 / 대면 컨설팅 / 비대면 컨설팅).
-- * settlement_internal_items: 분기별 항목.
--   session_id가 있으면 그 회차의 금액을 기본 단가 대신 이 금액으로(회차당 한 줄),
--   없으면 컨설턴트에게 따로 더하는(빼는) 항목(교통비, 조정 등, 음수 허용).

create table if not exists public.settlement_internal_rates (
  kind text primary key check (kind in ('diagnosis','consulting','consultingRemote')),
  amount integer not null check (amount between 0 and 100000000),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null
);

create table if not exists public.settlement_internal_items (
  id uuid primary key default gen_random_uuid(),
  quarter text not null check (quarter ~ '^\d{4}-Q[1-4]$'),
  session_id uuid unique references public.consultation_sessions(id) on delete cascade,
  consultant_id uuid references public.consultants(id) on delete cascade,
  label text not null default '' check (char_length(label) <= 80),
  amount integer not null check (amount between -100000000 and 100000000),
  note text check (note is null or char_length(note) <= 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null,
  check (session_id is not null or consultant_id is not null)
);
create index if not exists settlement_internal_items_quarter_idx on public.settlement_internal_items (quarter);
create index if not exists settlement_internal_items_consultant_idx on public.settlement_internal_items (consultant_id);

create or replace function private.settlement_internal_touch() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end $$;
drop trigger if exists settlement_internal_rates_touch on public.settlement_internal_rates;
create trigger settlement_internal_rates_touch before insert or update on public.settlement_internal_rates
  for each row execute function private.settlement_internal_touch();
drop trigger if exists settlement_internal_items_touch on public.settlement_internal_items;
create trigger settlement_internal_items_touch before insert or update on public.settlement_internal_items
  for each row execute function private.settlement_internal_touch();

alter table public.settlement_internal_rates enable row level security;
alter table public.settlement_internal_items enable row level security;
revoke all on public.settlement_internal_rates, public.settlement_internal_items from public, anon, authenticated;
grant select, insert, update, delete on public.settlement_internal_rates, public.settlement_internal_items to authenticated;

create policy settlement_internal_rates_admin on public.settlement_internal_rates for all to authenticated
  using ((select private.current_app_role()) in ('host','admin'))
  with check ((select private.current_app_role()) in ('host','admin'));
create policy settlement_internal_items_admin on public.settlement_internal_items for all to authenticated
  using ((select private.current_app_role()) in ('host','admin'))
  with check ((select private.current_app_role()) in ('host','admin'));

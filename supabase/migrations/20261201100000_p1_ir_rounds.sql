-- IR 회차 일정(9회차 IR 발표, 10회차 IR 자료 마감, 투자사 미팅 등)과 기업별 IR 회차
create table public.ir_events (
  id uuid primary key default gen_random_uuid(),
  round_number integer check (round_number between 1 and 999),
  kind text not null check (kind in ('presentation', 'deadline', 'rehearsal', 'meeting')),
  title text check (char_length(title) <= 120),
  starts_at timestamptz not null,
  note text check (char_length(note) <= 2000),
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index ir_events_starts_idx on public.ir_events(starts_at);
alter table public.ir_events enable row level security;
revoke all on public.ir_events from public, anon, authenticated;
grant select, delete on public.ir_events to authenticated;
grant insert (round_number, kind, title, starts_at, note) on public.ir_events to authenticated;
grant update (round_number, kind, title, starts_at, note, updated_at) on public.ir_events to authenticated;
create policy ir_events_admin_all on public.ir_events for all to authenticated
  using ((select private.current_app_role()) in ('host', 'admin'))
  with check ((select private.current_app_role()) in ('host', 'admin'));

alter table public.companies add column ir_round integer check (ir_round between 1 and 999);
grant select (ir_round), update (ir_round) on public.companies to authenticated;

create table public.company_ai_report_runs (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  actor_id uuid references public.profiles(id) on delete set null default auth.uid(),
  status text not null default 'running' check (status in ('running', 'completed', 'failed')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  report jsonb
);
create index company_ai_report_runs_company_idx on public.company_ai_report_runs(company_id, started_at desc);
alter table public.company_ai_report_runs enable row level security;
revoke all on public.company_ai_report_runs from public, anon, authenticated;
grant select on public.company_ai_report_runs to authenticated;
grant insert (company_id), update (status, finished_at, report) on public.company_ai_report_runs to authenticated;
create policy company_ai_runs_read on public.company_ai_report_runs for select to authenticated using (
  (select private.current_app_role()) in ('host', 'admin') or private.is_company_assigned(company_id)
);
create policy company_ai_runs_insert on public.company_ai_report_runs for insert to authenticated with check (
  actor_id = (select auth.uid()) and ((select private.current_app_role()) in ('host', 'admin') or private.is_company_assigned(company_id))
);
create policy company_ai_runs_update on public.company_ai_report_runs for update to authenticated using (
  actor_id = (select auth.uid()) and status = 'running'
  and ((select private.current_app_role()) in ('host', 'admin') or private.is_company_assigned(company_id))
) with check (
  actor_id = (select auth.uid()) and status in ('completed', 'failed')
  and ((select private.current_app_role()) in ('host', 'admin') or private.is_company_assigned(company_id))
);

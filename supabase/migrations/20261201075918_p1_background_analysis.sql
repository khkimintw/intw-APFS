alter table public.company_ai_report_runs
  alter column company_id drop not null,
  add column pseudo_company_key text,
  add constraint company_ai_runs_scope_check check (
    (company_id is not null and pseudo_company_key is null)
    or (company_id is null and pseudo_company_key is not null and pseudo_company_key ~ '^p-[A-Za-z0-9-]{1,95}$')
  ),
  drop constraint company_ai_report_runs_status_check,
  add constraint company_ai_report_runs_status_check check (status in ('queued','running','completed','failed'));

create index company_ai_runs_pseudo_recent_idx on public.company_ai_report_runs(actor_id,pseudo_company_key,started_at desc)
  where pseudo_company_key is not null;
grant insert (pseudo_company_key,status) on public.company_ai_report_runs to authenticated;

drop policy company_ai_runs_read on public.company_ai_report_runs;
drop policy company_ai_runs_insert on public.company_ai_report_runs;
drop policy company_ai_runs_update on public.company_ai_report_runs;

create policy company_ai_runs_read on public.company_ai_report_runs for select to authenticated using (
  (company_id is not null and ((select private.current_app_role()) in ('host','admin') or private.is_company_assigned(company_id)))
  or (pseudo_company_key is not null and actor_id=(select auth.uid()) and (select private.current_app_role()) in ('host','admin'))
);
create policy company_ai_runs_insert on public.company_ai_report_runs for insert to authenticated with check (
  actor_id=(select auth.uid()) and status in ('queued','running') and
  ((company_id is not null and private.is_company_assigned(company_id)) or (select private.current_app_role()) in ('host','admin'))
);
create policy company_ai_runs_update on public.company_ai_report_runs for update to authenticated using (
  actor_id=(select auth.uid()) and status in ('queued','running') and
  ((company_id is not null and private.is_company_assigned(company_id)) or (select private.current_app_role()) in ('host','admin'))
) with check (
  actor_id=(select auth.uid()) and status in ('running','completed','failed') and
  ((company_id is not null and private.is_company_assigned(company_id)) or (select private.current_app_role()) in ('host','admin'))
);

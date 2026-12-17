-- 유선상담 횟수 기록(통화 기록)을 관리자가 지울 수 있게 한다(잘못 누른 체크 바로잡기).
grant delete on public.company_call_logs to authenticated;
drop policy if exists company_call_logs_admin_delete on public.company_call_logs;
create policy company_call_logs_admin_delete on public.company_call_logs
for delete to authenticated
using ((select private.current_app_role()) in ('host'::app_role, 'admin'::app_role));

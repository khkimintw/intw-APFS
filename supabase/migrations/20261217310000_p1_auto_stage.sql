-- 진행 단계 자동 진행(앞으로만, 포기·완료·등록 검토는 건드리지 않는다)
--  · 컨설턴트를 배정하면: 배정 대기 → 진단 중
--  · 기업진단 보고서가 올라오면: 배정 대기/진단 중 → 컨설팅 중
--  · 컨설팅 보고서가 3회차까지 올라오면: → 보고서 검수
--  · 완료는 관리자가 월간 보고서(ZIP 내려받기·발송)를 처리할 때 화면에서 바꾼다.

create or replace function private.auto_stage_from_reports(p_company uuid) returns void
language plpgsql security definer set search_path to 'pg_catalog','public' as $$
declare v_status text; v_diag boolean; v_round integer; v_target text;
begin
  select status into v_status from public.companies where id = p_company;
  if v_status is null or v_status not in ('배정 대기','진단 중','컨설팅 중') then return; end if;
  select bool_or(kind = 'diagnosis'), max(case when kind = 'consulting' then round_completed end)
    into v_diag, v_round from public.consulting_report_versions where company_id = p_company;
  v_target := v_status;
  if coalesce(v_diag,false) and v_status in ('배정 대기','진단 중') then v_target := '컨설팅 중'; end if;
  if coalesce(v_round,0) >= 3 and (v_target = '컨설팅 중' or coalesce(v_diag,false)) then v_target := '보고서 검수'; end if;
  if v_target <> v_status then
    update public.companies set status = v_target where id = p_company and status = v_status;
  end if;
end $$;
revoke all on function private.auto_stage_from_reports(uuid) from public, anon, authenticated;

create or replace function private.auto_stage_on_report() returns trigger
language plpgsql security definer set search_path to 'pg_catalog','public' as $$
begin
  perform private.auto_stage_from_reports(new.company_id);
  return new;
end $$;
drop trigger if exists consulting_report_versions_auto_stage on public.consulting_report_versions;
create trigger consulting_report_versions_auto_stage after insert on public.consulting_report_versions
  for each row execute function private.auto_stage_on_report();

-- 배정: 경영체 행에 담당이 새로 들어오면
create or replace function private.auto_stage_on_assign() returns trigger
language plpgsql security definer set search_path to 'pg_catalog','public' as $$
begin
  if new.status = '배정 대기'
     and coalesce(new.consultant_id::text, new.assigned_consultant_id::text, '') <> ''
     and (tg_op = 'INSERT' or coalesce(old.consultant_id::text, old.assigned_consultant_id::text, '') = '') then
    new.status := '진단 중';
  end if;
  return new;
end $$;
drop trigger if exists companies_auto_stage_on_assign on public.companies;
create trigger companies_auto_stage_on_assign before insert or update of consultant_id, assigned_consultant_id on public.companies
  for each row execute function private.auto_stage_on_assign();

-- 배정(여러 컨설턴트 표)으로 들어온 경우
create or replace function private.auto_stage_on_assignment_row() returns trigger
language plpgsql security definer set search_path to 'pg_catalog','public' as $$
begin
  update public.companies set status = '진단 중' where id = new.company_id and status = '배정 대기';
  return new;
end $$;
drop trigger if exists company_assignments_auto_stage on public.company_assignments;
create trigger company_assignments_auto_stage after insert on public.company_assignments
  for each row execute function private.auto_stage_on_assignment_row();

-- 업로드 직후(5분 이내)의 변경(IR 직행 회차 지정, 원본 값 채우기)은 업로드의 일부로 보고 되돌리기를 허용한다.
-- 그 뒤에 사람이 고쳤거나 일정이 연결된 경영체가 있으면 여전히 막는다.
create or replace function public.undo_company_import_batch(p_batch_id uuid)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public, private, auth
as $$
declare v_batch public.company_import_batches%rowtype; v_total integer; v_safe integer; v_sessions integer;
begin
  if private.current_app_role() not in ('host'::public.app_role,'admin'::public.app_role) then
    raise exception using errcode='42501', message='admin_required';
  end if;
  select * into v_batch from public.company_import_batches where id=p_batch_id for update;
  if not found then raise exception using errcode='P0002', message='batch_not_found'; end if;
  if v_batch.undone_at is not null then raise exception using errcode='23514', message='batch_already_undone'; end if;
  select count(*) into v_total from public.company_import_events where batch_id=p_batch_id;
  select count(*) into v_safe from public.company_import_events e join public.companies c on c.id=e.company_id
    where e.batch_id=p_batch_id and c.updated_at<=c.created_at+interval '5 minutes';
  select count(*) into v_sessions from public.consultation_sessions s join public.company_import_events e on e.company_id=s.company_id where e.batch_id=p_batch_id;
  if v_total=0 or v_total<>v_safe or v_sessions>0 then
    raise exception using errcode='23514', message='batch_has_changed_or_linked_rows';
  end if;
  delete from public.companies c using public.company_import_events e where e.batch_id=p_batch_id and e.company_id=c.id;
  update public.company_import_batches set undone_at=now() where id=p_batch_id;
  return jsonb_build_object('batch_id',p_batch_id,'deleted',v_total,'undone_at',now());
end;
$$;
revoke all on function public.undo_company_import_batch(uuid) from public, anon;
grant execute on function public.undo_company_import_batch(uuid) to authenticated;

-- 엑셀 업로드(실제 경영체목록 양식)에서 읽은 관리자 전용 항목을 그대로 저장한다.
-- 전에는 import_company_batch가 companies 열만 넣고, 나머지(대표자 생년·성별, 담당자 이름·연락처·메일, 비고, 유선상담 메모)는
-- 트리거가 원본 항목 이름(예전 양식)으로만 찾아서 실제 양식('대표자 메일', '담당자명/직책', '비고' 등)에서는 비어 버렸다.
-- 이제 화면이 정리해 보낸 값(행의 키)을 company_admin_private에 바로 넣는다. 값이 없으면 트리거가 넣은 값을 그대로 둔다.
create or replace function public.import_company_batch(p_rows jsonb, p_filename text default ''::text, p_batch_id uuid default null::uuid, p_received_count integer default null::integer, p_duplicate_count integer default null::integer, p_invalid_count integer default null::integer)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'pg_catalog', 'public', 'private', 'auth'
as $function$
declare
  v_batch uuid := coalesce(p_batch_id,gen_random_uuid()); v_row jsonb; v_name text; v_number text; v_id uuid;
  v_inserted integer := 0; v_duplicates integer := 0; v_invalid integer := 0;
begin
  if private.current_app_role() not in ('host'::public.app_role,'admin'::public.app_role) then
    raise exception using errcode='42501', message='admin_required';
  end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) < 1 or jsonb_array_length(p_rows) > 100 then
    raise exception using errcode='22023', message='batch_size_invalid';
  end if;
  perform pg_advisory_xact_lock(hashtext('apfs-company-import'),hashtext(v_batch::text));
  insert into public.company_import_batches(id,actor_id,source_filename,received_count,duplicate_count,invalid_count)
  values(v_batch,auth.uid(),left(coalesce(p_filename,''),240),coalesce(p_received_count,jsonb_array_length(p_rows)),coalesce(p_duplicate_count,0),coalesce(p_invalid_count,0))
  on conflict(id) do update set
    received_count=greatest(public.company_import_batches.received_count,coalesce(excluded.received_count,0)),
    duplicate_count=greatest(public.company_import_batches.duplicate_count,coalesce(excluded.duplicate_count,0)),
    invalid_count=greatest(public.company_import_batches.invalid_count,coalesce(excluded.invalid_count,0));
  perform set_config('app.company_import_batch_id',v_batch::text,true);
  for v_row in select value from jsonb_array_elements(p_rows) loop
    v_name := nullif(btrim(v_row->>'business_name'),'');
    v_number := regexp_replace(coalesce(v_row->>'business_registration_number',''),'[^0-9]','','g');
    if v_name is null then v_invalid := v_invalid + 1; continue; end if;
    if exists (
      select 1 from public.companies c
      where regexp_replace(lower(coalesce(c.business_name,'')),'[[:space:]\-_.·/:()\[\]]','','g') = regexp_replace(lower(v_name),'[[:space:]\-_.·/:()\[\]]','','g')
         or (length(v_number)=10 and regexp_replace(coalesce(c.business_registration_number,''),'[^0-9]','','g')=v_number)
    ) then v_duplicates := v_duplicates + 1; continue; end if;
    insert into public.companies (
      business_name,business_registration_number,founded_year,theme,program_year,presentation_date,intake_date,status,ir_direct,
      representative_name,representative_phone,representative_email,address,business_summary,revenue_2024,source_payload,reapplicant
    ) values (
      left(v_name,300),nullif(left(coalesce(v_row->>'business_registration_number',''),40),''),nullif(left(coalesce(v_row->>'founded_year',''),10),''),
      nullif(left(coalesce(v_row->>'theme',''),100),''),nullif((nullif(v_row->>'program_year',''))::integer,null),
      nullif(left(coalesce(v_row->>'presentation_date',''),100),''),nullif(left(coalesce(v_row->>'intake_date',''),100),''),
      coalesce(nullif(left(v_row->>'status',100),''),'배정 대기'),coalesce((v_row->>'ir_direct')::boolean,false),
      nullif(left(coalesce(v_row->>'representative_name',''),200),''),nullif(left(coalesce(v_row->>'representative_phone',''),80),''),
      nullif(left(coalesce(v_row->>'representative_email',''),240),''),nullif(left(coalesce(v_row->>'address',''),500),''),
      nullif(left(coalesce(v_row->>'business_summary',''),4000),''),nullif(left(coalesce(v_row->>'revenue_2024',''),100),''),
      coalesce(v_row->'source_payload','{}'::jsonb),nullif(left(coalesce(v_row->>'reapplicant',''),100),'')
    ) returning id into v_id;
    -- 관리자 전용 항목: 화면이 보낸 값이 있으면 그 값으로(없으면 트리거 값 유지)
    insert into public.company_admin_private as p (company_id,representative_birth_year,representative_gender,contact_name,contact_phone,contact_email,notes,intween_notes)
    values (v_id,
      nullif(left(btrim(coalesce(v_row->>'representative_birth_year','')),10),''),
      nullif(left(btrim(coalesce(v_row->>'representative_gender','')),30),''),
      nullif(left(btrim(coalesce(v_row->>'contact_name','')),200),''),
      nullif(left(btrim(coalesce(v_row->>'contact_phone','')),80),''),
      nullif(left(btrim(coalesce(v_row->>'contact_email','')),240),''),
      nullif(left(btrim(coalesce(v_row->>'notes','')),4000),''),
      nullif(left(btrim(coalesce(v_row->>'intween_notes','')),4000),''))
    on conflict (company_id) do update set
      representative_birth_year=coalesce(excluded.representative_birth_year,p.representative_birth_year),
      representative_gender=coalesce(excluded.representative_gender,p.representative_gender),
      contact_name=coalesce(excluded.contact_name,p.contact_name),
      contact_phone=coalesce(excluded.contact_phone,p.contact_phone),
      contact_email=coalesce(excluded.contact_email,p.contact_email),
      notes=coalesce(excluded.notes,p.notes),
      intween_notes=coalesce(excluded.intween_notes,p.intween_notes),
      updated_at=now();
    v_inserted := v_inserted + 1;
  end loop;
  update public.company_import_batches set
    inserted_count=inserted_count+v_inserted,
    duplicate_count=greatest(duplicate_count,coalesce(p_duplicate_count,0))+v_duplicates,
    invalid_count=greatest(invalid_count,coalesce(p_invalid_count,0))+v_invalid
    where id=v_batch;
  return jsonb_build_object('batch_id',v_batch,'received',jsonb_array_length(p_rows),'inserted',v_inserted,'skipped_duplicate',v_duplicates,'invalid',v_invalid);
end;
$function$;

-- 이미 들어온 경영체: 실제 양식 원본 항목에서 비어 있는 관리자 전용 칸을 채운다(있는 값은 건드리지 않음).
update public.company_admin_private p set
  representative_email=coalesce(nullif(btrim(p.representative_email),''),nullif(btrim(p.source_payload->>'대표자 메일'),'')),
  representative_gender=coalesce(nullif(btrim(p.representative_gender),''),nullif(btrim(p.source_payload->>'대표자 성별'),'')),
  contact_name=coalesce(nullif(btrim(p.contact_name),''),nullif(btrim(p.source_payload->>'담당자명/직책'),'')),
  contact_email=coalesce(nullif(btrim(p.contact_email),''),nullif(btrim(p.source_payload->>'담당자 메일'),'')),
  address=coalesce(nullif(btrim(p.address),''),nullif(btrim(p.source_payload->>'상세주소'),'')),
  notes=coalesce(nullif(btrim(p.notes),''),nullif(btrim(p.source_payload->>'비고'),'')),
  intween_notes=coalesce(nullif(btrim(p.intween_notes),''),nullif(btrim(p.source_payload->>'초기 사전 진단(유선 상담)'),'')),
  updated_at=now()
where p.source_payload ?| array['대표자 메일','대표자 성별','담당자명/직책','담당자 메일','상세주소','비고','초기 사전 진단(유선 상담)'];

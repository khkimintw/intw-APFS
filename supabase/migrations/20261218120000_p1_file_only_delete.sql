-- 자료함: Drive 링크로 바꾼 파일은 '파일만 삭제'로 저장소에서 지워 용량을 줄인다.
-- 지금까지는 관리자·올린 사람만 지울 수 있었다. 같은 파일에 Drive 링크 버전(source_kind='file', source_ref=파일 경로)이 하나라도 있으면
-- 내용이 Drive에 남아 있으므로, 그 경영체 자료를 올릴 수 있는 사람(담당 컨설턴트·헤드, 경영체 본인)도 지울 수 있게 정책을 하나 더 둔다(정책은 OR).
-- 여러 번 실행해도 안전하다.
create or replace function private.file_has_drive_link(object_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.company_document_links l
    where l.source_kind = 'file' and l.source_ref = object_name
      and l.company_id::text = split_part(object_name, '/', 1)
  );
$$;
revoke all on function private.file_has_drive_link(text) from public, anon;
grant execute on function private.file_has_drive_link(text) to authenticated;

drop policy if exists p1_company_documents_delete_linked on storage.objects;
create policy p1_company_documents_delete_linked on storage.objects for delete to authenticated using (
  bucket_id = 'company-documents'
  and split_part(name, '/', 1) ~* '^[0-9a-f-]{36}$'
  and split_part(name, '/', 2) = any (array['ir_materials','business_plan','diagnosis_report','consulting_report_1','consulting_report_2','consulting_report_3','performance_confirmation','other'])
  and private.file_has_drive_link(name)
  and exists (
    select 1 from public.companies c join public.profiles p on p.id = (select auth.uid())
    where c.id = split_part(objects.name, '/', 1)::uuid and p.active and p.approved
      and ((select private.current_app_role()) in ('host'::public.app_role, 'admin'::public.app_role)
        or ((select private.current_app_role()) = 'user'::public.app_role
          and ((p.user_kind = 'consultant' and private.can_see_company(c.id)) or (p.user_kind = 'client' and p.company_id = c.id))))
  )
);

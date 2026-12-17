-- 엑셀 원본 항목(source_payload)에 대표자 연락처·메일·이름이 있는데 열이 비어 들어오면 원본 값으로 채운다.
-- (예전 화면·다른 경로로 올려도 '번호 없음'이 되지 않게 하는 안전장치. 값이 있으면 건드리지 않는다.)
create or replace function private.fill_company_rep_from_payload() returns trigger
language plpgsql security definer set search_path to 'pg_catalog','public' as $$
declare v jsonb := coalesce(new.source_payload,'{}'::jsonb);
begin
  if coalesce(btrim(new.representative_phone),'')='' then
    new.representative_phone := nullif(left(btrim(coalesce(v->>'대표자 연락처',v->>'대표자연락처',v->>'대표 핸드폰',v->>'대표자 핸드폰',v->>'대표 연락처',v->>'대표자 전화번호','')),80),'');
  end if;
  if coalesce(btrim(new.representative_email),'')='' then
    new.representative_email := nullif(left(btrim(coalesce(v->>'대표자 메일',v->>'대표자 이메일',v->>'대표 e메일',v->>'대표이메일','')),240),'');
  end if;
  if coalesce(btrim(new.representative_name),'')='' then
    new.representative_name := nullif(left(btrim(coalesce(v->>'대표자',v->>'대표자명',v->>'대표 이름',v->>'대표자 이름','')),200),'');
  end if;
  return new;
end $$;
drop trigger if exists companies_aa_fill_rep_from_payload on public.companies;
create trigger companies_aa_fill_rep_from_payload before insert on public.companies
  for each row execute function private.fill_company_rep_from_payload();

-- 이미 들어온 경영체: 관리자 영역의 빈 대표자 연락처·메일을 원본 값으로 채움
update public.company_admin_private p set
  representative_phone = coalesce(nullif(btrim(p.representative_phone),''), nullif(left(btrim(coalesce(p.source_payload->>'대표자 연락처',p.source_payload->>'대표 핸드폰','')),80),'')),
  representative_email = coalesce(nullif(btrim(p.representative_email),''), nullif(left(btrim(coalesce(p.source_payload->>'대표자 메일',p.source_payload->>'대표 e메일','')),240),''))
where (coalesce(btrim(p.representative_phone),'')='' and coalesce(p.source_payload->>'대표자 연락처',p.source_payload->>'대표 핸드폰','')<>'')
   or (coalesce(btrim(p.representative_email),'')='' and coalesce(p.source_payload->>'대표자 메일',p.source_payload->>'대표 e메일','')<>'');

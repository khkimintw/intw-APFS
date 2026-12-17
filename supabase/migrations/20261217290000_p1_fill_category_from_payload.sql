-- 엑셀로 새로 올린 경영체도 원본 항목(source_payload)의 대구분·소구분을 열에 채운다.
-- (20261217270000은 한 번만 채웠고, 가져오기 RPC는 이 열을 모른다. 값이 있으면 건드리지 않는다.)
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
  if coalesce(btrim(new.category_major),'')='' then
    new.category_major := nullif(left(btrim(regexp_replace(coalesce(v->>'대구분',''),'\s+',' ','g')),100),'');
  end if;
  if coalesce(btrim(new.category_minor),'')='' then
    new.category_minor := nullif(left(btrim(regexp_replace(coalesce(v->>'소구분',''),'\s+',' ','g')),100),'');
  end if;
  return new;
end $$;

-- 그 뒤 들어온 경영체 중 빈 대구분·소구분 채우기(원본 항목은 관리자 영역에 있다)
update public.companies c set
  category_major = coalesce(nullif(btrim(c.category_major),''), nullif(left(btrim(regexp_replace(coalesce(p.source_payload->>'대구분',''),'\s+',' ','g')),100),'')),
  category_minor = coalesce(nullif(btrim(c.category_minor),''), nullif(left(btrim(regexp_replace(coalesce(p.source_payload->>'소구분',''),'\s+',' ','g')),100),''))
from public.company_admin_private p
where p.company_id = c.id
  and ((coalesce(btrim(c.category_major),'')='' and coalesce(btrim(p.source_payload->>'대구분'),'')<>'')
    or (coalesce(btrim(c.category_minor),'')='' and coalesce(btrim(p.source_payload->>'소구분'),'')<>''));

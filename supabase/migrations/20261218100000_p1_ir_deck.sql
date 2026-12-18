-- IR-DECK(디자인) 진행일: 진행한 경영체는 청구할 수 있다(세부 청구내역 '2. 컨설팅' 탭 O열, 단가 표 IR-DECK).
alter table public.companies add column if not exists ir_deck_on date;

-- 담당 컨설턴트·헤드·관리자가 기업 상세에서 체크한다(경영체 정보 전체 수정 권한 없이 이 칸만).
create or replace function public.set_company_ir_deck(target uuid, done_on date)
returns date language plpgsql security definer set search_path = '' as $$
begin
  if not private.can_access_company_documents(target, true) then
    raise exception 'IR-DECK 진행을 바꿀 권한이 없어요.' using errcode = '42501';
  end if;
  if done_on is not null and (done_on < date '2024-01-01' or done_on > (now() at time zone 'Asia/Seoul')::date + 366) then
    raise exception '진행일을 확인해 주세요.' using errcode = '22007';
  end if;
  update public.companies set ir_deck_on = done_on, updated_at = now() where id = target and archived_at is null;
  if not found then raise exception '경영체를 찾지 못했어요.' using errcode = 'P0002'; end if;
  return done_on;
end;
$$;
revoke all on function public.set_company_ir_deck(uuid, date) from public, anon;
grant execute on function public.set_company_ir_deck(uuid, date) to authenticated;

-- companies는 열 단위 SELECT 권한을 쓴다. 새 열을 COMPANY_COLUMNS에 넣으면 꼭 같이 열어야 한다
-- (빠뜨리면 경영체 목록 전체가 '데이터 접근 권한이 없거나…'로 막힌다).
grant select (ir_deck_on) on public.companies to authenticated;

-- 안내 메일 모집 차수를 회차마다 고칠 수 있게: 명단의 '안내 차수'(tier)를 1~20차까지(5차 이상 모집 차수를 더하면 '5차 대상'을 고를 수 있다).
-- 차수 목록 자체는 outreach_campaigns.settings.stages(jsonb)에 저장한다(새 칸·새 권한 없음, 검사는 modules/outreach.js cleanStages).
-- (가상 화면 공유 저장소 표는 다음 단계에서 이 파일에 더한다.)
-- 여러 번 실행해도 안전하다. 적용 순서: 20261215140000_p1_outreach_response_detail.sql 뒤.

alter table public.investor_contacts drop constraint if exists investor_contacts_tier_check;
alter table public.investor_contacts add constraint investor_contacts_tier_check check (tier is null or tier between 1 and 20);

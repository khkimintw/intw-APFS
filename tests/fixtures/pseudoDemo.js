// 테스트 전용: 예전(버전 14까지) 가상 화면 예시 데이터. 실제 가상 화면은 빈 상태로 시작한다(modules/pseudoSeed.js).
// 테스트가 팀·배정·회차·IR 일정이 채워진 상태를 쓰려면 loadPseudoDemo(store)로 이 데이터를 가상 저장소에 넣는다.
import { sampleReport } from '../../modules/pseudoSeed.js';
import { PSEUDO_SEED_VERSION } from '../../modules/pseudoSeed.js';
import { withSeedHashes } from '../../modules/pseudoSync.js';
import { stepById, eventDate, addDays } from '../../modules/outreach.js';
import { koreaDate } from '../../modules/operationsDashboard.js';

export const PSEUDO_KEY = 'apfs-pseudo-v1';
const DAY = 86400000;
const kst = offset => new Date(Date.now() + 9 * 3600000 + offset * DAY).toISOString().slice(0, 10);
const at = (offset, time = '14:00') => new Date(kst(offset) + 'T' + time + ':00+09:00').toISOString();
// 오늘 기준 n번째 다가오는 목요일(0 = 이번 주 목요일 또는 오늘 이후 첫 목요일)
function thursday(n) {
  const today = new Date(kst(0) + 'T00:00:00Z').getUTCDay();
  const first = (4 - today + 7) % 7 || 7;
  return first + n * 7;
}

const C = (id, name, extra) => ({
  id, business_name: name, program_year: 2026, ir_direct: false, source_payload: {},
  created_at: new Date(Date.now() - 20 * DAY).toISOString(), ...extra,
});

function pseudoReportVersions() {
  const at = days => new Date(Date.now() + days * 86400000).toISOString();
  const V = (id, company_id, kind, round, name, days, by = '가상 컨설턴트') => ({ id, company_id, kind, round_completed: kind === 'consulting' ? round : null, file_name: name, file_size: 240000, uploaded_by: 'p-user', uploaded_by_name: by, created_at: at(days) });
  return [
    V('p-rv-1', 'p-company-1', 'diagnosis', null, '들녘_기업진단보고서.hwp', -28),
    V('p-rv-2', 'p-company-1', 'consulting', 1, '들녘_컨설팅보고서_v1.hwp', -14),
    V('p-rv-3', 'p-company-1', 'consulting', 2, '들녘_컨설팅보고서_v2.hwp', -3),
    V('p-rv-4', 'p-company-u3', 'diagnosis', null, '푸른들_기업진단보고서.hwp', -23),
  ];
}
export function makeDemoSeed() {
  const now = new Date().toISOString();
  const r17 = thursday(2), r18 = thursday(6);
  const companies = [
    // ── 가상 컨설턴트(p-user) 담당 ──
    C('p-company-1', '샘플농업회사법인 들녘', { business_registration_number: '000-00-00001', founded_year: '2021', theme: '스마트농업', status: '컨설팅 진행', intake_date: kst(-51), assigned_consultant_id: 'p-user', address: '세종특별자치시 도움5로 20', address_verification: '확인 완료', representative_name: '김들녘', contact_name: '박실무', contact_phone: '010-0000-1001', representative_phone: '010-0000-0001', representative_email: 'sample1@example.invalid', business_summary: '스마트 온실 기반 엽채류 생산 · 학교급식 납품', notes: '시설 확장 계획 확인 필요', intween_notes: '2차 컨설팅에서 재무계획 보완', source_payload: { '특이사항': '시설 확장 계획 확인 필요', '초기 사전 진단(유선 상담)': '완료' } }),
    C('p-company-2', '가상농업회사법인 새봄', { business_registration_number: '000-00-00002', founded_year: '2019', theme: '농식품', status: '진단 대기', intake_date: kst(-48), assigned_consultant_id: 'p-user', ir_direct: true, ir_confirmed: true, ir_round: 17, reapplicant: '재도전', address: '대전광역시 서구 둔산로 100', address_verification: '확인 필요', representative_name: '박새봄', representative_email: 'sample2@example.invalid', business_summary: '발효 곡물 음료 제조 · 온라인 D2C', notes: 'IR 자료 보완 요청', intween_notes: 'IR 직행 · 17회차 발표', source_payload: { '재도전': '예', '초기 사전 진단(유선 상담)': '완료' } }),
    C('p-company-u3', '푸른들스마트팜', { business_registration_number: '000-00-00011', founded_year: '2020', theme: '스마트농업', status: '컨설팅 진행', intake_date: kst(-40), assigned_consultant_id: 'p-user', ir_confirmed: true, ir_round: 17, address: '충청남도 논산시 연무읍 안심로 12', address_verification: '확인 완료', representative_name: '이푸름', representative_phone: '010-0000-0011', contact_name: '이담당', contact_phone: '010-0000-1011', representative_email: 'sample3@example.invalid', business_summary: '토마토 수직농장 · 환경제어 솔루션 판매', notes: '17회차 IR 자료 제출 완료', source_payload: { '초기 사전 진단(유선 상담)': '완료' } }),
    C('p-company-u4', '해담버섯농원', { business_registration_number: '000-00-00012', founded_year: '2018', theme: '농산물 생산', status: '진단 대기', intake_date: kst(-9), assigned_consultant_id: 'p-user', address: '충청북도 음성군 금왕읍 무극로 300', representative_name: '최해담', representative_email: 'sample4@example.invalid', business_summary: '표고버섯 배지 생산 · 가공품 개발', notes: '이번 주 현장 진단 예정', source_payload: {} }),
    C('p-company-u5', '다온곡물가공', { business_registration_number: '000-00-00013', founded_year: '2016', theme: '농식품 가공', status: '보고서 검토', intake_date: kst(-75), assigned_consultant_id: 'p-user', address: '전라북도 김제시 요촌동 45', address_verification: '확인 완료', representative_name: '정다온', representative_email: 'sample5@example.invalid', business_summary: '쌀가루·글루텐프리 베이킹 믹스 제조', notes: '3회차 보고서 검토 중', source_payload: { '초기 사전 진단(유선 상담)': '완료' } }),
    C('p-company-u6', '은하수양봉', { business_registration_number: '000-00-00014', founded_year: '2015', theme: '축산', status: '완료', intake_date: kst(-110), assigned_consultant_id: 'p-user', ir_confirmed: true, ir_round: 16, address: '충청남도 공주시 우성면 연미산로 8', representative_name: '한은하', representative_email: 'sample6@example.invalid', business_summary: '천연 벌꿀·프로폴리스 브랜드', notes: '16회차 IR 발표 완료', source_payload: { '초기 사전 진단(유선 상담)': '완료' } }),
    C('p-company-gia-email', 'GIA 테스트 경영체', { business_registration_number: '000-00-00004', founded_year: '2023', theme: '가상 이메일 테스트', status: '컨설팅 진행', intake_date: kst(-13), assigned_consultant_id: 'p-user', representative_name: 'GIA', representative_email: 'khkim.intw@gmail.com', contact_name: 'GIA', contact_email: 'khkim.intw@gmail.com', notes: '이메일 발송 UI 확인용 가상 데이터', intween_notes: 'Pseudo 테스트 전용', source_payload: {} }),
    C('p-company-iia-email', 'IIA 테스트 경영체', { business_registration_number: '000-00-00005', founded_year: '2022', theme: '가상 이메일 테스트', status: '컨설팅 진행', intake_date: kst(-13), assigned_consultant_id: 'p-user', representative_name: 'IIA', representative_email: 'kh.kim@intw.co.kr', contact_name: 'IIA', contact_email: 'kh.kim@intw.co.kr', notes: '이메일 발송 UI 확인용 가상 데이터', intween_notes: 'Pseudo 테스트 전용', source_payload: {} }),
    // ── 다른 가상 담당자(p-other) 담당: Pseudo User에게는 보이지 않음 ──
    C('p-company-3', '예시영농조합법인 한결', { business_registration_number: '000-00-00003', founded_year: '2017', theme: '일반', status: '포기', intake_date: kst(-65), assigned_consultant_id: 'p-other', address: '충청북도 청주시 상당로 1', notes: '대표 사정으로 포기', source_payload: {} }),
    C('p-company-o2', '바다향수산식품', { business_registration_number: '000-00-00021', founded_year: '2019', theme: '수산 가공', status: '컨설팅 진행', intake_date: kst(-44), assigned_consultant_id: 'p-other', ir_confirmed: true, ir_round: 18, address: '전라남도 완도군 완도읍 해변공원로 5', representative_name: '오바다', representative_phone: '010-0000-0021', contact_name: '정실장', contact_phone: '010-0000-2021', representative_email: 'sample21@example.invalid', business_summary: '전복 가공 간편식 · 수출', source_payload: { '초기 사전 진단(유선 상담)': '완료' } }),
    C('p-company-o3', '산들약초협동조합', { business_registration_number: '000-00-00022', founded_year: '2014', theme: '특용작물', status: '진단 대기', intake_date: kst(-12), assigned_consultant_id: 'p-other', address: '경상북도 영주시 풍기읍 인삼로 20', representative_name: '서산들', representative_email: 'sample22@example.invalid', business_summary: '약초 원료 · 건강기능식품 OEM', source_payload: {} }),
    C('p-company-o4', '그린팜로보틱스', { business_registration_number: '000-00-00023', founded_year: '2022', theme: '농업 로봇', status: '컨설팅 진행', intake_date: kst(-38), assigned_consultant_id: 'p-other', ir_direct: true, ir_confirmed: true, ir_round: 17, address: '경기도 이천시 부발읍 경충대로 100', representative_name: '윤그린', representative_email: 'sample23@example.invalid', business_summary: '시설원예 자율주행 방제 로봇', source_payload: { '초기 사전 진단(유선 상담)': '완료' } }),
    C('p-company-o5', '한울김치', { business_registration_number: '000-00-00024', founded_year: '2012', theme: '농식품', status: '완료', intake_date: kst(-120), assigned_consultant_id: 'p-other', ir_confirmed: true, ir_round: 16, address: '광주광역시 남구 효덕로 50', representative_name: '임한울', representative_email: 'sample24@example.invalid', business_summary: '저염 김치 · 급식 납품', source_payload: { '초기 사전 진단(유선 상담)': '완료' } }),
    // ── 팀장이 직접 맡은 곳(팀장도 컨설턴트) · 다른 팀원 담당 ──
    C('p-company-h1a', '가상한빛농산', { business_registration_number: '000-00-00041', founded_year: '2018', theme: '농산물 생산', status: '컨설팅 진행', intake_date: kst(-50), assigned_consultant_id: 'p-head1', address: '충청남도 아산시 가상로 1', representative_name: '가상 대표 일', business_summary: '쌀·잡곡 생산 · 가공', phone_consult_done_at: at(-45, '11:00'), source_payload: {} }),
    C('p-company-h1b', '가상늘봄식품', { business_registration_number: '000-00-00042', founded_year: '2021', theme: '농식품', status: '진단 대기', intake_date: kst(-7), assigned_consultant_id: 'p-head1', address: '대전광역시 유성구 가상로 2', representative_name: '가상 대표 이', business_summary: '간편 반찬 제조', source_payload: {} }),
    C('p-company-a6', '가상이랑버섯', { business_registration_number: '000-00-00043', founded_year: '2019', theme: '농산물 생산', status: '컨설팅 진행', intake_date: kst(-35), address: '충청북도 괴산군 가상로 3', representative_name: '가상 대표 삼', business_summary: '느타리버섯 재배', phone_consult_done_at: at(-30, '15:00'), source_payload: {} }),
    C('p-company-a8', '가상소담양봉', { business_registration_number: '000-00-00044', founded_year: '2017', theme: '축산', status: '진단 대기', intake_date: kst(-10), assigned_consultant_id: 'p-c8', address: '세종특별자치시 가상로 4', representative_name: '가상 대표 사', business_summary: '아카시아 꿀 · 화분', source_payload: {} }),
    C('p-company-h2a', '가상마루축산', { business_registration_number: '000-00-00051', founded_year: '2016', theme: '축산', status: '컨설팅 진행', intake_date: kst(-55), assigned_consultant_id: 'p-head2', address: '경상북도 상주시 가상로 5', representative_name: '가상 대표 오', business_summary: '한우 사육 · 정육', phone_consult_done_at: at(-50, '10:00'), source_payload: {} }),
    C('p-company-h2b', '가상하람수산', { business_registration_number: '000-00-00052', founded_year: '2022', theme: '수산 가공', status: '진단 대기', intake_date: kst(-5), assigned_consultant_id: 'p-head2', address: '전라남도 여수시 가상로 6', representative_name: '가상 대표 육', business_summary: '멸치 가공품', source_payload: {} }),
    // ── 경영체에서 컨설턴트를 구한 곳(배정·팀 현황 제외, KPI에만 1건) ──
    C('p-company-s1', '가상자립농원', { business_registration_number: '000-00-00061', founded_year: '2020', theme: '유기농', status: '컨설팅 진행', intake_date: kst(-20), assigned_consultant_id: null, self_consultant: true, self_consultant_note: '경영체가 직접 구한 컨설턴트와 진행', address: '강원특별자치도 춘천시 가상로 7', representative_name: '가상 대표 칠', source_payload: {} }),
    // ── 미배정(배정 관리에서 일괄 배정 체험) ──
    C('p-company-n1', '청년딸기농장', { business_registration_number: '000-00-00031', founded_year: '2023', theme: '스마트농업', status: '배정 대기', intake_date: kst(-3), assigned_consultant_id: null, address: '경상남도 진주시 대곡면 딸기로 7', representative_name: '강청년', representative_email: 'sample31@example.invalid', business_summary: '고설 딸기 재배 · 체험농장', source_payload: {} }), // 등록 시각은 다른 예시와 같게(신규 표시는 직접 등록한 경영체에만)
    C('p-company-n2', '솔바람한우', { business_registration_number: '000-00-00032', founded_year: '2017', theme: '축산', status: '배정 대기', intake_date: kst(-4), assigned_consultant_id: null, address: '강원특별자치도 횡성군 횡성읍 한우로 1', representative_name: '조솔', representative_email: 'sample32@example.invalid', business_summary: '한우 정육 · 가정간편식', source_payload: {} }),
    C('p-company-n3', '미래곤충바이오', { business_registration_number: '000-00-00033', founded_year: '2021', theme: '곤충 산업', status: '배정 대기', intake_date: kst(-6), assigned_consultant_id: null, address: '전라남도 나주시 빛가람로 60', representative_name: '문미래', representative_email: 'sample33@example.invalid', business_summary: '동애등에 단백질 사료', source_payload: {} }),
    C('p-company-n4', '들꽃차공방', { business_registration_number: '000-00-00034', founded_year: '2020', theme: '농식품', status: '배정 대기', intake_date: kst(-2), assigned_consultant_id: null, ir_direct: true, address: '제주특별자치도 서귀포시 중문관광로 10', representative_name: '고들꽃', representative_email: 'sample34@example.invalid', business_summary: '제주 야생화 블렌딩 차', source_payload: {} }),
    C('p-company-n5', '하늘정원유기농', { business_registration_number: '000-00-00035', founded_year: '2019', theme: '유기농', status: '배정 대기', intake_date: kst(-1), assigned_consultant_id: null, address: '충청남도 홍성군 홍동면 문당길 3', representative_name: '신하늘', representative_email: 'sample35@example.invalid', business_summary: '유기농 쌈채소 꾸러미', source_payload: {} }),
  ];
  const roundDates = { 16: { ir_scheduled_at: at(-13, '14:00') }, 17: { ir_material_due_at: at(r17 - 9, '18:00'), ir_rehearsal_at: at(r17 - 3, '15:00'), ir_scheduled_at: at(r17, '14:00') }, 18: { ir_material_due_at: at(r18 - 10, '18:00'), ir_scheduled_at: at(r18, '00:00') } };
  for (const company of companies) if (company.ir_round && roundDates[company.ir_round]) Object.assign(company, roundDates[company.ir_round]);
  const S = (id, company_id, kind, round_number, offset, report_status, extra = {}) => ({
    id, company_id, kind, round_number, scheduled_on: offset === null ? null : kst(offset), scheduled_time: offset === null ? null : (extra.time || '10:00'),
    appointment_confirmed: offset !== null, remote: false, report_status, report_note: extra.note || '', created_at: now, ...extra,
  });
  const sessions = [
    S('p-session-1', 'p-company-1', 'diagnosis', 1, -30, '제출 완료', { note: '진단 완료 · 재무 자료 보완', report_file_name: '들녘_기업진단보고서.hwp', report_file_size: 248000, report_file_uploaded_at: at(-28, '17:20') }),
    S('p-session-2', 'p-company-1', 'consulting', 1, -16, '제출 완료', { report_file_name: '들녘_컨설팅1회차.hwp', report_file_size: 312000, report_file_uploaded_at: at(-14, '18:05') }),
    S('p-session-3', 'p-company-1', 'consulting', 2, -2, '작성 중', { note: '판로 확대 · 급식 납품 단가 분석' }),
    S('p-session-4', 'p-company-1', 'consulting', 3, 12, '미제출', { time: '14:00' }),
    S('p-session-5', 'p-company-2', 'diagnosis', 1, 2, '미제출', { time: '15:00', note: 'IR 직행 · 진단과 IR 준비 병행' }),
    S('p-session-6', 'p-company-u3', 'diagnosis', 1, -25, '제출 완료', { report_file_name: '푸른들_기업진단보고서.hwp', report_file_size: 221000, report_file_uploaded_at: at(-23, '16:40') }),
    S('p-session-7', 'p-company-u3', 'consulting', 1, -8, '검토 중', { report_file_name: '푸른들_컨설팅1회차.hwp', report_file_size: 289000, report_file_uploaded_at: at(-6, '11:10') }),
    S('p-session-8', 'p-company-u4', 'diagnosis', 1, 3, '미제출', { time: '11:00', note: '음성 현장 방문' }),
    S('p-session-9', 'p-company-u5', 'diagnosis', 1, -60, '제출 완료', { report_file_name: '다온_기업진단보고서.hwp', report_file_size: 205000 }),
    S('p-session-10', 'p-company-u5', 'consulting', 1, -45, '제출 완료', { report_file_name: '다온_컨설팅1회차.hwp', report_file_size: 276000 }),
    S('p-session-11', 'p-company-u5', 'consulting', 2, -30, '제출 완료', { report_file_name: '다온_컨설팅2회차.hwp', report_file_size: 281000 }),
    S('p-session-12', 'p-company-u5', 'consulting', 3, -6, '검토 중', { report_file_name: '다온_컨설팅3회차.hwp', report_file_size: 301000, report_file_uploaded_at: at(-4, '09:30') }),
    S('p-session-13', 'p-company-u6', 'diagnosis', 1, -100, '제출 완료', { report_file_name: '은하수_기업진단보고서.hwp', report_file_size: 199000 }),
    S('p-session-14', 'p-company-u6', 'consulting', 1, -80, '제출 완료', { report_file_name: '은하수_컨설팅1회차.hwp', report_file_size: 255000 }),
    S('p-session-15', 'p-company-gia-email', 'diagnosis', 1, -5, '미제출', { note: '보고서 미제출 알림 테스트' }),
    S('p-session-16', 'p-company-iia-email', 'diagnosis', 1, null, '미제출'),
    S('p-session-21', 'p-company-o2', 'diagnosis', 1, -30, '제출 완료', { report_file_name: '바다향_기업진단보고서.hwp', report_file_size: 230000 }),
    S('p-session-22', 'p-company-o2', 'consulting', 1, -9, '미제출'),
    S('p-session-23', 'p-company-o3', 'diagnosis', 1, 4, '미제출', { time: '13:30' }),
    S('p-session-24', 'p-company-o4', 'diagnosis', 1, -20, '제출 완료', { report_file_name: '그린팜_기업진단보고서.hwp', report_file_size: 240000 }),
    S('p-session-25', 'p-company-o4', 'consulting', 1, 1, '미제출', { time: '16:00' }),
    S('p-session-26', 'p-company-o5', 'consulting', 3, -50, '제출 완료', { report_file_name: '한울_컨설팅3회차.hwp', report_file_size: 260000 }),
    S('p-session-31', 'p-company-h1a', 'diagnosis', 1, -40, '제출 완료'),
    S('p-session-32', 'p-company-h1a', 'consulting', 1, -12, '작성 중'),
    S('p-session-33', 'p-company-h1a', 'consulting', 2, 9, '미제출', { time: '15:00' }),
    S('p-session-34', 'p-company-h1b', 'diagnosis', 1, 5, '미제출', { time: '10:30' }),
    S('p-session-35', 'p-company-a6', 'diagnosis', 1, -28, '제출 완료'),
    S('p-session-36', 'p-company-a6', 'consulting', 1, -10, '미제출'),
    S('p-session-37', 'p-company-a8', 'diagnosis', 1, 6, '미제출', { time: '14:00' }),
    S('p-session-41', 'p-company-h2a', 'diagnosis', 1, -45, '제출 완료'),
    S('p-session-42', 'p-company-h2a', 'consulting', 1, -15, '검토 중'),
    S('p-session-43', 'p-company-h2a', 'consulting', 2, 7, '미제출', { time: '11:00' }),
    S('p-session-44', 'p-company-h2b', 'diagnosis', 1, 3, '미제출', { time: '16:00' }),
  ];
  const irEvents = [
    { id: 'p-ir-sea', kind: 'presentation', round_number: null, title: '수산 IR (회차 번호 없음)', starts_at: at(-30, '14:00'), note: 'KPI 설정에서 셀지 정해요' },
    { id: 'p-ir-road', kind: 'meeting', round_number: null, title: '투자 로드쇼', starts_at: at(-20, '10:00'), note: '미팅이라 IR 횟수에 넣지 않아요' },
    { id: 'p-ir-16', kind: 'presentation', round_number: 16, title: '농식품 투자 IR 발표회', starts_at: at(-13, '14:00'), note: '은하수양봉 발표 완료' },
    { id: 'p-ir-17d', kind: 'deadline', round_number: 17, title: 'IR 자료 제출 마감', starts_at: at(r17 - 9, '18:00'), note: 'PDF 1부 · 발표 10분 분량' },
    { id: 'p-ir-17r', kind: 'rehearsal', round_number: 17, title: '온라인 리허설', starts_at: at(r17 - 3, '15:00'), note: 'Zoom · 기업별 15분' },
    { id: 'p-ir-17', kind: 'presentation', round_number: 17, title: '농식품 투자 IR 발표회', starts_at: at(r17, '14:00'), note: '서울 aT센터 · 투자사 8곳 참석 예정' },
    { id: 'p-ir-net', kind: 'meeting', round_number: null, title: '투자사 네트워킹 데이', starts_at: at(r17 + 6, '16:00'), note: '17회차 발표 기업 대상 후속 미팅' },
    { id: 'p-ir-18d', kind: 'deadline', round_number: 18, title: 'IR 자료 제출 마감', starts_at: at(r18 - 10, '18:00'), note: '' },
    { id: 'p-ir-18', kind: 'presentation', round_number: 18, title: '농식품 투자 IR 발표회', starts_at: at(r18, '00:00'), note: '장소·시간 확정 전' },
  ].map(event => ({ ...event, created_at: now }));
  const E = (id, company_id, subject, offset) => ({ id, company_id, actor_id: 'p-admin', recipient: 'sample@example.invalid', subject, body: subject + ' (예시 기록 · 실제 발송 아님)', send_number: 1, is_resend: false, status: 'sent', sent_at: at(offset, '10:30'), created_at: at(offset, '10:30'), provider_email_id: null, error_message: null, pseudo_test: true, pseudo_seed: true });
  const emails = [
    E('p-email-1', 'p-company-1', '담당 컨설턴트 배정 안내', -48),
    E('p-email-2', 'p-company-u3', '담당 컨설턴트 배정 안내', -38),
    E('p-email-3', 'p-company-u5', '담당 컨설턴트 배정 안내', -72),
    E('p-email-4', 'p-company-o2', '담당 컨설턴트 배정 안내', -42),
    E('p-email-5', 'p-company-u3', 'IR 자료 제출 안내', -5),
    E('p-email-6', 'p-company-o5', '만족도 조사 참여 안내', -30),
  ];
  const aiRuns = [
    sampleRun('p-run-u3', 'p-company-u3', '푸른들스마트팜', -3, 52),
    sampleRun('p-run-u5', 'p-company-u5', '다온곡물가공', -10, 61),
    sampleRun('p-run-o2', 'p-company-o2', '바다향수산식품', -6, 47),
  ];
  // 명단 기준 배정: 기존 담당 계정 → 명단 행
  const rosterOf = { 'p-user': 'p-con-1', 'p-other': 'p-con-2', 'p-head1': 'p-con-h1', 'p-head2': 'p-con-h2', 'p-c8': 'p-con-8', 'p-c5': 'p-con-10' };
  for (const company of companies) company.consultant_id = rosterOf[company.assigned_consultant_id] || null;
  // 계정 없는 팀원 담당, 다른 팀(마루 팀) 구성원 담당
  Object.assign(companies.find(c => c.id === 'p-company-a6'), { consultant_id: 'p-con-6', assigned_consultant_id: null });
  Object.assign(companies.find(c => c.id === 'p-company-o3'), { consultant_id: 'p-con-10', assigned_consultant_id: 'p-c5' });
  // 원본 엑셀의 진단 컨설턴트 이름(명단 만들기 시연용)
  companies.filter(company => !company.consultant_id && !company.self_consultant).forEach((company, index) => { company.diagnosis_consultant = ['가상 진단가 가', '가상 진단가 가', '가상 진단가 나', '없음', '가상 팀장 마루'][index % 5]; });
  return {
    seedVersion: PSEUDO_SEED_VERSION, consultants: pseudoRoster(), reportVersions: pseudoReportVersions(), companies, emails, sessions, irEvents, aiRuns, batches: [], audits: [],
    profiles: pseudoProfiles(),
    privacy: { phone: 'managers', email: 'managers', region: 'members', bio: 'members', expertise: 'members' },
    feedback: [], avatars: {}, activity: [],
  };
}

function sampleRun(id, companyId, name, dayOffset, seconds) {
  const started = Date.now() + dayOffset * DAY;
  return { id, company_id: companyId, status: 'completed', started_at: new Date(started).toISOString(),
    finished_at: new Date(started + seconds * 1000).toISOString(), report: sampleReport(name), pseudo_seed: true };
}

// 컨설턴트 명단(가상). 일부는 로그인 계정과 연결돼 있고, 일부는 아직 계정이 없다.
function pseudoRoster() {
  const R = (id, name, extra) => ({ id, name, email: null, phone: null, team: null, region: [], expertise: [], capacity: 10, memo: null, active: true, profile_id: null, created_at: new Date(Date.now() - 60 * DAY).toISOString(), ...extra });
  // 실제 구조를 본뜬 가상 팀: 한빛 팀(팀장 + 8명), 마루 팀(팀장 + 2명). 이름·연락처는 모두 가상 값이다.
  const A = { team: '한빛 팀', head_id: 'p-con-h1', is_head: false }, B = { team: '마루 팀', head_id: 'p-con-h2', is_head: false };
  return [
    R('p-con-h1', '가상 팀장 한빛', { team: '한빛 팀', is_head: true, head_id: null, region: ['충남', '대전', '세종'], expertise: ['농산물 생산', '팀 운영'], capacity: 6, profile_id: 'p-head1' }),
    R('p-con-h2', '가상 팀장 마루', { team: '마루 팀', is_head: true, head_id: null, region: ['경북', '전남'], expertise: ['축산', '수산 가공'], capacity: 6, profile_id: 'p-head2' }),
    R('p-con-1', '가상 컨설턴트', { ...A, email: 'user@example.invalid', phone: '010-0000-2001', region: ['충남', '충북', '대전'], expertise: ['스마트농업', '농식품 가공', 'IR 코칭'], capacity: 8, profile_id: 'p-user' }),
    R('p-con-2', '다른 가상 담당자', { ...A, email: 'other@example.invalid', phone: '010-0000-2002', region: ['전남', '전북', '광주'], expertise: ['수산 가공', '특용작물'], capacity: 6, profile_id: 'p-other' }),
    R('p-con-3', '가상 컨설턴트 하늘', { ...A, email: 'c3@example.invalid', phone: '010-0000-2003', region: ['경북', '경남', '대구'], expertise: ['축산', '유통'], capacity: 8, profile_id: 'p-c3' }),
    R('p-con-4', '가상 컨설턴트 새벽', { ...B, email: 'saebyeok@example.invalid', phone: '010-0000-2005', region: ['서울', '경기', '인천'], expertise: ['스마트농업', '투자 유치'], capacity: 10, memo: '아직 로그인 계정이 없어요.' }),
    R('p-con-5', '가상 컨설턴트 이슬', { ...A, region: ['강원', '제주'], expertise: ['유기농', '곤충'], capacity: 4 }),
    R('p-con-6', '가상 컨설턴트 노을', { ...A, region: ['충북'], expertise: ['버섯'], capacity: 5 }),
    R('p-con-7', '가상 컨설턴트 가람', { ...A, region: ['대전'], expertise: ['유통'], capacity: 5 }),
    R('p-con-8', '가상 컨설턴트 누리', { ...A, region: ['세종'], expertise: ['양봉'], capacity: 5, profile_id: 'p-c8' }),
    R('p-con-9', '가상 컨설턴트 다솜', { ...A, region: ['충남'], expertise: ['농식품'], capacity: 5 }),
    R('p-con-10', '가상 컨설턴트 들', { ...B, region: ['경북'], expertise: ['특용작물'], capacity: 5, profile_id: 'p-c5' }),
  ];
}

// 사람 디렉터리·프로필·관리자 화면 체험용 가상 구성원. 이름·연락처는 모두 가상 값이다.
function pseudoProfiles() {
  const P = (id, role, user_kind, display_name, extra) => ({
    id, role, user_kind, display_name, approved: true, active: true, company_id: null, can_manage_people: false,
    title: null, department: null, phone: null, email: id.replace(/^p-/, '') + '@example.invalid', bio: null, expertise: [], region: null, avatar_path: null,
    created_at: new Date(Date.now() - 90 * DAY).toISOString(), ...extra,
  });
  return [
    P('p-owner', 'host', 'client', '가상 소유자', { title: '대표', department: '운영팀', phone: '010-0000-1000', region: '서울', bio: '사업 전체 운영과 계정 권한을 맡고 있어요.', expertise: ['사업 총괄', '정책 대응'] }),
    P('p-admin', 'admin', 'client', '가상 관리자', { title: '운영 매니저', department: '운영팀', phone: '010-0000-1001', region: '서울', bio: '배정·보고·정산 운영을 담당해요.', expertise: ['운영', '정산'] }),
    P('p-planner', 'user', 'client', '가상 기획실', { title: '기획실장', department: '기획실', phone: '010-0000-1002', region: '서울', can_manage_people: true, bio: '구성원 정보와 조직을 관리해요.', expertise: ['조직 관리', '기획'] }),
    P('p-hr', 'user', 'client', '가상 인사팀', { title: '인사 담당', department: '인사팀', phone: '010-0000-1003', region: '서울', can_manage_people: true, expertise: ['인사'] }),
    P('p-head1', 'user', 'consultant', '가상 팀장 한빛', { title: '팀장', department: '한빛 팀', region: '충청', bio: '한빛 팀을 이끌며 직접 경영체도 맡아요.', expertise: ['농산물 생산', '팀 운영'] }),
    P('p-head2', 'user', 'consultant', '가상 팀장 마루', { title: '팀장', department: '마루 팀', region: '영남', bio: '마루 팀을 이끌며 직접 경영체도 맡아요.', expertise: ['축산', '수산 가공'] }),
    P('p-c8', 'user', 'consultant', '가상 컨설턴트 누리', { title: '컨설턴트', department: '한빛 팀', region: '세종', expertise: ['양봉'] }),
    P('p-user', 'user', 'consultant', '가상 컨설턴트', { title: '수석 컨설턴트', department: '한빛 팀', phone: '010-0000-2001', region: '충청', bio: '스마트팜·농식품 가공 경영체의 진단과 IR 준비를 도와요.', expertise: ['스마트농업', '농식품 가공', 'IR 코칭'] }),
    P('p-other', 'user', 'consultant', '다른 가상 담당자', { title: '컨설턴트', department: '한빛 팀', phone: '010-0000-2002', region: '호남', bio: '수산·특용작물 경영체를 맡고 있어요.', expertise: ['수산 가공', '특용작물'] }),
    P('p-c3', 'user', 'consultant', '가상 컨설턴트 하늘', { title: '컨설턴트', department: '한빛 팀', phone: '010-0000-2003', region: '영남', expertise: ['축산', '유통'] }),
    P('p-c4', 'user', 'consultant', '가상 컨설턴트 바람', { title: '선임 컨설턴트', department: '운영 대기', phone: '010-0000-2004', region: '수도권', expertise: ['농업 로봇', '투자 유치'] }),
    P('p-c5', 'user', 'consultant', '가상 컨설턴트 들', { title: '컨설턴트', department: '마루 팀', region: '강원·제주', expertise: ['유기농'] }),
    P('p-left', 'user', 'consultant', '가상 탈퇴 컨설턴트', { title: '컨설턴트', department: '마루 팀', region: '영남', expertise: ['축산'], active: false,
      withdrawn_at: new Date(Date.now() - 20 * DAY).toISOString(), withdraw_reason: '다른 사업 참여', retain_until: new Date(Date.now() - 20 * DAY + 5 * 365.25 * DAY).toISOString() }),
    P('p-new', 'user', 'client', '가상 신규 가입자', { approved: false, active: true, email: 'saebyeok@example.invalid', email_unconfirmed: true }),
    P('p-client1', 'user', 'client', '푸른들스마트팜 담당자', { title: '대표', department: '경영체', company_id: 'p-company-u3', phone: '010-0000-3001', region: '충남' }),
    P('p-client2', 'user', 'client', '해담버섯농원 담당자', { title: '팀장', department: '경영체', company_id: 'p-company-u4', phone: '010-0000-3002', region: '충북' }),
  ];
}

// 예전 AC/VC 예시 명단과 17회차 진행 상황(1·2차 모집 보냄, 회신 일부). 예전에는 pseudoOutreach가 처음 열 때 넣었다.
const SAMPLE_CONTACTS = [
  ['가온벤처스', '김가온', '수석심사역', true, 2026], ['누리인베스트', '이누리', '이사', true, 2026], ['다솜파트너스', '박다솜', '심사역', true, 2025],
  ['라온캐피탈', '최라온', '팀장', false, 2025], ['마루액셀러레이터', '정마루', '책임', false, 2026], ['바람투자', '한바람', '심사역', false, 2023],
  ['새벽벤처파트너스', '윤새벽', '상무', false, 2021], ['아라인베스트먼트', '오아라', '심사역', false, 2025], ['자람에이씨', '서자람', '매니저', true, 2026],
  ['하랑벤처스', '임하랑', '부장', false, 2022],
];
let seq = 0;
export function addDemoOutreach(d) {
  const now = new Date().toISOString();
  d.investorContacts = SAMPLE_CONTACTS.map(([org, name, title, recent, year], index) => ({ id: 'p-inv-' + (index + 1), org, name, title, email: `investor${index + 1}@example.invalid`, phone: '', recent_participant: recent, last_year: year, note: '', active: true, created_at: now, updated_at: now }));
  d.outreachCampaigns = []; d.outreachParticipants = []; d.outreachMessages = [];
  const event = (d.irEvents || []).find(item => item.id === 'p-ir-17');
  if (event) {
    const campaign = { id: 'p-camp-17', ir_event_id: event.id, settings: { sender: '가상 매니저' }, templates: {}, done: {}, created_at: now, updated_at: now };
    d.outreachCampaigns.push(campaign);
    const date = eventDate(event);
    const at = offset => addDays(date, offset) + 'T01:00:00.000Z';
    const log = (step, contact, offset) => d.outreachMessages.push({ id: 'p-om-demo-' + (++seq), campaign_id: campaign.id, step, contact_id: contact.id, company_id: null, recipient: contact.email, subject: '(예시 기록) ' + stepById(step).label, body: '예시 기록 · 실제 발송 아님', attachments: [], actor_id: 'p-admin', actor_name: '가상 관리자', status: 'sent', sent_at: at(offset), created_at: at(offset), pseudo_seed: true });
    const today = koreaDate();
    if (addDays(date, -21) <= today) d.investorContacts.filter(item => item.recent_participant).forEach(item => log('acvc_r1', item, -21));
    if (addDays(date, -18) <= today) d.investorContacts.filter(item => !item.recent_participant && item.last_year >= Number(date.slice(0, 4)) - 1).forEach(item => log('acvc_r2', item, -18));
    d.outreachParticipants.push({ campaign_id: campaign.id, contact_id: 'p-inv-1', status: 'applied', note: '', updated_at: now }, { campaign_id: campaign.id, contact_id: 'p-inv-4', status: 'applied', note: '', updated_at: now }, { campaign_id: campaign.id, contact_id: 'p-inv-3', status: 'declined', note: '일정 겹침', updated_at: now });
  }
  return d;
}

// 예전 연동 키 예시 상태(Anthropic·저장소 설정됨, GitHub 토큰 오류, OpenAI 없음)
export function demoApiKeys(t = Date.now()) {
  const ago = min => new Date(t - min * 60000).toISOString();
  return {
    anthropic_api_key: { is_set: true, last4: 'XXXX', set_by_name: '가상 관리자', set_at: ago(60 * 26), last_used_at: ago(40), last_check_at: ago(60 * 26), last_check_ok: true },
    github_token: { is_set: true, last4: 'XXXX', set_by_name: '가상 관리자', set_at: ago(60 * 26), last_error: '(가상) GitHub PUT 실패(403): 토큰 권한 부족', last_error_at: ago(90) },
    github_repo: { is_set: true, display: 'example-org/apfs-ir-calendar', set_by_name: '가상 관리자', set_at: ago(60 * 26) },
  };
}

/** 예전 예시 데이터를 '지금 버전의 손대지 않은 예시'처럼 가상 저장소(localStorage 흉내 store)에 넣는다. */
export function demoData({ outreach = false, apiKeys = false } = {}) {
  const data = { ...makeDemoSeed(), seedVersion: PSEUDO_SEED_VERSION };
  if (outreach) addDemoOutreach(data);
  if (apiKeys) { data.pseudoApiKeys = demoApiKeys(); data.pseudoApiKeyEvents = []; }
  return withSeedHashes(data);
}
export function loadPseudoDemo(store, options) {
  store.set(PSEUDO_KEY, JSON.stringify(demoData(options)));
}

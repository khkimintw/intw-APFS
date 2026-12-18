import { roleChip } from '../../modules/people.js';
// 사이드바 메뉴. [id, 아이콘, 이름, 보이는 대상(true=관리자만, 'member'=관리자가 아닌 구성원만, 'team'=관리자·헤드 컨설턴트, false=모두), 이동 주소(있으면 링크)]
export const MEMBER_NAV = [
  ['', [['overview', 'home', '대시보드', false], ['schedule', 'calendar', '내 일정', 'member'], ['availability', 'check', '가능 일정', 'member']]],
  ['접수', [['import', 'upload', '엑셀 업로드', true], ['companies', 'building', '기업 목록', false]]],
  ['수행', [['team', 'users', '컨설턴트 관리', 'team'], ['assign', 'assign', '배정 관리', true], ['review', 'edit', '검토 의견서', true]]],
  ['보고·정산', [['reports', 'check', '보고 현황', false], ['settlement', 'coin', '보고·정산', true], ['monthly', 'mail', '월간 보고서 발송', true]]],
  ['일정', [['ir', 'calendar', 'IR 캘린더', true], ['outreach', 'mail', '안내 메일', true]]],
];
export const navVisible = (audience, admin, head = false) => (audience === 'team' ? admin || head : audience === 'member' ? !admin : admin || !audience);
export const isHeadProfile = profile => !!profile?.consultant?.is_head;
// 로그인한 사람 표시용 역할: 팀장이면 '팀장', 그 밖에는 소유자·관리자·컨설턴트·경영체
export const meRole = profile => (isHeadProfile(profile) && !['host', 'admin'].includes(profile?.role) ? '팀장' : roleChip(profile));
export const ADMIN_NAV = [
  ['', [['home', 'home', '관리 홈', '/admin']]],
  ['구성원', [['accounts', 'shield', '계정 및 권한', '/admin/accounts'], ['people', 'users', '사람 관리', '/admin/people'], ['privacy', 'lock', '개인정보 공개 범위', '/admin/privacy']]],
  ['운영', [['consultants', 'users', '컨설턴트 명단', '/admin/consultants'], ['kpi', 'check', 'KPI 목표·보정', '/admin/kpi'], ['rates', 'database', '단가 설정', '/admin/rates'], ['templates', 'file', '양식 관리', '/admin/templates'], ['files', 'database', '자료·산출물 관리', '/admin/files'], ['activity', 'history', '활동 기록', '/admin/activity'], ['delivery', 'mail', '발송 이력', '/admin/delivery'], ['data', 'database', '데이터 관리', '/admin/data'], ['pseudo', 'board', '가상 화면 관리', '/admin/pseudo'], ['feedback', 'chat', '받은 의견', '/admin/feedback'], ['keys', 'lock', '연동 키 (API Key)', '/admin/keys']]],
];
// 예전 화면 이름 → 새 주소
export const LEGACY_REDIRECT = { users: '/admin/accounts', activity: '/admin/activity', delivery: '/admin/delivery', settings: '/settings/profile' };

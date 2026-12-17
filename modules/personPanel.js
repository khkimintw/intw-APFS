// 사람 상세 사이드바(PersonPanel) 규칙. 서버 API(/person-panel)·가상 화면·테스트가 같은 규칙을 쓴다.
// 누가 무엇을 고칠 수 있나:
//  - 본인: 내 프로필 칸(이름·직함·부서·연락처·소개·전문분야·지역) — '내 프로필'과 같다.
//  - 팀장(헤드 컨설턴트): 자기 팀(본인 + head_id가 본인인 구성원)의 명단 행(이름·연락처·이메일·지역·전문분야·정원·메모)과
//    그 구성원의 로그인 프로필 일부(이름·직함·연락처·지역·전문분야). 다른 팀은 보지도 고치지도 못한다.
//  - 구성원 정보 관리 권한자(can_manage_people): 모든 사람의 프로필 칸(소유자 정보는 소유자만).
//  - 관리자(host·admin): 모두 — 프로필, 명단 행(팀·사용·헤드 지정·소속 포함), AC/VC 심사역, 계정 상태(역할·유형·승인·활성).
//    '구성원 정보 관리 권한'을 주고 빼는 것과 소유자 계정의 권한 변경은 소유자(host)만.
import { PROFILE_FIELDS, profileFieldsPayload, isAdminRole, canManagePeople } from './people.js';
import { consultantPayload, RosterError } from './consultants.js';
import { contactPayload } from './outreach.js';

export const PANEL_TYPES = ['profile', 'consultant', 'contact'];
export const HEAD_MEMBER_PROFILE_FIELDS = ['display_name', 'title', 'phone', 'region', 'expertise'];
export const HEAD_CONSULTANT_FIELDS = ['name', 'phone', 'email', 'region', 'expertise', 'capacity', 'memo'];
export const ADMIN_CONSULTANT_FIELDS = [...HEAD_CONSULTANT_FIELDS, 'team', 'active', 'is_head', 'head_id'];
export const CONTACT_FIELDS = ['org', 'name', 'title', 'email', 'phone', 'recent_participant', 'last_year', 'tier', 'note', 'active'];
export const ACCOUNT_FIELDS = ['role', 'user_kind', 'approved', 'active'];
export const SECTION_LABEL = { profile: '프로필', consultant: '컨설턴트 명단', contact: 'AC/VC 심사역', account: '계정' };
export const PANEL_LABELS = {
  display_name: '이름', title: '직함', department: '소속 부서', phone: '연락처', bio: '소개', expertise: '전문분야', region: '지역',
  name: '이름', email: '이메일', capacity: '정원', memo: '메모', team: '팀', active: '사용', is_head: '헤드 컨설턴트', head_id: '소속 팀장',
  org: '기관', recent_participant: '최근 참여', last_year: '참여 연도', tier: '안내 차수', note: '메모',
  role: '역할', user_kind: '유형', approved: '승인', can_manage_people: '구성원 정보 관리',
};

const inTeam = (row, headId) => !!row && !!headId && (row.id === headId || row.head_id === headId);

/**
 * 보는 사람(viewer)이 이 사람의 어떤 칸을 고칠 수 있는지.
 * ctx: { type, profile(로그인 계정 행|null), consultant(명단 행|null), contact(심사역 행|null), headId(보는 사람이 팀장인 명단 행 id|null) }
 * 돌려주는 값: { profile:[], consultant:[], contact:[], account:[] } — 빈 배열이면 그 부분은 읽기만.
 */
export function panelPermissions(viewer, { type, profile = null, consultant = null, headId = null } = {}) {
  const out = { profile: [], consultant: [], contact: [], account: [] };
  if (!viewer) return out;
  const admin = isAdminRole(viewer), host = viewer.role === 'host';
  if (type === 'contact') { if (admin) out.contact = [...CONTACT_FIELDS]; return out; }
  if (profile) {
    const self = viewer.id === profile.id;
    const hostTarget = profile.role === 'host' && !host;
    if (self) out.profile = [...PROFILE_FIELDS];
    else if (canManagePeople(viewer) && !hostTarget) out.profile = [...PROFILE_FIELDS];
    else if (!admin && headId && profile.role === 'user' && consultant && consultant.profile_id === profile.id && consultant.head_id === headId) out.profile = [...HEAD_MEMBER_PROFILE_FIELDS];
    if (admin && !self && !hostTarget) out.account = host ? [...ACCOUNT_FIELDS, 'can_manage_people'] : [...ACCOUNT_FIELDS];
  }
  if (consultant) {
    if (admin) out.consultant = [...ADMIN_CONSULTANT_FIELDS];
    else if (inTeam(consultant, headId)) out.consultant = [...HEAD_CONSULTANT_FIELDS];
  }
  return out;
}
export const canEditAny = perms => !!perms && Object.values(perms).some(list => list.length > 0);

/** 사람 상세를 볼 수 있는지(서버는 RLS·list_people이 한 번 더 거른다). */
export function canViewPanel(viewer, { type, consultant = null, headId = null, visibleProfile = false } = {}) {
  if (!viewer) return false;
  if (isAdminRole(viewer)) return true;
  if (type === 'contact') return false;
  if (type === 'consultant') return !!consultant && (consultant.profile_id === viewer.id || inTeam(consultant, headId));
  return visibleProfile;
}

const fail = message => ({ error: message });
/**
 * 수정 요청 본문 { profile:{}, consultant:{}, contact:{}, account:{} } 을 검사해 저장할 값만 돌려준다.
 * 권한 밖 칸이 하나라도 있으면 거절한다(조용히 버리지 않는다).
 */
export function panelPatchPayload(body, perms, { pseudo = false } = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return fail('저장할 내용이 없습니다.');
  const unknown = Object.keys(body).filter(key => !['profile', 'consultant', 'contact', 'account'].includes(key));
  if (unknown.length) return fail('바꿀 수 없는 항목이 포함되어 있습니다.');
  const out = {};
  for (const section of ['profile', 'consultant', 'contact', 'account']) {
    const input = body[section];
    if (input == null) continue;
    if (typeof input !== 'object' || Array.isArray(input)) return fail('입력 형식을 확인해 주세요.');
    const keys = Object.keys(input);
    if (!keys.length) continue;
    const denied = keys.filter(key => !(perms?.[section] || []).includes(key));
    if (denied.length) return fail(`${SECTION_LABEL[section]}의 '${denied.map(key => PANEL_LABELS[key] || key).join(', ')}'은(는) 고칠 권한이 없어요.`);
    if (section === 'profile') {
      const checked = profileFieldsPayload(input, { allowed: perms.profile, pseudo });
      if (checked.error) return fail(checked.error);
      out.profile = checked.payload;
    } else if (section === 'consultant') {
      const { is_head, head_id, ...rest } = input;
      const team = {};
      if ('is_head' in input) { if (typeof is_head !== 'boolean') return fail('헤드 지정 값을 확인해 주세요.'); team.is_head = is_head; }
      if ('head_id' in input) {
        if (head_id !== null && head_id !== '' && (typeof head_id !== 'string' || !(/^[0-9a-f-]{36}$/i.test(head_id) || (pseudo && /^p-[A-Za-z0-9-]+$/.test(head_id))))) return fail('소속 팀장을 확인해 주세요.');
        team.head_id = head_id || null;
      }
      if (Object.keys(rest).length) {
        try { out.consultant = consultantPayload(rest, { pseudo }); } catch (error) { return fail(error instanceof RosterError ? error.message : '입력을 확인해 주세요.'); }
      }
      if (Object.keys(team).length) out.team = team;
    } else if (section === 'contact') {
      try { out.contact = contactPayload(input); } catch (error) { return fail(error.message); }
    } else {
      const account = {};
      for (const key of keys) {
        const value = input[key];
        if (key === 'role' && !['host', 'admin', 'user'].includes(value)) return fail('역할을 확인해 주세요.');
        if (key === 'user_kind' && !['consultant', 'client'].includes(value)) return fail('유형을 확인해 주세요.');
        if (['approved', 'active', 'can_manage_people'].includes(key) && typeof value !== 'boolean') return fail(`${PANEL_LABELS[key]} 값을 확인해 주세요.`);
        account[key] = value;
      }
      if (account.role === 'host' && !(perms.account || []).includes('can_manage_people')) return fail('소유자 권한은 소유자만 줄 수 있어요.');
      out.account = account;
    }
  }
  if (!Object.keys(out).length) return fail('바뀐 내용이 없어요.');
  return { payload: out };
}

/** 마지막 수정(활동 기록 한 줄) → '누가 · 언제' 문구용 객체 */
export function lastEditOf(entries = []) {
  const list = entries.filter(Boolean).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  return list[0] || null;
}

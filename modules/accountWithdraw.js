// 회원 탈퇴 · 다시 가입 규칙. 서버 · 가상 화면 · 화면 · 테스트가 같이 쓴다.
// 탈퇴: 로그인만 멈추고(active=false) 개인정보는 5년 보관한 뒤 지운다. 배정·회차·보고서 같은 업무 기록은 그대로 둔다.
// 다시 가입: 같은 로그인(이메일·Google·아이디)으로 들어오면 이전 정보로 되살리고, 관리자 승인을 다시 받는다.
export const RETAIN_YEARS = 5;
export const CONFIRM_WORD = '탈퇴';
export const REASON_MAX = 300;
const ROLE = { host: '소유자', admin: '관리자', user: '사용자' };

export function retainUntil(at = new Date()) {
  const date = new Date(at);
  date.setUTCFullYear(date.getUTCFullYear() + RETAIN_YEARS);
  return date.toISOString();
}

/** 탈퇴 입력 검사: 확인 단어(탈퇴)와 선택 사유. 돌려줌 { reason } 또는 { error } */
export function withdrawInput(body) {
  if (!body || typeof body !== 'object') return { error: '탈퇴 확인 내용을 보내 주세요.' };
  if (String(body.confirm || '').trim() !== CONFIRM_WORD) return { error: `확인 칸에 '${CONFIRM_WORD}'라고 적어 주세요.` };
  const reason = body.reason == null ? '' : String(body.reason).trim();
  if (reason.length > REASON_MAX) return { error: `탈퇴 사유는 ${REASON_MAX}자까지 적을 수 있어요.` };
  return { reason: reason || null };
}

/**
 * 이 계정이 스스로 탈퇴할 수 있는지. 막히면 이유 문장, 되면 ''.
 * others: 다른 계정 목록(있으면 '마지막 관리자' 검사). 서버 DB 함수도 같은 규칙으로 다시 막는다.
 */
export function withdrawBlock(profile, others = null) {
  if (!profile) return '계정 정보를 확인하지 못했어요.';
  if (profile.withdrawn_at) return '이미 탈퇴한 계정이에요.';
  if (profile.role === 'host') return '소유자(host) 계정은 탈퇴할 수 없어요. 다른 관리자에게 소유자를 넘긴 뒤 탈퇴해 주세요.';
  if (profile.role === 'admin' && Array.isArray(others)
    && !others.some(p => p.id !== profile.id && ['host', 'admin'].includes(p.role) && p.active && p.approved && !p.withdrawn_at)) {
    return '마지막 관리자라서 탈퇴할 수 없어요. 다른 관리자를 먼저 지정해 주세요.';
  }
  return '';
}

/** 계정 상태 한 단어 + 색 */
export function accountState(profile) {
  if (profile?.purged_at) return { key: 'purged', label: '탈퇴 · 정보 삭제됨', tone: '' };
  if (profile?.withdrawn_at) return { key: 'withdrawn', label: '탈퇴', tone: 'red' };
  if (!profile?.approved) return { key: 'pending', label: profile?.rejoined_at ? '다시 가입 · 승인 대기' : '승인 대기', tone: 'amber' };
  if (!profile.active) return { key: 'stopped', label: '중지됨', tone: '' };
  return { key: 'active', label: '사용 중', tone: 'green' };
}

/** 다시 가입 화면에 보여 줄 이전 정보 요약(이름·역할·유형·소속) */
export function rejoinSummary(profile, consultant = null) {
  if (!profile) return [];
  return [
    ['이름', profile.display_name || '—'],
    ['역할', ROLE[profile.role] || profile.role || '—'],
    ['유형', profile.user_kind === 'consultant' ? '컨설턴트' : '경영체·내부'],
    ['소속', consultant?.team || profile.department || '—'],
    ['직함', profile.title || '—'],
  ];
}

/** 다시 가입할 수 있는지(보관 기간 안) */
export function canRejoin(profile, now = Date.now()) {
  return !!profile?.withdrawn_at && !profile.purged_at && (!profile.retain_until || Date.parse(profile.retain_until) > now);
}

/** 가상 화면용: 탈퇴 적용(서버 withdraw_my_account와 같은 변경) */
export function applyWithdraw(profile, reason, at = new Date()) {
  Object.assign(profile, { active: false, withdrawn_at: new Date(at).toISOString(), withdraw_reason: reason || null, retain_until: retainUntil(at), rejoined_at: null });
  return profile;
}
/** 가상 화면용: 본인 다시 가입(승인 대기로) */
export function applyRejoin(profile, at = new Date()) {
  Object.assign(profile, { active: true, approved: false, withdrawn_at: null, withdraw_reason: null, retain_until: null, rejoined_at: new Date(at).toISOString() });
  return profile;
}
/** 가상 화면용: 관리자 복구(바로 사용) */
export function applyRestore(profile, at = new Date()) {
  Object.assign(profile, { active: true, approved: true, withdrawn_at: null, withdraw_reason: null, retain_until: null, rejoined_at: new Date(at).toISOString() });
  return profile;
}

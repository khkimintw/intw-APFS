// 가상 화면에서 실제로 보내 보는 테스트 메일의 받는 주소 규칙(서버·화면 같이 쓴다).
// 허용: (1) 서버 설정 P1_PSEUDO_TEST_RECIPIENTS에 등록한 주소 (2) 로그인한 본인 계정 주소 (3) 회사 도메인(@intw.co.kr) 주소.
// 그 밖의 주소(실제 AC/VC·경영체 등)로는 가상 화면에서 절대 보내지 않는다.
export const TEST_MAIL_DOMAIN = 'intw.co.kr';
// 가상 화면 '선택한 n명에게 보내기' 한 번에 실제로 보내는 최대 통수(실수 방지)
export const MAX_REAL_PSEUDO_SENDS = 20;

const EMAIL = /^[^\s@<>(),;:]+@[^\s@<>(),;:]+\.[^\s@<>(),;:]+$/;
const clean = value => String(value || '').trim().toLowerCase();

export function parseTestRecipients(value) {
  return [...new Set(String(value || '').split(/[,;\s]+/).map(clean).filter(item => EMAIL.test(item)))];
}

export function testRecipientAllowed(email, { configured = [], ownEmail = '', domain = TEST_MAIL_DOMAIN } = {}) {
  const address = clean(email);
  if (!EMAIL.test(address)) return false;
  if (configured.map(clean).includes(address)) return true;
  if (ownEmail && clean(ownEmail) === address && !address.endsWith('.local')) return true;
  return !!domain && address.endsWith('@' + clean(domain));
}

// 왜 안 되는지(버튼 옆 안내)
export function testRecipientProblem(email, rule) {
  if (!String(email || '').trim()) return '받을 주소를 입력해 주세요.';
  if (!EMAIL.test(clean(email))) return '이메일 주소 모양을 확인해 주세요.';
  if (!testRecipientAllowed(email, rule)) return `가상 화면 테스트 메일은 내 계정 주소, @${rule?.domain || TEST_MAIL_DOMAIN} 주소, 등록된 테스트 주소로만 보낼 수 있어요.`;
  return '';
}

// 가상 화면 일괄 보내기: 허용된 테스트 주소는 실제로(최대 cap통), 나머지는 가상 기록만.
export function splitPseudoSend(recipients, rule, cap = MAX_REAL_PSEUDO_SENDS) {
  const real = [], simulated = [], overCap = [];
  for (const item of recipients || []) {
    if (!testRecipientAllowed(item?.email, rule)) simulated.push(item);
    else if (real.length < cap) real.push(item);
    else overCap.push(item);
  }
  return { real, simulated: [...simulated, ...overCap], overCap: overCap.length };
}

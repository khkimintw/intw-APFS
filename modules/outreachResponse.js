// AC/VC 모집 응답 화면(/r/{토큰}) 입력값 읽기·확인. 서버 응답 화면과 테스트가 함께 쓴다.
const validEmail = value => /^[^\s@<>(),;:]+@[^\s@<>(),;:]+\.[^\s@<>(),;:]+$/.test(String(value || '').trim());

// 응답 화면 입력값 → DB 함수에 넘길 값. 가능이면 me_*, 대리면 px_*.
export function readResponseForm(form) {
  const get = key => String(form?.get?.(key) ?? '').trim();
  const answer = ['yes', 'proxy', 'no'].includes(get('answer')) ? get('answer') : '';
  if (!answer || answer === 'no') return { answer, detail: {} };
  const p = answer === 'proxy' ? 'px_' : 'me_';
  return { answer, detail: { name: get(p + 'name'), org: get(p + 'org'), title: get(p + 'title'), phone: get(p + 'phone'), email: get(p + 'email'), consent: get('consent') === 'yes' } };
}
export function checkResponse({ answer, detail }, info) {
  if (!answer) return '참석 여부를 골라 주세요.';
  if (answer === 'no') return '';
  if (!detail.consent) return '개인정보 수집·이용에 동의해 주셔야 신청할 수 있어요.';
  const email = detail.email || (answer === 'yes' ? info.email : '');
  if (!(detail.name || (answer === 'yes' && info.name))) return '성함을 적어 주세요.';
  if (!(detail.org || (answer === 'yes' && info.org))) return '소속 기관을 적어 주세요.';
  if (!validEmail(email)) return '이메일 주소를 확인해 주세요.';
  if (detail.phone && !/^[0-9+\-\s().]{7,40}$/.test(detail.phone)) return '연락처는 숫자와 - 로 적어 주세요.';
  if (!detail.phone && (answer === 'proxy' || !info.phone_tail)) return '연락처를 적어 주세요.';
  return '';
}


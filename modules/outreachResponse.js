// AC/VC 모집 응답 화면(/r/{토큰}) 입력값 읽기·확인, 그리고 '실제 참석자'·'정보 수정 요청' 판단.
// 서버 응답 화면, 가상 화면(modules/pseudoOutreach.js), 관리자 화면, 테스트가 함께 쓴다. DB 함수 outreach_respond도 같은 규칙.
const validEmail = value => /^[^\s@<>(),;:]+@[^\s@<>(),;:]+\.[^\s@<>(),;:]+$/.test(String(value || '').trim());
const validPhone = value => /^[0-9+\-\s().]{7,40}$/.test(String(value || '').trim());

export const PERSON_FIELDS = ['name', 'org', 'title', 'email', 'phone'];
export const PERSON_LABEL = { name: '성함', org: '소속', title: '직책', email: '이메일', phone: '연락처' };
const LIMIT = { name: 50, org: 100, title: 50, email: 240, phone: 40 };

// 사람 정보 한 묶음 정리(길이 자르기, 이메일 소문자). 틀린 이메일·연락처는 뺀다.
export function cleanPerson(raw) {
  const out = {};
  for (const key of PERSON_FIELDS) {
    let value = String(raw?.[key] ?? '').replace(/\s+/g, ' ').trim().slice(0, LIMIT[key]);
    if (key === 'email') value = value.toLowerCase();
    if ((key === 'email' && value && !validEmail(value)) || (key === 'phone' && value && !validPhone(value))) value = '';
    out[key] = value;
  }
  return out;
}
// 비교용: 이메일은 소문자, 연락처는 숫자만, 나머지는 띄어쓰기·대소문자 무시.
const same = (key, a, b) => {
  const n = v => (key === 'email' ? String(v || '').trim().toLowerCase() : key === 'phone' ? String(v || '').replace(/\D/g, '') : String(v || '').replace(/\s+/g, '').toLowerCase());
  return n(a) === n(b);
};

// 받는 분이 응답 화면에서 고친 본인 정보 → 명단과 다른 칸만 { 칸: { from, to } }. 비운 칸은 '그대로'.
export function reportedChanges(contact, self) {
  if (!self) return null;
  const clean = cleanPerson(self), out = {};
  for (const key of PERSON_FIELDS) {
    if (!clean[key] || same(key, clean[key], contact?.[key])) continue;
    out[key] = { from: String(contact?.[key] || ''), to: clean[key] };
  }
  return Object.keys(out).length ? out : null;
}

// 실제 참석자가 메일 받은 분과 다른 사람인가: 성함이 다르면 다른 사람으로 본다(이메일만 바뀐 건 같은 분의 정보 수정).
export function attendeeDiffers(contact, attendee) {
  const name = String(attendee?.name || '').trim();
  return !!name && !same('name', name, contact?.name);
}

// 응답 → 저장할 값. answer: yes(본인) | proxy(다른 분) | no.
// detail: 참석하실 분 정보(yes면 받는 분 본인, proxy면 대신 참석하실 분) + self(받는 분 본인 정보 확인, proxy일 때).
export function responseRecord({ answer, detail = {}, contact, at = new Date().toISOString() }) {
  if (answer === 'no') return { response: { answer, at }, reported_info: null, actual_attendee: null, actual_differs: false };
  const person = cleanPerson(detail);
  if (answer === 'yes') { person.name ||= String(contact?.name || '').slice(0, 50); person.org ||= String(contact?.org || '').slice(0, 100); person.email ||= String(contact?.email || '').toLowerCase().slice(0, 240); }
  const response = { answer, ...person, consent_at: at, at };
  const differs = attendeeDiffers(contact, person);
  // 다른 분이 '참석 가능'에 자기 정보를 적은 경우: 그 정보는 받는 분 정보 수정이 아니라 실제 참석자다.
  const self = answer === 'proxy' ? detail.self : differs ? null : detail;
  return { response, reported_info: reportedChanges(contact, self), actual_attendee: differs ? person : null, actual_differs: differs };
}

// 실제 참석자(받는 분과 다를 때만). 예전 응답(대리 참석인데 actual_attendee가 없음)도 읽는다.
export function attendeeOf(participant, contact) {
  if (!participant) return null;
  if (participant.actual_attendee && participant.actual_differs !== false) return participant.actual_attendee;
  const r = participant.response;
  if (participant.actual_differs == null && r && r.answer === 'proxy' && attendeeDiffers(contact, r)) return cleanPerson(r);
  return null;
}
export const reportedOf = participant => (participant?.reported_info && typeof participant.reported_info === 'object' && Object.keys(participant.reported_info).length ? participant.reported_info : null);

// 확정 메일 받는 주소: 실제 참석자가 따로 있으면 그분께, 메일 받은 분은 참조(CC). 응답에서 이메일을 고쳤으면 새 주소로, 예전 주소는 참조.
export function confirmRecipient(contact, participant) {
  const base = String(contact?.email || '').trim().toLowerCase();
  const attendee = attendeeOf(participant, contact);
  const r = participant?.response;
  const answered = r && r.answer !== 'no' && validEmail(r.email) ? String(r.email).trim().toLowerCase() : '';
  const attendeeEmail = attendee && validEmail(attendee.email) ? String(attendee.email).trim().toLowerCase() : '';
  const to = attendeeEmail || answered || base;
  const cc = validEmail(base) && to !== base ? base : '';
  return { to, cc, toAttendee: !!attendeeEmail && to === attendeeEmail, attendee };
}

// 응답 화면 입력값 → DB 함수에 넘길 값. 가능이면 me_*, 대리면 px_*(+ 받는 분 확인 me_*를 self로).
export function readResponseForm(form) {
  const get = key => String(form?.get?.(key) ?? '').trim();
  const answer = ['yes', 'proxy', 'no'].includes(get('answer')) ? get('answer') : '';
  if (!answer || answer === 'no') return { answer, detail: {} };
  const pick = p => ({ name: get(p + 'name'), org: get(p + 'org'), title: get(p + 'title'), phone: get(p + 'phone'), email: get(p + 'email') });
  const consent = get('consent') === 'yes';
  if (answer === 'yes') return { answer, detail: { ...pick('me_'), consent } };
  return { answer, detail: { ...pick('px_'), consent, self: pick('me_') } };
}
export function checkResponse({ answer, detail }, info) {
  if (!answer) return '참석 여부를 골라 주세요.';
  if (answer === 'no') return '';
  if (!detail.consent) return '개인정보 수집·이용에 동의해 주셔야 신청할 수 있어요.';
  const self = answer === 'proxy' ? detail.self || {} : detail;
  if (self.email && !validEmail(self.email)) return (answer === 'proxy' ? '받는 분 ' : '') + '이메일 주소를 확인해 주세요.';
  if (self.phone && !validPhone(self.phone)) return (answer === 'proxy' ? '받는 분 ' : '') + '연락처는 숫자와 - 로 적어 주세요.';
  const who = answer === 'proxy' ? '실제 참석하실 분의 ' : '';
  const email = detail.email || (answer === 'yes' ? info.email : '');
  if (!(detail.name || (answer === 'yes' && info.name))) return who + '성함을 적어 주세요.';
  if (!(detail.org || (answer === 'yes' && info.org))) return who + '소속 기관을 적어 주세요.';
  if (!validEmail(email)) return who + '이메일 주소를 확인해 주세요.';
  if (detail.phone && !validPhone(detail.phone)) return who + '연락처는 숫자와 - 로 적어 주세요.';
  if (!detail.phone && (answer === 'proxy' || !info.phone_tail)) return who + '연락처를 적어 주세요.';
  if (answer === 'proxy' && !attendeeDiffers(info, detail)) return '대리 참석은 실제 참석하실 분의 성함을 적어 주세요. 메일 받은 분이 직접 오시면 "참석 가능"을 골라 주세요.';
  return '';
}

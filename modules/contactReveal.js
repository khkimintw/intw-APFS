// 경영체 연락처 가림·보기 규칙. 화면(기업 상세·목록 미리보기·정보 수정 패널)이 같은 규칙을 쓴다.
export const CONTACT_REVEAL_MS = 5 * 60 * 1000;

/** 끝 네 자리만 남기고 가린다: 010-1234-5678 → ***-****-5678 */
export function maskPhone(phone) {
  return phone ? String(phone).replace(/\d(?=(?:\D*\d){4})/g, '*') : '';
}

/** 이름은 첫 글자만: 김들녘 → 김** */
export function maskName(name) {
  const text = String(name || '').trim();
  return text ? text[0] + '**' : '';
}

/** tel: 링크용 번호. 숫자와 맨 앞 + 만 남긴다. 숫자가 없으면 빈 문자열. */
export function telHref(phone) {
  const raw = String(phone || '').trim();
  const digits = raw.replace(/[^\d]/g, '');
  if (digits.length < 3) return '';
  return 'tel:' + (raw.startsWith('+') ? '+' : '') + digits;
}

/** 보기 시각부터 5분이 지나면 다시 가린다. */
export function revealExpired(revealedAt, now = Date.now(), ttl = CONTACT_REVEAL_MS) {
  if (!revealedAt) return true;
  const at = typeof revealedAt === 'number' ? revealedAt : Date.parse(revealedAt);
  return !Number.isFinite(at) || now - at >= ttl;
}

/** 남은 시간 "4:59" */
export function revealRemaining(revealedAt, now = Date.now(), ttl = CONTACT_REVEAL_MS) {
  const at = typeof revealedAt === 'number' ? revealedAt : Date.parse(revealedAt);
  const left = Math.max(0, Math.ceil((at + ttl - now) / 1000));
  return `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
}

/** 대표자·담당자 두 줄. 값이 둘 다 없으면 그 줄은 뺀다. */
export function contactRows(source) {
  return [
    ['대표자', source?.representative_name, source?.representative_phone],
    ['담당자', source?.contact_name, source?.contact_phone],
  ].map(([label, name, phone]) => ({ label, name: String(name || ''), phone: String(phone || '') }));
}

// 목록·상세 응답에서는 관리자에게도 번호를 가려서 보낸다. 실제 번호는 '연락처 보기'(열람 기록)로만 받는다.
export const CONTACT_PHONE_FIELDS = ['representative_phone', 'contact_phone'];
const PHONE_KEY = /phone|tel|hp|전화|휴대|핸드폰|연락처/i;
// 0으로 시작하는 국내 전화번호 모양(010-1234-5678, 02 123 4567, 01012345678). 사업자번호·금액은 건드리지 않는다.
const PHONE_VALUE = /(?:^|[^\d])0\d{1,2}[\s\-.)]*\d{3,4}[\s\-.]*\d{4}(?!\d)/;
const NOT_PHONE_KEY = /사업자|등록번호|biz|이메일|email|메일/i;
export const isMaskedPhone = value => typeof value === 'string' && value.includes('*');

/** 경영체 응답의 연락처를 가린다. 원본 항목(source_payload)의 전화번호 칸·번호 모양 값도 가린다. */
export function maskCompanyContacts(company) {
  if (!company || typeof company !== 'object') return company;
  const out = { ...company };
  for (const key of CONTACT_PHONE_FIELDS) if (out[key]) out[key] = maskPhone(out[key]);
  if (out.source_payload && typeof out.source_payload === 'object' && !Array.isArray(out.source_payload)) {
    out.source_payload = Object.fromEntries(Object.entries(out.source_payload).map(([key, value]) =>
      [key, value && !NOT_PHONE_KEY.test(key) && (PHONE_KEY.test(key) || PHONE_VALUE.test(String(value))) && !/@/.test(String(value)) ? maskPhone(String(value)) : value]));
  }
  return out;
}

/** 저장 요청에서 가린 번호(***-****-1234)가 그대로 오면 바꾸지 않은 것으로 보고 뺀다. */
export function dropMaskedContacts(body) {
  if (!body || typeof body !== 'object') return body;
  const out = { ...body };
  for (const key of CONTACT_PHONE_FIELDS) if (isMaskedPhone(out[key])) delete out[key];
  return out;
}

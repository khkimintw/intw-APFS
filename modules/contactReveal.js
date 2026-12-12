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

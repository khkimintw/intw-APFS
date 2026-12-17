// '미배정에서 빼기': IR 직행·배정 불필요 등인데 미배정으로 남은 경영체를 관리자가 직접 뺀다(자동 판단이 틀렸을 때).
// 저장: companies.assign_excluded_at·assign_excluded_by·assign_excluded_reason (관리자 전용 DB 함수로만 바꾼다).
export const EXCLUDE_REASONS = ['IR 직행', '배정 불필요', '중복·잘못 들어옴', '기타'];
export const EXCLUDE_REASON_MAX = 200;

/** 요청 본문 { reason, memo } → { reason: '저장할 문장' } 또는 { error } */
export function exclusionInput(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: '빼는 이유를 골라 주세요.' };
  const reason = String(body.reason || '').trim();
  const memo = String(body.memo ?? '').replace(/\s+/g, ' ').trim();
  if (!EXCLUDE_REASONS.includes(reason)) return { error: '빼는 이유를 골라 주세요.' };
  if (reason === '기타' && !memo) return { error: "'기타'는 이유를 짧게 적어 주세요." };
  const text = memo ? `${reason} · ${memo}` : reason;
  if (text.length > EXCLUDE_REASON_MAX || memo.includes('\0')) return { error: `이유는 ${EXCLUDE_REASON_MAX}자까지 쓸 수 있어요.` };
  return { reason: text, irDirect: reason === 'IR 직행' };
}

// 실제(운영) 서버로 가상 화면의 id(p-…)가 섞여 나가지 않게 막는다.
// 가상 화면을 쓴 뒤 브라우저에 남은 선택값(경영체·컨설턴트 id)이 실제 화면에서 그대로 쓰이면
// 서버가 '올바른 대상 ID가 필요합니다.'(400)로 거절해 화면 맨 위에 빨간 오류가 떴다.
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = value => UUID_RE.test(String(value || ''));
const PSEUDO_ID = /^p-[A-Za-z0-9-]+$/;

/** 실제 서버 경로에 가상 id가 들어 있으면 true (경로 칸과 ?값 모두 본다). */
export function hasPseudoId(path) {
  const [pathname, query = ''] = String(path || '').split('?');
  if (pathname.split('/').some(part => PSEUDO_ID.test(decodeURIComponent(part)))) return true;
  return [...new URLSearchParams(query).values()].some(value => PSEUDO_ID.test(value));
}
/** 화면에 남아 있던 선택 id를 지금 모드에 맞게 거른다: 실제 화면은 UUID만, 가상 화면은 그대로. */
export function restoredId(value, pseudo) {
  if (!value) return '';
  return pseudo || isUuid(value) ? String(value) : '';
}

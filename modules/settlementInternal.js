// 내부용(컨설턴트 지급) 금액 계산. 회차 금액 = 그 회차에 고친 금액 ?? 종류별 기본 단가. 추가 항목은 컨설턴트별로 더한다.
export const INTERNAL_KINDS = [
  { id: 'diagnosis', label: '기업진단' },
  { id: 'consulting', label: '대면 컨설팅' },
  { id: 'consultingRemote', label: '비대면 컨설팅' },
];

/** 회차가 어느 단가를 쓰는지(청구 단가와 같은 기준: 컨설팅은 1~4차만) */
export function internalKindOf(session) {
  if (session?.kind === 'diagnosis') return 'diagnosis';
  if (session?.kind === 'consulting' && session.round_number >= 1 && session.round_number <= 4) return session.remote ? 'consultingRemote' : 'consulting';
  return null;
}

export function rateMap(rates = []) {
  const map = {};
  for (const row of rates) if (row && INTERNAL_KINDS.some(kind => kind.id === row.kind)) map[row.kind] = Number(row.amount) || 0;
  return map;
}

/** { amount: number|null, source: 'override'|'rate'|null, item } */
export function internalOf(session, rates, overrides) {
  const item = overrides?.get?.(session.id);
  if (item) return { amount: Number(item.amount) || 0, source: 'override', item };
  const kind = internalKindOf(session);
  if (kind && rates[kind] !== undefined) return { amount: rates[kind], source: 'rate', item: null };
  return { amount: null, source: null, item: null };
}

/** 분기 합계: 회차 금액 + 추가 항목. byConsultant: Map(id → 합계) */
export function internalTotals({ sessions = [], rates = {}, items = [], consultantOf = () => null }) {
  const overrides = new Map(items.filter(item => item.session_id).map(item => [item.session_id, item]));
  const extras = items.filter(item => !item.session_id);
  const byConsultant = new Map();
  const add = (id, value) => { if (id) byConsultant.set(id, (byConsultant.get(id) || 0) + value); };
  let total = 0, missing = 0;
  for (const session of sessions) {
    const { amount } = internalOf(session, rates, overrides);
    if (amount === null) { if (internalKindOf(session)) missing += 1; continue; }
    total += amount; add(consultantOf(session), amount);
  }
  for (const item of extras) { total += Number(item.amount) || 0; add(item.consultant_id, Number(item.amount) || 0); }
  return { total, missing, byConsultant, overrides, extras };
}

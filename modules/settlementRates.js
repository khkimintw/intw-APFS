// 단가 표: 회차 종류 × 권역(수도권/지방) × 용도(외부용 = 농금원 청구, 내부용 = 인트윈 내부 지급).
// 회차 금액 = 그 회차에 고친 내부용 금액(내부용만) ?? 단가 표. 추가·조정 항목은 내부용에 더한다.
import { CLAIM_PRICES } from './settlementClaim.js';
import { capitalArea, province } from './managementLog.js';

export const RATE_KINDS = [
  { id: 'diagnosis', label: '기업진단', hint: '현장코칭 1회' },
  { id: 'consulting', label: '맞춤형 컨설팅 · 대면', hint: '1~4차 1회' },
  { id: 'consultingRemote', label: '맞춤형 컨설팅 · 비대면', hint: '1~4차 1회' },
  { id: 'irDeck', label: 'IR-DECK (디자인)', hint: '1건' },
  { id: 'presentation', label: '사업설명회', hint: '1회 (권역 무관, 수도권 칸 사용)' },
];
export const REGIONS = [{ id: 'capital', label: '수도권' }, { id: 'local', label: '지방' }];
export const AUDIENCES = [{ id: 'external', label: '외부용', hint: '농금원 청구' }, { id: 'internal', label: '내부용', hint: '인트윈 내부' }];
export const DEFAULT_EXTERNAL = Object.freeze({ diagnosis: CLAIM_PRICES.diagnosis, consulting: CLAIM_PRICES.consulting, consultingRemote: CLAIM_PRICES.consultingRemote, irDeck: CLAIM_PRICES.irDeck, presentation: CLAIM_PRICES.presentation });

/** rows [{audience, kind, region, amount}] → table[audience][kind][region] = 금액(없으면 undefined). 외부용 빈 칸은 청구 기본 단가. */
export function rateTable(rows = []) {
  const table = { external: {}, internal: {} };
  for (const audience of ['external', 'internal']) for (const kind of RATE_KINDS) table[audience][kind.id] = {};
  for (const row of rows) {
    if (!table[row?.audience]?.[row.kind] || !REGIONS.some(region => region.id === row.region)) continue;
    table[row.audience][row.kind][row.region] = Number(row.amount) || 0;
  }
  for (const kind of RATE_KINDS) for (const region of REGIONS) if (table.external[kind.id][region.id] === undefined) table.external[kind.id][region.id] = DEFAULT_EXTERNAL[kind.id];
  return table;
}
export const internalReady = table => RATE_KINDS.some(kind => REGIONS.some(region => table.internal[kind.id][region.id] !== undefined));

/** 경영체 권역: 'capital' | 'local' | null(주소로 못 찾음) */
export function regionOf(company) {
  const area = capitalArea(province(company));
  return area === '수도권' ? 'capital' : area === '지방' ? 'local' : null;
}

/** 회차가 어느 단가를 쓰는지(청구 기준: 컨설팅은 1~4차만) */
export function sessionKind(session) {
  if (session?.kind === 'diagnosis') return 'diagnosis';
  if (session?.kind === 'consulting' && session.round_number >= 1 && session.round_number <= 4) return session.remote ? 'consultingRemote' : 'consulting';
  return null;
}

/** 단가 한 칸. 권역을 모르면 수도권 칸을 쓴다(두 칸이 다를 때만 화면에 알린다). */
export function rateOf(table, audience, kind, region) {
  const cell = table?.[audience]?.[kind];
  if (!cell) return null;
  const value = cell[region || 'capital'];
  return value === undefined ? null : value;
}

/** 회차 금액 { external, internal, internalSource: 'override'|'rate'|null, item, region, kind } */
export function sessionAmounts(session, company, table, overrides) {
  const kind = sessionKind(session), region = regionOf(company);
  const item = overrides?.get?.(session.id) || null;
  const external = kind ? rateOf(table, 'external', kind, region) : null;
  const internal = item ? Number(item.amount) || 0 : kind ? rateOf(table, 'internal', kind, region) : null;
  return { kind, region, external, internal, internalSource: item ? 'override' : internal === null ? null : 'rate', item };
}

/** 분기 요약: 합계·컨설턴트별·월별·종류별. presentations = 사업설명회 횟수 */
export function quarterSummary({ sessions = [], companyOf = () => null, table, items = [], presentations = 0, irDecks = [] }) {
  const overrides = new Map(items.filter(item => item.session_id).map(item => [item.session_id, item]));
  const extras = items.filter(item => !item.session_id);
  const byConsultant = new Map(), byMonth = new Map(), byKind = new Map();
  const bump = (map, key, external, internal) => { if (!key) return; const row = map.get(key) || { external: 0, internal: 0, count: 0 }; row.external += external || 0; row.internal += internal || 0; row.count += 1; map.set(key, row); };
  let external = 0, internal = 0, missing = 0, unknownRegion = 0;
  for (const session of sessions) {
    const company = companyOf(session);
    const amounts = sessionAmounts(session, company, table, overrides);
    if (!amounts.kind) continue;
    if (!amounts.region) { const cell = table.external[amounts.kind], inner = table.internal[amounts.kind]; if (cell.capital !== cell.local || inner.capital !== inner.local) unknownRegion += 1; }
    if (amounts.internal === null) missing += 1;
    external += amounts.external || 0; internal += amounts.internal || 0;
    bump(byConsultant, company?.consultant_id, amounts.external, amounts.internal);
    bump(byMonth, String(session.scheduled_on || '').slice(0, 7), amounts.external, amounts.internal);
    bump(byKind, amounts.kind, amounts.external, amounts.internal);
  }
  // irDecks: [{company, day}] IR-DECK(디자인) 진행. 경영체 권역 단가, 담당 컨설턴트·진행 월로 묶는다.
  for (const { company, day } of irDecks) {
    const region = regionOf(company);
    const ext = rateOf(table, 'external', 'irDeck', region), int = rateOf(table, 'internal', 'irDeck', region);
    if (int === null) missing += 1;
    external += ext || 0; internal += int || 0;
    bump(byConsultant, company?.consultant_id, ext, int);
    bump(byMonth, String(day || '').slice(0, 7), ext, int);
    bump(byKind, 'irDeck', ext, int);
  }
  // presentations: 횟수 또는 발표 날짜 목록('YYYY-MM-DD'). 날짜를 주면 월별 막대에도 들어간다.
  const days = Array.isArray(presentations) ? presentations : [];
  const times = Array.isArray(presentations) ? presentations.length : Number(presentations) || 0;
  if (times) {
    const one = { ext: rateOf(table, 'external', 'presentation', 'capital') || 0, int: rateOf(table, 'internal', 'presentation', 'capital') || 0 };
    external += one.ext * times; internal += one.int * times;
    byKind.set('presentation', { external: one.ext * times, internal: one.int * times, count: times });
    for (const day of days) { const row = byMonth.get(String(day).slice(0, 7)) || { external: 0, internal: 0, count: 0 }; row.external += one.ext; row.internal += one.int; byMonth.set(String(day).slice(0, 7), row); }
  }
  for (const item of extras) {
    const amount = Number(item.amount) || 0; internal += amount;
    const row = byConsultant.get(item.consultant_id) || { external: 0, internal: 0, count: 0 }; row.internal += amount; byConsultant.set(item.consultant_id, row);
    const extra = byKind.get('extra') || { external: 0, internal: 0, count: 0 }; extra.internal += amount; extra.count += 1; byKind.set('extra', extra);
  }
  return { external, internal, margin: external - internal, missing, unknownRegion, byConsultant, byMonth, byKind, overrides, extras };
}

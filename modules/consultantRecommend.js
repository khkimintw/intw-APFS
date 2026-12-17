// 컨설턴트 추천. 지역 일치 + 전문분야 + 남은 정원 + (알 수 있으면) 대략 이동 거리로 점수를 매기는 순수 함수 모음.
import { workloadByConsultant } from './consultants.js';
import { areaOf, approxKm, distanceText } from './regionCentroids.js';
import { baseOf } from './visitRoute.js';

export const PROVINCES = [
  ['서울', /^서울/], ['부산', /^부산/], ['대구', /^대구/], ['인천', /^인천/], ['광주', /^광주/], ['대전', /^대전/], ['울산', /^울산/], ['세종', /^세종/],
  ['경기', /^경기/], ['강원', /^강원/], ['충북', /^충(청북|북)/], ['충남', /^충(청남|남)/], ['전북', /^전(라북|북)/], ['전남', /^전(라남|남)/],
  ['경북', /^경(상북|북)/], ['경남', /^경(상남|남)/], ['제주', /^제주/],
];
// 명단에 “충청”, “수도권”처럼 묶음으로 적은 지역을 시·도로 풀어 준다.
export const GROUPS = {
  수도권: ['서울', '경기', '인천'], 충청: ['충북', '충남', '대전', '세종'], 호남: ['전북', '전남', '광주'], 영남: ['경북', '경남', '부산', '대구', '울산'],
  강원제주: ['강원', '제주'], 강원: ['강원'], 제주: ['제주'], 전라: ['전북', '전남', '광주'], 경상: ['경북', '경남', '부산', '대구', '울산'],
};

export function provinceOf(address) {
  const head = String(address || '').trim();
  if (!head) return '';
  return PROVINCES.find(([, pattern]) => pattern.test(head))?.[0] || '';
}

export function expandRegions(values) {
  const out = new Set();
  for (const value of values || []) {
    const key = String(value).replace(/[\s·,]/g, '');
    if (!key) continue;
    if (GROUPS[key]) { GROUPS[key].forEach(p => out.add(p)); continue; }
    const province = PROVINCES.find(([short, pattern]) => short === key || pattern.test(key))?.[0];
    if (province) { out.add(province); continue; }
    // “충청남도 천안시”처럼 길게 적은 값은 앞부분으로 시·도를 찾는다.
    const loose = PROVINCES.find(([, pattern]) => pattern.test(String(value).trim()))?.[0];
    if (loose) out.add(loose);
  }
  return out;
}

// 시·도 목록(화면 칩용)과 묶음 바로가기
export const PROVINCE_NAMES = PROVINCES.map(([name]) => name);
export const REGION_SHORTCUTS = ['수도권', '충청', '호남', '영남', '강원제주'];
// 경영체 업종 칸: 테마 열 + 원본 엑셀의 대구분·소구분·테마·업종·품목
const SECTOR_KEYS = ['대구분', '소구분', '테마', '업종', '품목', '주요 품목', '주요품목', '분야'];
/** 띄어쓰기·대소문자·가운뎃점 차이를 없앤 비교용 글자 */
export const norm = value => String(value ?? '').toLowerCase().replace(/[\s·.,/()\-_]+/g, '');
export function companySectors(company) {
  const payload = company?.source_payload || {};
  return [company?.theme, ...SECTOR_KEYS.map(key => payload[key])].map(value => String(value ?? '').trim()).filter(Boolean);
}
function companyText(company) {
  return norm([...companySectors(company), company.business_summary, company.business_name].filter(Boolean).join(' '));
}
/** 전문분야 입력 제안: 경영체 업종(테마·대구분·소구분)에서 많이 나온 순 */
export function expertiseSuggestions(companies = [], limit = 30) {
  const count = new Map();
  for (const company of companies) for (const value of companySectors(company)) for (const part of value.split(/[,/·]/)) {
    const tag = part.trim(); if (!tag || tag.length > 30) continue;
    count.set(tag, (count.get(tag) || 0) + 1);
  }
  return [...count.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ko')).slice(0, limit).map(([tag]) => tag);
}

/** 거리 가점: 가까울수록 높다(지역 일치 50점보다 작게 둬 시·도 규칙을 뒤집지 않는다). */
export function distanceScore(km) {
  if (km == null) return 0;
  return km <= 20 ? 15 : km <= 40 ? 12 : km <= 70 ? 8 : km <= 120 ? 4 : 0;
}
// 같은 경영체 배열로 여러 번 추천할 때 컨설턴트 기준점을 한 번만 계산한다.
const baseCache = new WeakMap();
function cachedBase(consultant, companies) {
  if (!companies || typeof companies !== 'object') return baseOf(consultant, []);
  let map = baseCache.get(companies);
  if (!map) { map = new Map(); baseCache.set(companies, map); }
  const key = consultant.id + '|' + JSON.stringify(consultant.region || '');
  if (!map.has(key)) map.set(key, baseOf(consultant, companies));
  return map.get(key);
}

/**
 * 한 컨설턴트의 점수와 이유. 정원이 찼으면 full=true.
 * base(출발 기준점, visitRoute.baseOf)가 시·군·구 단위이면 대략 거리(km)를 점수와 이유에 넣는다.
 */
export function scoreConsultant(company, consultant, load, base = undefined) {
  const reasons = [];
  let score = 0;
  const province = provinceOf(company.address);
  const regionMatch = !!province && expandRegions(consultant.region).has(province);
  if (regionMatch) { score += 50; reasons.push('지역 일치'); }
  const body = companyText(company);
  const hits = (consultant.expertise || []).filter(tag => norm(tag) && body.includes(norm(tag)));
  if (hits.length) { score += Math.min(40, 25 + (hits.length - 1) * 8); reasons.push(`전문분야 일치(${hits.slice(0, 2).join('·')})`); }
  const capacity = consultant.capacity || 10;
  const used = load[consultant.id] || 0;
  const full = used >= capacity;
  score += full ? -100 : Math.round(20 * (1 - used / capacity));
  reasons.push(`담당 ${used}/${capacity}${full ? ' (정원 참)' : ''}`);
  const start = base === undefined ? baseOf(consultant, []) : base;
  const target = start?.level === 'city' ? areaOf(company.address) : null;
  const km = target?.level === 'city' ? approxKm(start, target) : null;
  if (km != null) {
    score += distanceScore(km);
    reasons.push(`${start.key === target.key ? '같은 시·군·구 · ' : ''}${start.label}에서 ${distanceText(km)}`);
  }
  return { score, reasons, full, regionMatch, used, capacity, km, base: start || null };
}

/** 활성 컨설턴트 중 상위 후보. 정원이 찬 사람은 맨 뒤로 보낸다. */
export function recommend(company, consultants, companies, { limit = 3, load } = {}) {
  const current = load || workloadByConsultant(companies);
  return (consultants || []).filter(item => item.active !== false)
    .map(consultant => ({ consultant, ...scoreConsultant(company, consultant, current, cachedBase(consultant, companies)) }))
    .sort((a, b) => Number(a.full) - Number(b.full) || b.score - a.score || (a.km ?? 999) - (b.km ?? 999) || a.used - b.used || String(a.consultant.name).localeCompare(String(b.consultant.name), 'ko'))
    .slice(0, limit)
    .map(item => ({ ...item, text: item.reasons.join(' · ') }));
}

/**
 * 미배정 경영체 전부에 대한 자동 배정 제안. 한 명씩 배정하면서 담당 수를 올려 가며 고르게 나눈다.
 * 후보가 없거나 모두 정원이 찼으면 consultant가 null이다. 화면에서 고친 뒤 적용한다.
 */
export function planAutoAssign(unassigned, consultants, companies) {
  const load = { ...workloadByConsultant(companies) };
  const ordered = [...unassigned].sort((a, b) => {
    const pa = recommend(a, consultants, companies, { limit: 99, load }).filter(r => r.regionMatch && !r.full).length;
    const pb = recommend(b, consultants, companies, { limit: 99, load }).filter(r => r.regionMatch && !r.full).length;
    return (pa || 99) - (pb || 99) || String(a.business_name).localeCompare(String(b.business_name), 'ko');
  });
  const plan = ordered.map(company => {
    const [best] = recommend(company, consultants, companies, { limit: 1, load });
    if (!best || best.full) return { company, consultant: null, text: '맡을 수 있는 컨설턴트가 없어요' };
    load[best.consultant.id] = (load[best.consultant.id] || 0) + 1;
    return { company, consultant: best.consultant, text: best.text };
  });
  return plan;
}

// 컨설턴트 방문 동선 제안. 시·군·구 중심 좌표 기반 근사값이라 실제 길찾기와 다를 수 있다.
import { areaOf, approxKm } from './regionCentroids.js';

export const CLUSTER_KM = 40;     // 한 번에 묶어 갈 만한 다음 방문지까지 거리(대략 도로 km)
export const NEARBY_KM = 30;      // ‘이번 방문 때 같이 들를 만한 곳’ 기준
export const MAX_STOPS = 4;       // 하루에 들를 수 있는 곳 수(대략)
const DONE_STATUS = /포기|완료/;
const VISIT_STATUS = /배정 대기|진단 대기|컨설팅 진행/;

const asList = value => Array.isArray(value) ? value : String(value ?? '').split(/[,;/、\n]/);

/** 회사 → 담당자 id 목록(지정 컨설턴트 포함) */
export function consultantIdsOf(company) {
  return [company?.consultant_id, company?.assigned_consultant_id].filter(Boolean);
}

/**
 * 컨설턴트의 출발 기준점.
 * 1) 등록 지역(region) 중 시·군·구까지 적힌 값 → 'region'
 * 2) 진행 중인 담당 경영체가 가장 많은 시·군·구 → 'history'
 * 3) 등록 지역이 시·도 하나뿐이면 그 시·도 중심 → 'province'
 * 못 찾으면 null.
 */
export function baseOf(consultant, companies = []) {
  const tags = asList(consultant?.region).map(item => String(item ?? '').trim()).filter(Boolean);
  for (const tag of tags) {
    const area = areaOf(tag);
    if (area?.level === 'city') return { ...area, source: 'region', text: `등록 지역 ${area.label}` };
  }
  const id = consultant?.id || null;
  const counts = new Map();
  // id가 없으면(내 경영체 화면) 넘겨받은 목록 전체를 내 담당으로 본다.
  for (const company of companies || []) {
    if ((id && !consultantIdsOf(company).includes(id)) || DONE_STATUS.test(company.status || '')) continue;
    const area = areaOf(company.address);
    if (area?.level !== 'city') continue;
    const entry = counts.get(area.key) || { area, n: 0 };
    entry.n += 1; counts.set(area.key, entry);
  }
  const provinces = new Set(tags.map(tag => areaOf(tag)?.province).filter(Boolean));
  let best = null;
  for (const entry of counts.values()) {
    // 등록 시·도가 있으면 그 안의 지역을 우선
    const inside = !provinces.size || provinces.has(entry.area.province);
    const bestInside = best && (!provinces.size || provinces.has(best.area.province));
    if (!best || (inside && !bestInside) || (inside === bestInside && (entry.n > best.n || (entry.n === best.n && entry.area.key.localeCompare(best.area.key, 'ko') < 0)))) best = entry;
  }
  if (best) return { ...best.area, source: 'history', text: `담당 경영체가 많은 ${best.area.label}` };
  if (provinces.size === 1) {
    const area = areaOf([...provinces][0]);
    if (area) return { ...area, source: 'province', text: `등록 지역 ${area.label}` };
  }
  return null;
}

const todayKst = () => new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);

/**
 * 방문이 남은 담당 경영체. 앞으로 잡힌 대면 회차가 있거나, 진행 단계(배정·진단 대기, 컨설팅 진행)인 곳.
 * 각 항목: { company, area, nextDate, nextLabel }
 */
export function pendingVisits(companies = [], sessions = [], consultantId, { today = todayKst() } = {}) {
  const byCompany = new Map();
  for (const item of sessions || []) {
    if (item.remote || !item.scheduled_on || item.scheduled_on < today) continue;
    const list = byCompany.get(item.company_id) || [];
    list.push(item); byCompany.set(item.company_id, list);
  }
  const out = [];
  for (const company of companies || []) {
    if (consultantId && !consultantIdsOf(company).includes(consultantId)) continue;
    if (/포기/.test(company.status || '')) continue;
    const upcoming = (byCompany.get(company.id) || []).sort((a, b) => a.scheduled_on.localeCompare(b.scheduled_on));
    const active = !company.status || VISIT_STATUS.test(company.status);
    if (!upcoming.length && (!active || DONE_STATUS.test(company.status || ''))) continue;
    const next = upcoming[0];
    out.push({
      company, area: areaOf(company.address), nextDate: next?.scheduled_on || '',
      nextLabel: next ? `${next.kind === 'diagnosis' ? '진단' : '컨설팅'} ${next.round_number}회` : '',
    });
  }
  return out;
}

/**
 * 방문지를 하루 동선으로 묶는다.
 * 기준점에서 가장 가까운 곳부터 시작해, 마지막 방문지에서 CLUSTER_KM 안의 가장 가까운 곳을 차례로 붙인다(최근접 이웃).
 * 반환: { trips: [{ stops:[{...visit, legKm}], km, returnKm, region, sameDay }], unlocated: [visit] }
 */
export function planTrips(visits, base, { clusterKm = CLUSTER_KM, maxStops = MAX_STOPS } = {}) {
  const located = visits.filter(item => item.area);
  const unlocated = visits.filter(item => !item.area);
  const start = base || located[0]?.area || null;
  const left = [...located];
  const trips = [];
  const near = (from, list) => list.map(item => ({ item, km: approxKm(from, item.area) }))
    .sort((a, b) => a.km - b.km || String(a.item.nextDate || '9').localeCompare(String(b.item.nextDate || '9')) || String(a.item.company.business_name).localeCompare(String(b.item.company.business_name), 'ko'));
  while (left.length) {
    const [first] = near(start, left);
    const stops = [{ ...first.item, legKm: first.km }];
    left.splice(left.indexOf(first.item), 1);
    while (stops.length < maxStops && left.length) {
      const [next] = near(stops.at(-1).area, left);
      if (!next || next.km > clusterKm) break;
      stops.push({ ...next.item, legKm: next.km });
      left.splice(left.indexOf(next.item), 1);
    }
    const returnKm = approxKm(stops.at(-1).area, start);
    const km = stops.reduce((sum, stop) => sum + stop.legKm, 0) + returnKm;
    const dated = stops.filter(stop => stop.nextDate);
    const sameDay = dated.length && dated.length < stops.length ? dated[0].nextDate : '';
    const labels = [...new Set(stops.map(stop => stop.area.label))];
    trips.push({ stops, km, returnKm, region: labels.slice(0, 3).join('·') + (labels.length > 3 ? ' 외' : ''), sameDay });
  }
  // 같은 날 잡힌 두 곳이 서로 멀면 알려 준다.
  const clashes = [];
  const dated = located.filter(item => item.nextDate);
  for (let i = 0; i < dated.length; i++) for (let j = i + 1; j < dated.length; j++) {
    if (dated[i].nextDate !== dated[j].nextDate) continue;
    const km = approxKm(dated[i].area, dated[j].area);
    if (km > clusterKm * 2) clashes.push({ date: dated[i].nextDate, a: dated[i].company, b: dated[j].company, km });
  }
  return { trips, unlocated, clashes, base: start };
}

/** 이 경영체 방문 때 같은 담당자의 근처(기본 30km) 경영체. 가까운 순. */
export function nearbyCompanies(company, companies = [], sessions = [], { km = NEARBY_KM, today } = {}) {
  const ids = consultantIdsOf(company);
  const here = areaOf(company?.address);
  if (!ids.length || !here) return [];
  const seen = new Set([company.id]);
  const out = [];
  for (const id of ids) for (const visit of pendingVisits(companies, sessions, id, { today })) {
    if (seen.has(visit.company.id) || !visit.area) continue;
    seen.add(visit.company.id);
    const distance = approxKm(here, visit.area);
    if (distance <= km) out.push({ ...visit, km: distance });
  }
  return out.sort((a, b) => a.km - b.km || String(a.company.business_name).localeCompare(String(b.company.business_name), 'ko'));
}

/** 카카오맵 길찾기 링크(키 불필요). 주소가 없으면 지역 이름을 쓴다. */
export function kakaoRouteUrl(from, to) {
  const name = point => String(point?.address || point?.key || point?.label || '').trim();
  const s = name(from), e = name(to);
  if (!e) return '';
  return 'https://map.kakao.com/?' + (s ? 'sName=' + encodeURIComponent(s) + '&' : '') + 'eName=' + encodeURIComponent(e);
}

'use client';
// 방문 동선 제안: 담당 경영체를 가까운 곳끼리 묶어 하루 동선으로 보여 준다(시·군·구 중심 좌표 기반 근사값).
import { useMemo, useState } from 'react';
import { baseOf, kakaoRouteUrl, nearbyCompanies, pendingVisits, planTrips, CLUSTER_KM, NEARBY_KM } from '../../modules/visitRoute';
import { distanceText } from '../../modules/regionCentroids';
import { PersonLink } from '../people/PersonPanel';
import './visitRoute.css';

const shortDate = date => date ? `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}` : '';
const MapLink = ({ from, to, children = '경로 보기' }) => {
  const href = kakaoRouteUrl(from, to);
  return href ? <a className="vr-map" href={href} target="_blank" rel="noreferrer" title="카카오맵에서 경로 보기 (새 탭)">{children} ↗</a> : null;
};
function tripHint(trip) {
  const dates = [...new Set(trip.stops.map(stop => stop.nextDate).filter(Boolean))].sort();
  if (dates.length > 1) return `같은 날 묶어 가면 좋은 곳이에요. 지금은 ${dates.map(shortDate).join('·')}로 나뉘어 있어요. 한 날로 맞추면 이동을 줄일 수 있어요.`;
  if (trip.sameDay) return `같은 날 묶어 가면 좋은 곳이에요. ${shortDate(trip.sameDay)} 방문 때 나머지도 함께 들르면 이동을 줄일 수 있어요.`;
  return '같은 날 묶어 가면 좋은 곳이에요.';
}
const ROUTE_NOTE = `거리는 시·군·구 중심 좌표의 직선거리 × 1.3으로 낸 대략값이고, 시간은 평균 60km/h + 10분으로 잡았어요. ${CLUSTER_KM}km 안의 가까운 곳끼리, 하루 4곳까지 묶었습니다. 실제 경로는 카카오맵에서 확인해 주세요.`;

/**
 * 한 컨설턴트의 방문 동선.
 * consultantId가 없으면 companies 전체를 내 담당으로 본다(내 경영체 화면).
 */
export function VisitRouteCard({ companies = [], sessions = [], consultant = null, consultantId = null, onPick, title = '방문 동선 제안', defaultOpen = true }) {
  const [more, setMore] = useState(false);
  const plan = useMemo(() => {
    const visits = pendingVisits(companies, sessions, consultantId);
    const base = baseOf(consultant || { id: consultantId }, companies);
    return { visits, base, ...planTrips(visits, base) };
  }, [companies, sessions, consultant, consultantId]);
  const { trips, unlocated, clashes, base, visits } = plan;
  const shown = more ? trips : trips.slice(0, 5);
  const fromBase = base ? { key: base.key } : null;
  return <details className="surface visit-route" open={defaultOpen}>
    <summary><span className="vr-title"><b>{title}</b>
      {visits.length > 0 && <span className="pill">방문 남은 {visits.length}곳 · 동선 {trips.length}개</span>}</span>
      <small>{base ? `출발 기준: ${base.text}` : visits.length ? '출발 기준을 몰라 가장 먼저 찾은 방문지에서 시작해요' : ''}</small></summary>
    {!visits.length ? <div className="empty-state">방문이 남은 경영체가 없어요. (진단·컨설팅 진행 중이거나 앞으로 방문일이 잡힌 곳을 보여 줘요)</div> : <>
      {clashes.length > 0 && <div className="alert vr-clash" role="note">{clashes.slice(0, 3).map(item => <span key={item.date + item.a.id + item.b.id}>⚠ {shortDate(item.date)}에 {item.a.business_name}와(과) {item.b.business_name}이(가) 함께 잡혀 있는데 서로 {distanceText(item.km)} 떨어져 있어요.</span>)}</div>}
      <ol className="vr-trips">{shown.map((trip, index) => <li key={trip.stops[0].company.id} className="vr-trip">
        <div className="vr-trip-head">
          <b>동선 {index + 1} · {trip.region}</b>
          <span>{trip.stops.length}곳 · 출발지 왕복 {distanceText(trip.km)}</span>
          <MapLink from={fromBase} to={trip.stops.at(-1).company}>{trip.stops.length > 1 ? '마지막 방문지까지 경로' : '경로 보기'}</MapLink>
        </div>
        {trip.stops.length > 1 && <p className="vr-hint">{tripHint(trip)}</p>}
        <ol className="vr-stops">{trip.stops.map((stop, i) => <li key={stop.company.id}>
          <span className="vr-step" aria-hidden="true">{i + 1}</span>
          <div className="vr-stop-main">
            <button type="button" className="text-button vr-company" onClick={() => onPick?.(stop.company)} title={`${stop.company.business_name} 상세 보기`}>{stop.company.business_name}</button>
            <small>{stop.area.label} · {i === 0 ? (base ? '출발지에서' : '시작') : '앞 방문지에서'} {distanceText(stop.legKm)}</small>
          </div>
          <div className="vr-stop-side">
            {stop.nextDate ? <span className="pill blue">{shortDate(stop.nextDate)} {stop.nextLabel}</span> : <span className="pill">{stop.company.status || '일정 미정'}</span>}
            <MapLink from={i === 0 ? fromBase : trip.stops[i - 1].company} to={stop.company}>경로</MapLink>
          </div>
        </li>)}</ol>
      </li>)}</ol>
      {trips.length > 5 && <button type="button" className="text-button" onClick={() => setMore(value => !value)}>{more ? '접기' : `동선 ${trips.length - 5}개 더 보기`}</button>}
      {unlocated.length > 0 && <div className="vr-unlocated"><b>주소로 위치를 찾지 못한 곳 {unlocated.length}곳</b> · 시·군·구가 들어간 주소를 입력하면 동선에 들어가요.
        <ul>{unlocated.map(item => <li key={item.company.id}><button type="button" className="text-button" onClick={() => onPick?.(item.company)}>{item.company.business_name}</button>{item.company.address ? <small> · {item.company.address}</small> : <small> · 주소 미입력</small>}</li>)}</ul></div>}
    </>}
    <p className="fine-print vr-note">ⓘ {ROUTE_NOTE}</p>
  </details>;
}

/** 관리자·헤드용: 컨설턴트를 골라 그 사람의 방문 동선을 본다. */
export function VisitRoutePanel({ companies = [], sessions = [], people = [], peopleById = {}, onPick }) {
  const options = useMemo(() => {
    const count = new Map(), kinds = new Map();
    for (const visit of pendingVisits(companies, sessions, null)) {
      const id = visit.company.consultant_id || visit.company.assigned_consultant_id;
      if (!id) continue;
      count.set(id, (count.get(id) || 0) + 1);
      kinds.set(id, visit.company.consultant_id ? 'consultant' : 'profile');
    }
    return [...count.entries()].map(([id, n]) => {
      const person = people.find(item => item.id === id || item.profile_id === id) || null;
      return { id, n, person, type: kinds.get(id), name: person?.display_name || person?.name || peopleById[id]?.display_name || '담당자' };
    }).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name, 'ko'));
  }, [companies, sessions, people, peopleById]);
  const [picked, setPicked] = useState('');
  const current = options.find(item => item.id === picked) || options[0] || null;
  return <section className="visit-route-panel" aria-labelledby="visit-route-panel-title">
    <div className="vr-panel-head"><div><span className="eyebrow">컨설턴트별 이동 계획</span><h3 id="visit-route-panel-title">방문 동선</h3>
      <p>담당 경영체 중 방문이 남은 곳을 가까운 곳끼리 묶어 하루 동선으로 제안해요.</p></div>
      {options.length > 0 && <label>컨설턴트<select value={current?.id || ''} onChange={event => setPicked(event.target.value)}>
        {options.map(item => <option key={item.id} value={item.id}>{item.name} · 방문 남은 {item.n}곳</option>)}</select></label>}
    </div>
    {current ? <>
      <p className="vr-who">담당 <PersonLink type={current.type} id={current.id} title={`${current.name} 상세 보기`}>{current.name}</PersonLink></p>
      <VisitRouteCard key={current.id} companies={companies} sessions={sessions} consultant={current.person ? { ...current.person, id: current.id } : { id: current.id }} consultantId={current.id} onPick={onPick} title={`${current.name}님의 방문 동선`}/>
    </> : <div className="empty-state">방문이 남은 배정 경영체가 없어요.</div>}
  </section>;
}

/** 회차 일정을 잡을 때: 같은 담당자의 근처 경영체 */
export function NearbyVisits({ company, companies = [], sessions = [], onPick }) {
  const list = useMemo(() => nearbyCompanies(company, companies, sessions), [company, companies, sessions]);
  if (!company?.address || !(company.consultant_id || company.assigned_consultant_id)) return null;
  return <section className="vr-nearby" aria-labelledby="vr-nearby-title">
    <h4 id="vr-nearby-title">이번 방문 때 같이 들를 만한 곳 <small>같은 담당 · 약 {NEARBY_KM}km 안</small></h4>
    {list.length ? <ul>{list.slice(0, 6).map(item => <li key={item.company.id}>
      <button type="button" className="text-button vr-company" onClick={() => onPick?.(item.company)}>{item.company.business_name}</button>
      <small>{item.area.label} · {distanceText(item.km)}</small>
      {item.nextDate ? <span className="pill blue">{shortDate(item.nextDate)} {item.nextLabel}</span> : <span className="pill">{item.company.status || '일정 미정'}</span>}
      <MapLink from={company} to={item.company}>경로</MapLink>
    </li>)}</ul> : <p className="fine-print">근처에 방문이 남은 같은 담당 경영체가 없어요.</p>}
  </section>;
}

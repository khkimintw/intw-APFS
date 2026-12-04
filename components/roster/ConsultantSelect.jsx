'use client';
import { useMemo } from 'react';
import { recommend } from '../../modules/consultantRecommend';

// 담당 컨설턴트 고르기. 맨 위에 이 경영체에 맞는 추천 3명, 아래에 명단 전체를 보여 준다.
// consultants: rosterAsPerson() 결과 목록(담당 수 포함). company가 없으면 추천 없이 전체만 보인다.
export default function ConsultantSelect({ value, onChange, consultants, company, companies = [], allowNone = true, noneLabel = '미배정', disabled, label = '담당 컨설턴트 선택', className }) {
  const active = useMemo(() => consultants.filter(item => item.active), [consultants]);
  const load = useMemo(() => Object.fromEntries(consultants.map(item => [item.id, item.load || 0])), [consultants]);
  const top = useMemo(() => (company ? recommend(company, active, companies, { load }) : []), [company, active, companies, load]);
  const ids = new Set(top.map(item => item.consultant.id));
  // 이미 배정된 사람이 비활성이어도 선택값이 비지 않게 보여 준다.
  const current = value ? consultants.find(item => item.id === value && !item.active) : null;
  const line = item => `${item.department ? item.department + ' · ' : ''}${item.display_name} · 담당 ${item.load || 0}/${item.capacity}`;
  return <select className={className} aria-label={label} disabled={disabled} value={value || ''} onChange={event => onChange(event.target.value || null)}>
    {allowNone && <option value="">{noneLabel}</option>}
    {top.length > 0 && <optgroup label="추천">{top.map(item => <option key={item.consultant.id} value={item.consultant.id}>{item.consultant.display_name} · {item.text}</option>)}</optgroup>}
    <optgroup label={top.length ? '전체' : '컨설턴트'}>{active.filter(item => !ids.has(item.id) || !top.length).map(item => <option key={item.id} value={item.id}>{line(item)}</option>)}</optgroup>
    {current && <optgroup label="비활성"><option value={current.id}>{current.display_name} (비활성)</option></optgroup>}
  </select>;
}

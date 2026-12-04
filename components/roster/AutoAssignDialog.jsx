'use client';
import { useMemo, useState } from 'react';
import { planAutoAssign } from '../../modules/consultantRecommend';
import ConsultantSelect from './ConsultantSelect';

// 자동 배정 제안: 미배정 경영체를 골고루 나눈 결과를 표로 보여 주고, 바꾼 뒤 한 번만 확인해서 적용한다.
export default function AutoAssignDialog({ unassigned, consultants, companies, onApply, onClose, busy }) {
  const active = useMemo(() => consultants.filter(item => item.active), [consultants]);
  const initial = useMemo(() => planAutoAssign(unassigned, active, companies), [unassigned, active, companies]);
  const [picks, setPicks] = useState(() => Object.fromEntries(initial.map(item => [item.company.id, item.consultant?.id || null])));
  const reason = Object.fromEntries(initial.map(item => [item.company.id, item.text]));
  // 화면에서 고친 값을 반영한 담당 수(미리보기)
  const counts = useMemo(() => {
    const out = Object.fromEntries(active.map(item => [item.id, item.load || 0]));
    for (const id of Object.values(picks)) if (id) out[id] = (out[id] || 0) + 1;
    return out;
  }, [active, picks]);
  const chosen = initial.filter(item => picks[item.company.id]);
  const previewPeople = useMemo(() => consultants.map(item => ({ ...item, load: counts[item.id] ?? item.load })), [consultants, counts]);
  return <div className="modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <div className="edit-modal auto-assign" role="dialog" aria-modal="true" aria-labelledby="auto-assign-title">
      <h2 id="auto-assign-title">자동 배정 제안</h2>
      <p className="muted">지역·전문분야·남은 정원을 보고 {unassigned.length}곳을 골고루 나눴어요. 바꾸고 싶은 곳은 담당을 고쳐 주세요. 적용 전에는 아무것도 저장되지 않아요.</p>
      <div className="roster-load" aria-label="컨설턴트별 담당 수 미리보기">{active.map(item => <span key={item.id} className={`chip${counts[item.id] > item.capacity ? ' over' : ''}`}>{item.display_name} {counts[item.id]}/{item.capacity}</span>)}</div>
      <div className="table-wrap auto-assign-table"><table className="view-table"><thead><tr><th>경영체</th><th>제안 근거</th><th>담당</th></tr></thead>
        <tbody>{initial.map(item => <tr key={item.company.id}><td><b>{item.company.business_name}</b></td><td className="muted">{reason[item.company.id]}</td>
          <td><ConsultantSelect value={picks[item.company.id]} consultants={previewPeople} company={item.company} companies={companies} noneLabel="이번엔 건너뛰기" label={`${item.company.business_name} 담당`} onChange={id => setPicks(current => ({ ...current, [item.company.id]: id }))} /></td></tr>)}</tbody></table></div>
      <div className="modal-actions"><button type="button" onClick={onClose} disabled={busy}>닫기</button>
        <button type="button" className="primary" disabled={!chosen.length || busy} onClick={() => onApply(chosen.map(item => ({ company: item.company, consultantId: picks[item.company.id] })))}>{busy ? '적용 중…' : `${chosen.length}곳 한 번에 배정`}</button></div>
    </div>
  </div>;
}

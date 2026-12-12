'use client';
import { useEffect } from 'react';
import { companyRegion } from '../../modules/operationsDashboard';

// 배정 미리보기: 확정하기 전에 "경영체 → 컨설턴트"를 표로 보여 주고, 확정하면 적용한다.
export default function AssignPreview({ companies, consultant, consultants, onConfirm, onClose, busy }) {
  useEffect(() => { const esc = event => { if (event.key === 'Escape' && !busy) onClose(); }; window.addEventListener('keydown', esc); return () => window.removeEventListener('keydown', esc); }, [busy, onClose]);
  const nameOf = id => (id ? consultants.find(item => item.id === id)?.display_name || '컨설턴트' : '미배정');
  // 확정 뒤 담당 수 변화
  const delta = new Map();
  for (const company of companies) { if (company.consultant_id) delta.set(company.consultant_id, (delta.get(company.consultant_id) || 0) - 1); if (consultant) delta.set(consultant.id, (delta.get(consultant.id) || 0) + 1); }
  const touched = consultants.filter(item => delta.get(item.id));
  const over = consultant && (consultant.load || 0) + (delta.get(consultant.id) || 0) > consultant.capacity;
  return <div className="modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <div className="edit-modal auto-assign" role="dialog" aria-modal="true" aria-labelledby="assign-preview-title">
      <h2 id="assign-preview-title">배정 미리보기</h2>
      <p className="muted">{companies.length}곳을 <b>{consultant ? consultant.display_name : '미배정'}</b>(으)로 {consultant ? '배정' : '돌려놓아요'}. 확정해도 <b>안내 메일은 바로 보내지 않아요.</b> 2단계에서 경영체와 담당 컨설턴트에게 함께 보내요.</p>
      <div className="roster-load" aria-label="확정 뒤 담당 수">{touched.map(item => { const next = (item.load || 0) + delta.get(item.id); return <span key={item.id} className={`chip${next > item.capacity ? ' over' : ''}`}>{item.display_name} {item.load || 0}→{next}/{item.capacity}</span>; })}</div>
      {over && <p className="alert warn" role="status">정원을 넘어요. 그래도 배정할 수 있어요.</p>}
      <div className="table-wrap auto-assign-table"><table className="view-table"><thead><tr><th scope="col">경영체</th><th scope="col">권역</th><th scope="col">현재 담당</th><th scope="col">→ 새 담당</th></tr></thead>
        <tbody>{companies.map(company => <tr key={company.id}><td><b>{company.business_name}</b></td><td>{companyRegion(company)}</td><td className="muted">{nameOf(company.consultant_id)}</td><td><b>{consultant ? consultant.display_name : '미배정'}</b></td></tr>)}</tbody></table></div>
      <div className="modal-actions"><button type="button" onClick={onClose} disabled={busy}>돌아가기</button><button type="button" className="primary" disabled={busy} onClick={onConfirm}>{busy ? '배정 중…' : `${companies.length}곳 확정`}</button></div>
    </div>
  </div>;
}

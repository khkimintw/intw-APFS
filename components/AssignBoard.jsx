'use client';
import { useMemo, useState } from 'react';
import { DragItem, DropZone, Grip, MovePicker } from './dnd';
import Icon from './Icons';
import { companyRegion } from '../modules/operationsDashboard';

// 배정 보드: 경영체 카드를 컨설턴트 칸으로 끌어 놓으면 배정한다. 끌기 대신 카드의 “담당 이동”으로도 할 수 있다.
export default function AssignBoard({ companies, people, onMove, onPick, busy }) {
  const [query, setQuery] = useState('');
  const consultants = useMemo(() => people.filter(p => p.user_kind === 'consultant' && p.approved && p.active), [people]);
  const q = query.trim().toLowerCase();
  const list = useMemo(() => companies.filter(c => c.status !== '포기' && (!q || [c.business_name, companyRegion(c)].some(v => String(v || '').toLowerCase().includes(q)))), [companies, q]);
  const columns = [{ id: null, name: '미배정', items: list.filter(c => !c.assigned_consultant_id) }, ...consultants.map(p => ({ id: p.id, name: p.display_name || '컨설턴트', sub: p.department, items: list.filter(c => c.assigned_consultant_id === p.id) }))];
  const options = [{ value: null, label: '미배정으로' }, ...consultants.map(p => ({ value: p.id, label: p.display_name }))];
  return <section className="tile assign-board" aria-labelledby="assign-board-title">
    <div className="tile-head"><div><h2 id="assign-board-title">배정 보드</h2><p>경영체 카드를 컨설턴트 칸으로 끌어 놓으면 담당이 바뀌어요. 놓으면 한 번 더 확인해요.</p></div>
      <label className="search-box"><Icon name="search" size={16} /><input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="경영체·권역 찾기" aria-label="보드에서 경영체 찾기" /></label></div>
    <p className="hint board-hint">칸이 많으면 좌우로 밀어서 볼 수 있어요.</p>
    <div className="board" tabIndex={0} aria-label="배정 보드 (좌우로 스크롤)">{columns.map(col => <DropZone key={col.id || 'none'} className={`board-col${col.id === null ? ' unassigned' : ''}`} label={`${col.name} 칸`} accept={item => item.type === 'company' && !busy} onDrop={item => { const company = companies.find(c => c.id === item.id); if (company && (company.assigned_consultant_id || null) !== col.id) onMove(company, col.id); }}>
      <h3><span>{col.name}{col.sub && <small className="muted"> {col.sub}</small>}</span><span className="count">{col.items.length}</span></h3>
      <div className="board-list">{col.items.map(company => <DragItem key={company.id} payload={{ type: 'company', id: company.id }} disabled={busy} className="board-card" label={`${company.business_name} 카드`}>
        <Grip />
        <button type="button" className="bc-main text-card" onClick={() => onPick(company)}><span><b>{company.business_name}</b><small>{companyRegion(company)} · {company.status}{company.ir_direct ? ' · IR 직행' : ''}</small></span></button>
        <MovePicker label="담당 이동" disabled={busy} current={company.assigned_consultant_id || null} options={options} onPick={value => onMove(company, value)} />
      </DragItem>)}{!col.items.length && <p className="drop-hint">여기에 놓기</p>}</div>
    </DropZone>)}</div>
  </section>;
}

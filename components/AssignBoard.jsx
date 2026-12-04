'use client';
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { DragItem, DropZone, Grip, MovePicker } from './dnd';
import Icon from './Icons';
import ConsultantForm from './roster/ConsultantForm';
import RosterPaste from './roster/RosterPaste';
import { companyRegion } from '../modules/operationsDashboard';
import { recommend } from '../modules/consultantRecommend';

// 배정 보드: 컨설턴트 명단이 칸이 되고, 경영체 카드를 끌어 놓으면 배정한다. 끌기 대신 카드의 “담당 이동”으로도 할 수 있다.
// 칸 끝의 “+ 컨설턴트”로 바로 추가하고, 칸 머리의 ⋯ 메뉴로 수정·비활성·삭제를 한다.
export default function AssignBoard({ companies, consultants, onMove, onQuickAssign, onPick, busy, roster, onAutoAssign }) {
  const [query, setQuery] = useState(''), [team, setTeam] = useState('전체');
  const [adding, setAdding] = useState(false), [editing, setEditing] = useState(null), [menu, setMenu] = useState(null), [pasting, setPasting] = useState(false);
  useEffect(() => { if (menu === null) return undefined; const close = event => { if (event.type === 'keydown' ? event.key === 'Escape' : !event.target.closest?.('.col-menu')) setMenu(null); }; window.addEventListener('keydown', close); window.addEventListener('mousedown', close); return () => { window.removeEventListener('keydown', close); window.removeEventListener('mousedown', close); }; }, [menu]);
  const q = query.trim().toLowerCase();
  const teams = useMemo(() => [...new Set(consultants.map(item => item.department).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ko')), [consultants]);
  const list = useMemo(() => companies.filter(c => c.status !== '포기' && (!q || [c.business_name, companyRegion(c)].some(v => String(v || '').toLowerCase().includes(q)))), [companies, q]);
  const load = useMemo(() => Object.fromEntries(consultants.map(item => [item.id, item.load || 0])), [consultants]);
  const activeConsultants = useMemo(() => consultants.filter(item => item.active), [consultants]);
  const shown = consultants.filter(item => (team === '전체' || item.department === team) && (item.active || list.some(c => c.consultant_id === item.id)));
  const unassigned = list.filter(c => !c.consultant_id);
  const columns = [{ id: null, name: '미배정', items: unassigned }, ...shown.map(item => ({ id: item.id, person: item, name: item.display_name, items: list.filter(c => c.consultant_id === item.id) }))];
  const options = [{ value: null, label: '미배정으로' }, ...activeConsultants.map(item => ({ value: item.id, label: `${item.display_name} (${item.load}/${item.capacity})` }))];
  const suggestion = company => (company.status === '포기' ? null : recommend(company, activeConsultants, companies, { limit: 1, load }).find(item => !item.full) || null);
  const hasUnassigned = companies.some(c => !c.consultant_id && c.status !== '포기');

  async function saveNew(payload) { await roster.create(payload); setAdding(false); }
  async function saveEdit(row, payload) { await roster.update(row.id, payload); setEditing(null); }

  return <section className="tile assign-board" aria-labelledby="assign-board-title">
    <div className="tile-head"><div><h2 id="assign-board-title">배정 보드</h2><p>경영체 카드를 컨설턴트 칸으로 끌어 놓으면 담당이 바뀌어요. 놓으면 한 번 더 확인해요.</p></div>
      <div className="board-tools">
        <label className="search-box"><Icon name="search" size={16} /><input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="경영체·권역 찾기" aria-label="보드에서 경영체 찾기" /></label>
        {teams.length > 0 && <select value={team} onChange={e => setTeam(e.target.value)} aria-label="팀 필터"><option value="전체">팀 전체</option>{teams.map(name => <option key={name} value={name}>{name}</option>)}</select>}
        <button type="button" className="primary" disabled={busy || !hasUnassigned || !activeConsultants.length} onClick={onAutoAssign}>자동 배정 제안</button>
        <Link className="button-link" href="/consultants">컨설턴트 명단</Link>
      </div></div>
    {!consultants.length && <div className="roster-empty" role="note">
      <h3>아직 등록된 컨설턴트가 없어요</h3>
      <p>컨설턴트를 등록하면 경영체를 배정할 수 있어요. 로그인 계정이 없어도 괜찮고, 나중에 같은 이메일로 로그인하면 자동으로 연결돼요.</p>
      <div className="roster-empty-actions"><button type="button" className="primary" onClick={() => setAdding(true)}>컨설턴트 추가</button><button type="button" onClick={() => setPasting(true)}>엑셀에서 붙여넣기</button></div>
    </div>}
    <p className="hint board-hint">칸이 많으면 좌우로 밀어서 볼 수 있어요.{unassigned.length > 0 && activeConsultants.length > 0 && ' 미배정 카드의 “추천”을 누르면 바로 배정해요.'}</p>
    <div className="board" tabIndex={0} aria-label="배정 보드 (좌우로 스크롤)">{columns.map(col => {
      const person = col.person;
      const over = person && col.items.length > person.capacity;
      return <DropZone key={col.id || 'none'} className={`board-col${col.id === null ? ' unassigned' : ''}${person && !person.active ? ' inactive' : ''}`} label={`${col.name} 칸`} accept={item => item.type === 'company' && !busy && (col.id === null || person?.active)} onDrop={item => { const company = companies.find(c => c.id === item.id); if (company && (company.consultant_id || null) !== col.id) onMove(company, col.id); }}>
        {editing === col.id && person ? <ConsultantForm initial={person.roster} submitLabel="저장" teams={teams} onSubmit={payload => saveEdit(person.roster, payload)} onCancel={() => setEditing(null)} /> : <>
          <h3><span>{person?.department && <small className="muted">{person.department}</small>}<b>{col.name}</b>{person && !person.active && <small className="muted"> 비활성</small>}</span>
            <span className="board-count">
              {person ? <span className={`count${over ? ' over' : ''}`} title={over ? '정원을 넘었어요' : '담당 수 / 정원'}>{person.load}/{person.capacity}</span> : <span className="count">{col.items.length}</span>}
              {person && <span className="col-menu"><button type="button" className="icon-button" aria-label={`${col.name} 메뉴`} aria-expanded={menu === col.id} onClick={() => setMenu(menu === col.id ? null : col.id)}>⋯</button>
                {menu === col.id && <div className="menu-pop">
                  <button type="button" onClick={() => { setEditing(col.id); setMenu(null); }}>수정</button>
                  <button type="button" disabled={busy} onClick={async () => { setMenu(null); await roster.toggleActive(person.roster); }}>{person.active ? '비활성으로' : '다시 활성화'}</button>
                  <button type="button" className="danger" disabled={busy} onClick={async () => { setMenu(null); await roster.remove(person.roster, person.total); }}>삭제</button>
                </div>}</span>}
            </span></h3>
          {person && <p className="board-sub muted">{[(person.region || []).join('·'), (person.expertise || []).slice(0, 2).join('·')].filter(Boolean).join(' · ') || '지역·전문분야 미입력'}{!person.profile_id && ' · 계정 연결 전'}</p>}
          <div className="board-list">{col.items.map(company => {
            const tip = col.id === null ? suggestion(company) : null;
            return <DragItem key={company.id} payload={{ type: 'company', id: company.id }} disabled={busy} className="board-card" label={`${company.business_name} 카드`}>
              <Grip />
              <button type="button" className="bc-main text-card" onClick={() => onPick(company)}><span><b>{company.business_name}</b><small>{companyRegion(company)} · {company.status}{company.ir_direct ? ' · IR 직행' : ''}</small></span></button>
              {tip && <button type="button" className="reco-chip" disabled={busy} title={tip.text} onClick={() => onQuickAssign(company, tip.consultant.id)}>추천: {tip.consultant.display_name}</button>}
              <MovePicker label="담당 이동" disabled={busy} current={company.consultant_id || null} options={options} onPick={value => onMove(company, value)} />
            </DragItem>;
          })}{!col.items.length && <p className="drop-hint">여기에 놓기</p>}</div></>}
      </DropZone>;
    })}
      <div className="board-col add-col">{adding ? <ConsultantForm teams={teams} onSubmit={saveNew} onCancel={() => setAdding(false)} /> :
        <div className="add-col-body"><button type="button" className="add-consultant" onClick={() => setAdding(true)}>+ 컨설턴트</button><button type="button" className="text-button" onClick={() => setPasting(true)}>엑셀에서 붙여넣기</button></div>}</div>
    </div>
    {pasting && <RosterPaste existing={consultants} onImport={roster.importRows} onClose={() => setPasting(false)} />}
  </section>;
}

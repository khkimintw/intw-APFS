'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { DragItem, DropZone } from './dnd';
import Icon from './Icons';
import ConsultantForm from './roster/ConsultantForm';
import RosterPaste from './roster/RosterPaste';
import BootstrapRoster from './roster/BootstrapRoster';
import AssignPreview from './assign/AssignPreview';
import { companyRegion } from '../modules/operationsDashboard';
import { recommend } from '../modules/consultantRecommend';
import { isSelfConsultant, awaitingConsultant, isAssignExcluded, isIrDirect } from '../modules/phoneConsult';
import { AssignExcludeDialog, exclusionText } from './assign/AssignExclude';
import { PersonLink } from './people/PersonPanel';

const PAGE = 80;

// 배정 보드. 왼쪽은 경영체 목록(기본 미배정, 권역 탭·검색·체크박스), 오른쪽은 컨설턴트 카드.
// 경영체를 체크하고 컨설턴트를 고른 뒤 “배정 미리보기”에서 확정한다. 끌어 놓기는 보조 수단이다.
export default function AssignBoard({ companies, consultants, onMove, onQuickAssign, onPick, busy, roster, onAutoAssign, onApplyBatch, session, onBootstrapDone }) {
  const [view, setView] = useState('unassigned'); // 'unassigned' | 'self'(경영체에서 컨설턴트 구함) | 'excluded'(미배정에서 뺀 곳·IR 직행) | 컨설턴트 id
  const [excluding, setExcluding] = useState(null);
  const [region, setRegion] = useState('전체'), [query, setQuery] = useState(''), [checked, setChecked] = useState([]), [limit, setLimit] = useState(PAGE);
  const [target, setTarget] = useState(''), [preview, setPreview] = useState(false), [rowMenu, setRowMenu] = useState(null);
  const [adding, setAdding] = useState(false), [editing, setEditing] = useState(null), [menu, setMenu] = useState(null), [pasting, setPasting] = useState(false), [bootstrap, setBootstrap] = useState(false);
  const targetRef = useRef(null);
  useEffect(() => {
    if (menu === null && rowMenu === null) return undefined;
    const close = event => { if (event.type === 'keydown' ? event.key === 'Escape' : !event.target.closest?.('.col-menu, .row-menu')) { setMenu(null); setRowMenu(null); } };
    window.addEventListener('keydown', close); window.addEventListener('mousedown', close);
    return () => { window.removeEventListener('keydown', close); window.removeEventListener('mousedown', close); };
  }, [menu, rowMenu]);
  const open = useMemo(() => companies.filter(company => company.status !== '포기'), [companies]);
  const activeConsultants = useMemo(() => consultants.filter(item => item.active), [consultants]);
  const teams = useMemo(() => [...new Set(consultants.map(item => item.department).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ko')), [consultants]);
  const load = useMemo(() => Object.fromEntries(consultants.map(item => [item.id, item.load || 0])), [consultants]);
  const focus = view === 'unassigned' || view === 'self' || view === 'excluded' ? null : consultants.find(item => item.id === view) || null;
  const selfView = view === 'self', excludedView = view === 'excluded';
  // 빠진 경영체: 관리자가 '미배정에서 빼기'로 뺀 곳 + 담당 없는 IR 직행(자동으로 빠짐)
  const excludedList = useMemo(() => open.filter(company => !company.consultant_id && !isSelfConsultant(company) && (isAssignExcluded(company) || isIrDirect(company))), [open]);
  const selfCount = open.filter(isSelfConsultant).length;
  // 자체 컨설턴트(경영체에서 구함)는 미배정으로 세지 않고 따로 묶는다.
  // 미배정 규칙은 modules/phoneConsult.awaitingConsultant 하나만 쓴다(사이드바·대시보드·자동 배정과 같음).
  const base = useMemo(() => (excludedView ? excludedList : open.filter(company => (focus ? company.consultant_id === focus.id : selfView ? isSelfConsultant(company) : awaitingConsultant(company)))), [open, focus, selfView, excludedView, excludedList]);
  // 권역 탭: 현재 보는 목록 기준 개수
  const regionCounts = useMemo(() => { const map = new Map(); for (const company of base) { const key = companyRegion(company); map.set(key, (map.get(key) || 0) + 1); } return [...map.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ko')); }, [base]);
  const q = query.trim().toLowerCase();
  const list = useMemo(() => base.filter(company => (region === '전체' || companyRegion(company) === region) && (!q || [company.business_name, company.business_registration_number].some(value => String(value || '').toLowerCase().includes(q)))), [base, region, q]);
  useEffect(() => { setLimit(PAGE); }, [view, region, q]);
  useEffect(() => { setChecked(current => current.filter(id => base.some(company => company.id === id))); }, [base]);
  useEffect(() => { if (region !== '전체' && !regionCounts.some(([name]) => name === region)) setRegion('전체'); }, [regionCounts, region]);
  const unassignedCount = open.filter(awaitingConsultant).length;
  const allOn = list.length > 0 && list.every(company => checked.includes(company.id));
  const toggle = id => setChecked(current => (current.includes(id) ? current.filter(item => item !== id) : [...current, id]));
  const suggestion = company => recommend(company, activeConsultants, companies, { limit: 1, load }).find(item => !item.full) || null;
  const picked = open.filter(company => checked.includes(company.id));
  const targetPerson = consultants.find(item => item.id === target) || null;
  const targets = activeConsultants.filter(item => !focus || item.id !== focus.id);

  async function saveNew(payload) { await roster.create(payload); setAdding(false); }
  async function saveEdit(row, payload) { await roster.update(row.id, payload); setEditing(null); }
  async function confirmPreview() {
    const ok = await onApplyBatch(picked.map(company => ({ company, consultantId: target || null })));
    if (ok !== false) { setPreview(false); setChecked([]); setTarget(''); }
  }
  function assignOne(company) { setChecked([company.id]); setRowMenu(null); setTimeout(() => targetRef.current?.focus(), 0); }
  const empty = !consultants.length;

  return <section className="tile assign-board" aria-labelledby="assign-board-title">
    <div className="tile-head"><div><h2 id="assign-board-title">배정 보드</h2><p>경영체를 체크하고 컨설턴트를 고른 뒤 미리보기에서 확정해요. 컨설턴트 카드로 끌어 놓아도 돼요.</p></div>
      <div className="board-tools">
        <button type="button" className="primary" disabled={busy || !unassignedCount || !activeConsultants.length} onClick={onAutoAssign}>자동 배정 제안</button>
        <Link className="button-link" href="/?s=team&tab=roster">컨설턴트 명단</Link>
      </div></div>
    {empty && <div className="roster-empty" role="note">
      <h3>아직 등록된 컨설턴트가 없어요</h3>
      <p>원본 엑셀에 적힌 진단 컨설턴트 이름으로 한 번에 명단을 만들 수 있어요. 직접 추가하거나 엑셀에서 붙여넣어도 돼요. 로그인 계정이 없어도 괜찮고, 같은 이메일로 로그인하면 자동으로 연결돼요.</p>
      <div className="roster-empty-actions"><button type="button" className="primary" onClick={() => setBootstrap(true)}>원본 엑셀의 진단 컨설턴트로 명단 만들기</button><button type="button" onClick={() => setAdding(true)}>컨설턴트 추가</button><button type="button" onClick={() => setPasting(true)}>엑셀에서 붙여넣기</button></div>
    </div>}
    <div className="assign-split">
      <div className="assign-list">
        <div className="seg-row" role="group" aria-label="보는 목록">
          <button type="button" className={view === 'unassigned' ? 'on' : ''} aria-pressed={view === 'unassigned'} onClick={() => setView('unassigned')}>미배정 <b>{unassignedCount}</b></button>
          {selfCount > 0 && <button type="button" className={selfView ? 'on' : ''} aria-pressed={selfView} onClick={() => setView(selfView ? 'unassigned' : 'self')} title="경영체에서 컨설턴트를 직접 구한 곳. 배정·일정 조율 대상이 아니에요.">자체 컨설턴트 <b>{selfCount}</b></button>}
          {excludedList.length > 0 && <button type="button" className={excludedView ? 'on' : ''} aria-pressed={excludedView} onClick={() => setView(excludedView ? 'unassigned' : 'excluded')} title="IR 직행이거나 관리자가 미배정에서 뺀 곳. 배정 대상이 아니에요.">빠진 경영체 <b>{excludedList.length}</b></button>}
          {focus && <button type="button" className="on" aria-pressed="true">{focus.display_name}의 경영체 <b>{base.length}</b></button>}
        </div>
        <div className="region-tabs" role="tablist" aria-label="권역">
          <button type="button" role="tab" aria-selected={region === '전체'} onClick={() => setRegion('전체')}>전체 {base.length}</button>
          {regionCounts.map(([name, count]) => <button type="button" role="tab" key={name} aria-selected={region === name} onClick={() => setRegion(name)}>{name} {count}</button>)}
        </div>
        <div className="list-tools">
          <label className="search-box"><Icon name="search" size={16} /><input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="경영체 이름·사업자번호" aria-label="경영체 찾기" /></label>
          <label className="check-row"><input type="checkbox" checked={allOn} disabled={!list.length || busy || selfView || excludedView} onChange={() => setChecked(allOn ? current => current.filter(id => !list.some(company => company.id === id)) : current => [...new Set([...current, ...list.map(company => company.id)])])} /> 전체 선택 ({list.length})</label>
        </div>
        {excludedView && <p className="hint">IR 직행이거나 관리자가 미배정에서 뺀 곳이에요. 잘못 빠졌으면 ⋯ 메뉴에서 ‘다시 넣기’를 누르세요(IR 직행은 기업 정보에서 IR 직행 표시를 풀면 다시 들어와요).</p>}
        {selfView && <p className="hint">경영체에서 컨설턴트를 직접 구한 곳이에요. 배정할 필요가 없고, 해제는 기업 상세의 유선상담 칸에서 해요.</p>}
        {!list.length ? <p className="empty">{focus || selfView ? '조건에 맞는 경영체가 없어요.' : unassignedCount ? '조건에 맞는 미배정 경영체가 없어요.' : '미배정 경영체가 없어요. 모두 배정됐어요.'}</p>
          : <ul className="assign-rows" aria-label="경영체 목록">{list.slice(0, limit).map(company => {
            const tip = !focus && rowMenu === company.id ? suggestion(company) : null;
            return <li key={company.id}><DragItem payload={{ type: 'company', id: company.id }} disabled={busy} className={`assign-row${checked.includes(company.id) ? ' checked' : ''}`} label={`${company.business_name} 카드`}>
              <input type="checkbox" aria-label={`${company.business_name} 선택`} checked={checked.includes(company.id)} disabled={busy || selfView || excludedView} onChange={() => toggle(company.id)} />
              <button type="button" className="ar-main" onClick={() => onPick(company)}><b>{company.business_name}</b><small>{companyRegion(company)} · {company.status}{company.ir_direct ? ' · IR 직행' : ''}{isAssignExcluded(company) ? ` · ${exclusionText(company)}` : ''}{isSelfConsultant(company) ? ` · 자체 컨설턴트${company.self_consultant_note ? ' (' + company.self_consultant_note + ')' : ''}` : ''}</small></button>
              <span className="row-menu"><button type="button" className="icon-button" aria-label={`${company.business_name} 메뉴`} aria-expanded={rowMenu === company.id} onClick={() => setRowMenu(rowMenu === company.id ? null : company.id)}>⋯</button>
                {rowMenu === company.id && <div className="menu-pop">
                  <button type="button" onClick={() => { setRowMenu(null); onPick(company); }}>상세 보기</button>
                  {!selfView && <button type="button" disabled={busy || !activeConsultants.length} onClick={() => assignOne(company)}>이 곳만 담당 지정…</button>}
                  {tip && <button type="button" disabled={busy} onClick={() => { setRowMenu(null); onQuickAssign(company, tip.consultant.id); }}>추천: {tip.consultant.display_name}에게 배정</button>}
                  {company.consultant_id && <button type="button" disabled={busy} onClick={() => { setRowMenu(null); onMove(company, null); }}>미배정으로</button>}
                  {roster?.assignExclusion && !focus && !selfView && awaitingConsultant(company) && <button type="button" disabled={busy} onClick={() => { setRowMenu(null); setExcluding(company); }}>미배정에서 빼기…</button>}
                  {roster?.assignExclusion && isAssignExcluded(company) && <button type="button" disabled={busy} onClick={() => { setRowMenu(null); if (window.confirm(`${company.business_name}을(를) 미배정 목록에 다시 넣을까요?`)) roster.assignExclusion(company, null); }}>다시 넣기</button>}
                </div>}</span>
            </DragItem></li>;
          })}</ul>}
        {list.length > limit && <button type="button" className="ghost-button" onClick={() => setLimit(value => value + PAGE)}>{list.length - limit}곳 더 보기</button>}
        {checked.length > 0 && <div className="assign-actionbar" role="region" aria-label="선택한 경영체 배정">
          <b>선택 {checked.length}곳</b><span aria-hidden="true">→</span>
          <select ref={targetRef} value={target} onChange={event => setTarget(event.target.value)} aria-label="배정할 컨설턴트">
            <option value="">{focus ? '미배정으로' : '컨설턴트 선택'}</option>
            {targets.map(item => <option key={item.id} value={item.id}>{item.display_name} · 담당 {item.load || 0}/{item.capacity}</option>)}
          </select>
          <button type="button" className="primary" disabled={busy || (!target && !focus)} onClick={() => setPreview(true)}>배정 미리보기</button>
          <button type="button" className="text-button" onClick={() => setChecked([])}>선택 해제</button>
        </div>}
      </div>
      <div className="assign-people">
        <div className="ap-head"><h3>컨설턴트 {consultants.length ? <span className="count">{consultants.length}</span> : null}</h3>{focus && <button type="button" className="text-button" onClick={() => setView('unassigned')}>미배정 보기</button>}</div>
        {teams.length > 0 && <p className="hint">카드를 누르면 그 컨설턴트의 경영체만 볼 수 있어요.</p>}
        <div className="people-cards">{consultants.map(person => {
          const over = person.load > person.capacity;
          const percent = Math.min(100, Math.round(((person.load || 0) / Math.max(1, person.capacity)) * 100));
          return <DropZone key={person.id} className={`consultant-card${view === person.id ? ' current' : ''}${!person.active ? ' inactive' : ''}`} label={`${person.display_name} 카드`} accept={item => item.type === 'company' && !busy && person.active}
            onDrop={item => { const company = companies.find(entry => entry.id === item.id); if (company) onMove(company, person.id); }}>
            {editing === person.id ? <ConsultantForm initial={person.roster} submitLabel="저장" teams={teams} onSubmit={payload => saveEdit(person.roster, payload)} onCancel={() => setEditing(null)} /> : <>
              <button type="button" className="cc-main" aria-pressed={view === person.id} onClick={() => setView(view === person.id ? 'unassigned' : person.id)}>
                <span className="cc-name"><b><PersonLink type="consultant" id={person.id} title={`${person.display_name} 상세 보기·고치기`}>{person.display_name}</PersonLink></b>{!person.active && <small className="muted"> 비활성</small>}</span>
                <span className={`cc-load${over ? ' over' : ''}`} title="담당 수 / 정원">담당 {person.load || 0}/{person.capacity}</span>
                <span className="cc-bar" aria-hidden="true"><i style={{ width: percent + '%' }} /></span>
                <small className="muted">{[person.department, (person.region || []).join('·')].filter(Boolean).join(' · ') || '권역 미입력'}{!person.profile_id && ' · 계정 연결 전'}</small>
              </button>
              <PersonLink type="consultant" id={person.id} className="cc-detail" title={`${person.display_name} 상세 보기·고치기`}>상세</PersonLink>
              <span className="col-menu"><button type="button" className="icon-button" aria-label={`${person.display_name} 메뉴`} aria-expanded={menu === person.id} onClick={() => setMenu(menu === person.id ? null : person.id)}>⋯</button>
                {menu === person.id && <div className="menu-pop">
                  <button type="button" onClick={() => { setEditing(person.id); setMenu(null); }}>수정</button>
                  <button type="button" disabled={busy} onClick={async () => { setMenu(null); await roster.toggleActive(person.roster); }}>{person.active ? '비활성으로' : '다시 활성화'}</button>
                  <button type="button" className="danger" disabled={busy} onClick={async () => { setMenu(null); await roster.remove(person.roster, person.total); }}>삭제</button>
                </div>}</span>
            </>}
          </DropZone>;
        })}
          <div className="consultant-card add">{adding ? <ConsultantForm teams={teams} onSubmit={saveNew} onCancel={() => setAdding(false)} /> :
            <div className="add-col-body"><button type="button" className="add-consultant" onClick={() => setAdding(true)}>+ 컨설턴트</button><button type="button" className="text-button" onClick={() => setPasting(true)}>엑셀에서 붙여넣기</button></div>}</div>
        </div>
      </div>
    </div>
    {excluding && <AssignExcludeDialog company={excluding} busy={busy} onClose={() => setExcluding(null)} onConfirm={input => roster.assignExclusion(excluding, input)} />}
    {preview && <AssignPreview companies={picked} consultant={targetPerson} consultants={consultants} busy={busy} onClose={() => setPreview(false)} onConfirm={confirmPreview} />}
    {pasting && <RosterPaste existing={consultants} onImport={roster.importRows} onClose={() => setPasting(false)} />}
    {bootstrap && <BootstrapRoster session={session} onClose={() => setBootstrap(false)} onDone={async out => { setBootstrap(false); await onBootstrapDone?.(out); }} />}
  </section>;
}

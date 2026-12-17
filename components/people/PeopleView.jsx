'use client';
import { useMemo, useState } from 'react';
import { useApp } from '../AppProvider';
import AdminShell from '../shell/AdminShell';
import Icon from '../Icons';
import Avatar, { useAvatarUrls } from '../Avatar';
import PersonCard from './PersonCard';
import { usePersonPanel } from './PersonPanel';
import { personClick } from './PersonName';
import usePeople from './usePeople';
import { DragItem, DropZone, Grip, MovePicker } from '../dnd';
import { apiRequest } from '../../modules/api';
import { canEditPerson, canManagePeople, groupByDepartment, matchesPerson, roleChip } from '../../modules/people';
import Link from 'next/link';

const ROLE_FILTERS = [['all', '전체'], ['consultant', '컨설턴트'], ['client', '경영체'], ['admin', '관리자']];
const NONE = '';
export default function PeopleView() {
  const { serviceSession, profile } = useApp();
  const panel = usePersonPanel();
  const { people, error, reload } = usePeople(serviceSession);
  const [query, setQuery] = useState(''), [role, setRole] = useState('all'), [dept, setDept] = useState('all'), [view, setView] = useState('cards');
  const [extra, setExtra] = useState([]), [newDept, setNewDept] = useState(''), [note, setNote] = useState(null), [busy, setBusy] = useState(false);
  useAvatarUrls(serviceSession, people || []);
  const manager = canManagePeople(profile);
  const filtered = useMemo(() => (people || []).filter(person => matchesPerson(person, query)
    && (role === 'all' || (role === 'consultant' ? person.role === 'user' && person.user_kind === 'consultant' : role === 'client' ? person.role === 'user' && person.user_kind !== 'consultant' : ['host', 'admin'].includes(person.role)))
    && (dept === 'all' || (person.department || NONE) === dept)), [people, query, role, dept]);
  const departments = useMemo(() => [...new Set([...(people || []).map(p => p.department).filter(Boolean), ...extra])].sort((a, b) => a.localeCompare(b, 'ko')), [people, extra]);
  const columns = useMemo(() => { const groups = groupByDepartment(filtered); return [...departments, NONE].map(name => ({ name, items: groups.get(name) || [] })).filter(col => col.name !== NONE || col.items.length || manager); }, [filtered, departments, manager]);

  async function move(person, department) {
    if (busy || (person.department || NONE) === (department || NONE)) return;
    if (!canEditPerson(profile, person)) { setNote({ tone: 'error', text: '이 구성원의 소속은 바꿀 수 없어요.' }); return; }
    if (!window.confirm(`${person.display_name}님의 소속을 '${person.department || '소속 없음'}'에서 '${department || '소속 없음'}'(으)로 바꿀까요?`)) return;
    setBusy(true); setNote(null);
    try { await apiRequest(serviceSession, '/people/' + person.id, { method: 'PATCH', body: { department: department || '' } }); await reload(); setNote({ tone: 'ok', text: `${person.display_name}님을 '${department || '소속 없음'}'(으)로 옮겼어요.` }); }
    catch (problem) { setNote({ tone: 'error', text: problem.message }); }
    finally { setBusy(false); }
  }
  function addDept(event) {
    event.preventDefault();
    const name = newDept.trim().slice(0, 60);
    if (!name || departments.includes(name)) { setNewDept(''); return; }
    setExtra(list => [...list, name]); setNewDept(''); setView('board');
  }
  return <AdminShell need="people" title="부서별 보드" subtitle={<Link href="/admin/people">← 사람 관리로</Link>}>
    <section className="tile">
      <div className="tile-head"><div><h2>구성원 {people ? `${filtered.length}명` : ''}</h2><p className="sub">이름을 누르면 프로필을 볼 수 있어요. 연락처 등은 공개 범위에 따라 보이는 정도가 달라요.</p></div>
        <div className="seg" role="group" aria-label="보기 방식"><button type="button" aria-pressed={view === 'cards'} onClick={() => setView('cards')}><Icon name="list" size={15} /> 카드</button><button type="button" aria-pressed={view === 'board'} onClick={() => setView('board')}><Icon name="board" size={15} /> 부서별 보드</button></div></div>
      <div className="filter-row">
        <label className="search-box"><Icon name="search" size={16} /><input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="이름, 직함, 소속, 전문분야로 찾기" aria-label="사람 검색" /></label>
        <div className="tabs" role="tablist" aria-label="구분">{ROLE_FILTERS.map(([value, label]) => <button type="button" role="tab" key={value} aria-selected={role === value} onClick={() => setRole(value)}>{label}</button>)}</div>
        <select value={dept} onChange={e => setDept(e.target.value)} aria-label="소속 부서"><option value="all">모든 부서</option>{departments.map(name => <option key={name} value={name}>{name}</option>)}<option value={NONE}>소속 없음</option></select>
      </div>
      {error && <p className="alert error" role="alert">{error}</p>}
      {note && <p className={`alert ${note.tone === 'ok' ? 'ok' : 'error'}`} role="status">{note.text}</p>}
      {!people ? <p className="empty" role="status">불러오는 중…</p>
        : view === 'cards' ? (filtered.length ? <div className="people-grid">{filtered.map(person => <PersonCard key={person.id} person={person} session={serviceSession} />)}</div> : <p className="empty">조건에 맞는 사람이 없어요.</p>)
        : <>
          {manager && <form className="dept-add" onSubmit={addDept}><input value={newDept} onChange={e => setNewDept(e.target.value)} placeholder="새 부서 이름" maxLength={60} aria-label="새 부서 이름" /><button className="ghost-button" disabled={!newDept.trim()}><Icon name="plus" size={15} /> 부서 칸 추가</button></form>}
          <p className="hint">{manager ? '카드를 다른 부서 칸으로 끌어 놓으면 소속이 바뀌어요. 끌기 대신 카드의 “소속 이동”을 써도 돼요.' : '부서별로 모아 본 모습이에요. 소속 변경은 관리자와 ‘구성원 정보 관리’ 권한이 있는 사람만 할 수 있어요.'}</p>
          <div className="board">{columns.map(col => <DropZone key={col.name || '__none'} className="board-col" label={`${col.name || '소속 없음'} 칸`} accept={item => item.type === 'person' && manager} onDrop={item => { const person = (people || []).find(p => p.id === item.id); if (person) move(person, col.name); }}>
            <h3>{col.name || '소속 없음'} <span className="count">{col.items.length}</span></h3>
            <div className="board-list">{col.items.map(person => <DragItem key={person.id} payload={{ type: 'person', id: person.id }} disabled={!manager || !canEditPerson(profile, person)} className="board-card" label={`${person.display_name} 카드`}>
              {manager && canEditPerson(profile, person) && <Grip />}
              <Link href={'/admin/people/' + person.id} className="bc-main" draggable={false} onClick={personClick(panel, 'profile', person.id)}><Avatar person={person} session={serviceSession} size={32} /><span><b>{person.display_name}</b><small>{person.title || roleChip(person)}</small></span></Link>
              {manager && canEditPerson(profile, person) && <MovePicker label="소속 이동" current={person.department || NONE} disabled={busy} options={[...departments.map(name => ({ value: name, label: name })), { value: NONE, label: '소속 없음' }]} onPick={value => move(person, value === null ? NONE : value)} />}
            </DragItem>)}{!col.items.length && <p className="drop-hint">여기에 놓기</p>}</div>
          </DropZone>)}</div>
        </>}
    </section>
  </AdminShell>;
}

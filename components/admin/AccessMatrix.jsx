'use client';
import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useApp } from '../AppProvider';
import { apiRequest } from '../../modules/api';
import { readPseudoData, writePseudoData } from '../../modules/pseudoApi';
import { buildRealRosterData } from '../../modules/pseudoRealRoster';
import { personaList } from '../../modules/teamScope';
import { isAdminRole } from '../../modules/people';
import { PersonLink } from '../people/PersonPanel';

const ROLE = { host: '소유자', admin: '관리자', user: '사용자' };
const BULK = [
  ['approved:true', '승인'], ['approved:false', '승인 취소'], ['active:true', '활성'], ['active:false', '사용 중지'],
  ['role:user', '역할 → 사용자'], ['role:admin', '역할 → 관리자'], ['role:host', '역할 → 소유자(host)'],
  ['user_kind:consultant', '유형 → 컨설턴트'], ['user_kind:client', '유형 → 경영체'],
  ['can_manage_people:true', '구성원 관리 권한 주기'], ['can_manage_people:false', '구성원 관리 권한 빼기'],
];
const parse = value => { const [key, raw] = value.split(':'); return { [key]: raw === 'true' ? true : raw === 'false' ? false : raw }; };

// 계정 × 권한 한눈에(관리자). 여러 계정을 골라 한 번에 바꾸고, '이 사람 화면으로 보기'로 가상 화면을 연다(실제 계정 전환 아님).
export default function AccessMatrix({ accounts = [], roster = [], onChanged }) {
  const { serviceSession, liveSession, isHost, pseudoMode, setPseudoPersona, actualProfile } = useApp();
  const router = useRouter();
  const [picked, setPicked] = useState(() => new Set());
  const [action, setAction] = useState(''), [busy, setBusy] = useState(false), [note, setNote] = useState(null), [q, setQ] = useState('');
  const link = useMemo(() => new Map(roster.filter(row => row.profile_id).map(row => [row.profile_id, row])), [roster]);
  const heads = useMemo(() => new Map(roster.filter(row => row.is_head).map(row => [row.id, row])), [roster]);
  const scopeText = person => {
    const row = link.get(person.id);
    if (isAdminRole(person)) return '전체';
    if (row?.is_head) return `${row.name} 팀 전체`;
    if (person.user_kind === 'consultant') return '본인 담당 경영체';
    if (person.can_manage_people) return '구성원 정보';
    return person.company_id ? '자기 경영체' : '—';
  };
  const teamText = person => { const row = link.get(person.id); if (!row) return '—'; if (row.is_head) return `${row.name} 팀(팀장)`; const head = heads.get(row.head_id); return head ? `${head.name} 팀` : row.team || '팀 미정'; };
  const list = accounts.filter(person => !q.trim() || [person.display_name, person.email, teamText(person)].some(value => String(value || '').toLowerCase().includes(q.trim().toLowerCase())));
  const allOn = list.length > 0 && list.every(person => picked.has(person.id));
  const toggle = id => setPicked(current => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const options = BULK.filter(([value]) => isHost || !(value.startsWith('role:host') || value.startsWith('can_manage_people')));

  async function apply() {
    if (!action || !picked.size || busy) return;
    const label = BULK.find(([value]) => value === action)?.[1];
    if (!window.confirm(`${picked.size}개 계정에 '${label}'을(를) 적용할까요? 소유자 계정·본인 권한 해제 같은 보호 규칙에 걸리는 계정은 건너뛰어요.`)) return;
    setBusy(true); setNote(null);
    try {
      const out = await apiRequest(serviceSession, '/profiles/bulk', { method: 'POST', body: { ids: [...picked], patch: parse(action) } });
      setNote({ tone: out.failed?.length ? 'info' : 'ok', text: `${out.done.length}개 바꿨어요.${out.failed?.length ? ` 건너뜀 ${out.failed.length}개: ` + out.failed.slice(0, 4).map(item => `${item.name || '계정'}(${item.reason})`).join(', ') : ''}` });
      setPicked(new Set()); await onChanged?.();
    } catch (problem) { setNote({ tone: 'error', text: problem.message }); } finally { setBusy(false); }
  }
  // 이 사람 화면으로 보기: 가상 데이터에서 같은 사람(실제 명단을 복사했다면 p-rp-…)을 찾아 그 사람으로 가상 화면을 연다.
  async function viewAs(person) {
    setNote(null);
    try {
      if (isAdminRole(person)) { setPseudoPersona({ id: 'p-admin', kind: 'admin' }); router.push('/'); return; }
      let data = readPseudoData();
      const targetId = pseudoMode ? person.id : 'p-rp-' + person.id;
      if (!data.profiles.some(item => item.id === targetId) && !pseudoMode) {
        if (!window.confirm('가상 화면에 실제 명단 구조가 아직 없어요. 지금 복사할까요? (이름·배정·일정만, 실제 DB에는 쓰지 않아요)')) return;
        const team = await apiRequest(liveSession, '/team');
        data = buildRealRosterData(data, team); writePseudoData(data);
      }
      const persona = personaList(data.profiles, data.consultants).find(item => item.id === targetId);
      if (!persona) { setNote({ tone: 'error', text: '이 계정은 컨설턴트 명단과 연결돼 있지 않아 가상 화면으로 볼 수 없어요.' }); return; }
      setPseudoPersona(persona); router.push('/');
    } catch (problem) { setNote({ tone: 'error', text: problem.message }); }
  }
  return <section className="tile">
    <div className="filter-row"><input type="search" value={q} onChange={event => setQ(event.target.value)} placeholder="이름·이메일·팀으로 찾기" aria-label="권한 표 검색" /></div>
    <div className="access-bulk" role="group" aria-label="한꺼번에 바꾸기">
      <b>{picked.size}개 선택</b>
      <select value={action} onChange={event => setAction(event.target.value)} aria-label="바꿀 권한"><option value="">바꿀 권한 고르기…</option>{options.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
      <button type="button" className="primary" disabled={!action || !picked.size || busy} onClick={apply}>{busy ? '적용 중…' : '선택한 계정에 적용'}</button>
      {picked.size > 0 && <button type="button" className="text-button" onClick={() => setPicked(new Set())}>선택 해제</button>}
      <span className="fine-print">소유자 권한·구성원 관리 권한은 소유자만 줄 수 있어요. 서버에서도 같은 규칙으로 검사해요.</span>
    </div>
    {note && <p className={`alert ${note.tone === 'ok' ? 'ok' : note.tone === 'error' ? 'error' : 'info'}`} role="status">{note.text}</p>}
    <div className="table-wrap"><table className="data-table access-table"><caption className="sr-only">계정별 권한 한눈에</caption>
      <thead><tr><th scope="col"><input type="checkbox" aria-label="보이는 계정 모두 선택" checked={allOn} onChange={() => setPicked(current => { const next = new Set(current); list.forEach(person => allOn ? next.delete(person.id) : next.add(person.id)); return next; })} /></th>
        <th scope="col">계정</th><th scope="col">역할</th><th scope="col">유형</th><th scope="col">팀</th><th scope="col">보는 범위</th><th scope="col">구성원 관리</th><th scope="col">승인</th><th scope="col">활성</th><th scope="col"><span className="sr-only">보기</span></th></tr></thead>
      <tbody>{list.map(person => <tr key={person.id}>
        <td><input type="checkbox" checked={picked.has(person.id)} onChange={() => toggle(person.id)} aria-label={`${person.display_name} 선택`} /></td>
        <td><b><PersonLink type="profile" id={person.id}>{person.display_name || '업무 계정'}</PersonLink></b>{person.id === actualProfile?.id && <em className="me-tag">나</em>}{person.email && <small className="account-email">{person.email}</small>}</td>
        <td className={isAdminRole(person) ? 'on' : ''}>{ROLE[person.role] || person.role}</td>
        <td>{person.user_kind === 'consultant' ? '컨설턴트' : '경영체·운영'}</td>
        <td>{teamText(person)}</td>
        <td>{scopeText(person)}</td>
        <td className={person.can_manage_people || isAdminRole(person) ? 'on' : ''}>{isAdminRole(person) ? '포함' : person.can_manage_people ? '있음' : '—'}</td>
        <td className={person.approved ? 'on' : ''}>{person.approved ? '승인' : '대기'}</td>
        <td className={person.active ? 'on' : ''}>{person.withdrawn_at || person.purged_at ? '탈퇴' : person.active ? '활성' : '중지'}</td>
        <td><button type="button" className="ghost-button small" onClick={() => viewAs(person)} title="가상 화면에서 이 사람이 보는 화면을 열어요(실제 로그인 전환 아님)">이 사람 화면으로 보기</button></td>
      </tr>)}</tbody></table>
      {!list.length && <p className="empty">조건에 맞는 계정이 없어요.</p>}</div>
  </section>;
}

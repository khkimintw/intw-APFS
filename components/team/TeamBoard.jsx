'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiRequest } from '../../modules/api';
import { KINDS, KIND_LABEL, KIND_SHORT, COMPANY_LABEL, isCompanyConsultant, groupTeams, indexAssignments, needsAssignment, suggestUsername, USERNAME_RE } from '../../modules/team';
import AccountIssueDialog from './AccountIssueDialog';
import AddConsultantDialog from './AddConsultantDialog';

const SHOW = 12;
let dragging = null; // { type: 'company', id } | { type: 'assignment', id, company_id, kind, consultant_id }

// 컨설턴트 팀 화면. 헤드별로 소속 컨설턴트 칸을 보여 주고, 경영체를 끌어 놓아 배정한다.
// 칸 사이로 끌면 옮기기, Alt(⌥)를 누른 채 끌거나 '복사' 모드면 복사(같은 경영체를 다른 컨설턴트에게도 배정).
export default function TeamBoard({ session, onOpenCompany }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [kind, setKind] = useState('diagnosis');
  const [mode, setMode] = useState('move');
  const [query, setQuery] = useState('');
  const [pool, setPool] = useState('need');
  const [expanded, setExpanded] = useState({});
  const [over, setOver] = useState(null);
  const [issuing, setIssuing] = useState(null);
  const [adding, setAdding] = useState(null); // { headId, headName }
  const load = useCallback(() => apiRequest(session, '/team').then(next => { setData(next); setError(''); }).catch(problem => setError(problem.message)), [session]);
  useEffect(() => { load(); }, [load]);

  const admin = !!data?.admin, myHead = data?.head_id || null;
  const consultants = data?.consultants || [];
  const companies = data?.companies || [];
  const companyById = useMemo(() => new Map(companies.map(company => [company.id, company])), [companies]);
  const { byCompany, byConsultant } = useMemo(() => indexAssignments(data?.assignments || []), [data]);
  const teams = useMemo(() => groupTeams(consultants), [consultants]);
  const heads = useMemo(() => consultants.filter(item => item.is_head), [consultants]);
  const q = query.trim().toLowerCase();
  const match = company => !q || String(company?.business_name || '').toLowerCase().includes(q);
  const poolList = useMemo(() => companies.filter(company => company.status !== '포기' && match(company)
    && (pool === 'all' || (pool === 'need' ? needsAssignment(company, byCompany.get(company.id)) : !byCompany.get(company.id)?.[kind]?.length))), [companies, pool, kind, byCompany, q]); // eslint-disable-line react-hooks/exhaustive-deps
  const needCount = useMemo(() => companies.filter(company => needsAssignment(company, byCompany.get(company.id))).length, [companies, byCompany]);

  async function run(work, done) {
    if (busy) return; setBusy(true); setError(''); setNotice('');
    try { await work(); await load(); if (done) setNotice(done); } catch (problem) { setError(problem.message); } finally { setBusy(false); }
  }
  const nameOf = id => consultants.find(item => item.id === id)?.name || '';
  const companyName = id => companyById.get(id)?.business_name || '경영체';
  function drop(target, event) {
    const payload = dragging; dragging = null; setOver(null);
    if (!payload) return;
    const copy = mode === 'copy' || event?.altKey;
    if (payload.type === 'company') return run(() => apiRequest(session, '/team/assignments', { method: 'POST', body: { company_id: payload.id, consultant_id: target.id, kind } }), `${companyName(payload.id)} → ${target.name} (${KIND_LABEL[kind]}) 배정했어요.`);
    if (payload.consultant_id === target.id) return;
    if (copy) return run(() => apiRequest(session, '/team/assignments', { method: 'POST', body: { company_id: payload.company_id, consultant_id: target.id, kind: payload.kind } }), `${companyName(payload.company_id)}을(를) ${target.name}에게도 복사했어요 (${KIND_LABEL[payload.kind]}).`);
    return run(() => apiRequest(session, `/team/assignments/${payload.id}`, { method: 'PATCH', body: { consultant_id: target.id } }), `${companyName(payload.company_id)}: ${nameOf(payload.consultant_id)} → ${target.name} (${KIND_LABEL[payload.kind]})`);
  }
  const startDrag = (payload, event) => { dragging = payload; event.dataTransfer.effectAllowed = 'copyMove'; event.dataTransfer.setData('text/plain', payload.id); };
  const allowDrop = (target, event) => { if (!dragging) return; event.preventDefault(); event.dataTransfer.dropEffect = mode === 'copy' || event.altKey ? 'copy' : 'move'; if (over !== target.id) setOver(target.id); };

  if (!data) return <section className="surface team-board">{error ? <p className="alert error">{error}</p> : <p className="fine-print">팀 정보를 불러오는 중…</p>}</section>;
  const noAccount = consultants.filter(item => item.active && !item.profile_id && (admin || item.head_id === myHead));
  return <div className="team-board">
    <section className="surface team-toolbar">
      <div className="team-toolbar-row">
        <div className="seg" role="group" aria-label="새로 놓을 때 배정 종류">{KINDS.map(([id, label]) => <button type="button" key={id} aria-pressed={kind === id} className={kind === id ? 'selected' : ''} onClick={() => setKind(id)}>{label}</button>)}</div>
        <div className="seg" role="group" aria-label="칸 사이로 끌 때">{[['move', '옮기기'], ['copy', '복사']].map(([id, label]) => <button type="button" key={id} aria-pressed={mode === id} className={mode === id ? 'selected' : ''} onClick={() => setMode(id)}>{label}</button>)}</div>
        <input className="team-search" type="search" value={query} placeholder="경영체 이름 검색" onChange={event => setQuery(event.target.value)} />
        {myHead && !admin && <button type="button" onClick={() => setAdding({ headId: myHead, headName: nameOf(myHead) })}>+ 우리 팀 컨설턴트 추가</button>}
        {(admin || myHead) && noAccount.length > 0 && <button type="button" className="primary" onClick={() => setIssuing(noAccount.map(item => item.id))}>로그인 계정 발급 ({noAccount.length}명)</button>}
      </div>
      <p className="fine-print team-help">왼쪽 경영체를 컨설턴트 칸에 놓으면 위에서 고른 종류(<b>{KIND_LABEL[kind]}</b>)로 배정돼요. 칸에 있는 경영체를 다른 칸으로 끌면 <b>{mode === 'copy' ? '복사' : '옮기기'}</b>{mode === 'copy' ? '' : ' (Alt/⌥를 누른 채 놓으면 복사)'}. 한 경영체에 진단·맞춤 컨설턴트가 다를 수 있고, 여러 명도 배정할 수 있어요.</p>
      {error && <p className="alert error" role="alert">{error}</p>}
      {notice && <p className="alert info" role="status">{notice}</p>}
    </section>
    <div className="team-layout">
      <aside className="surface team-pool" aria-label="경영체 목록">
        <h2>경영체</h2>
        <div className="seg seg-small" role="group">{[['need', `배정 필요 ${needCount}`], ['kind', `${KIND_SHORT[kind]} 미배정`], ['all', '전체']].map(([id, label]) => <button type="button" key={id} aria-pressed={pool === id} className={pool === id ? 'selected' : ''} onClick={() => setPool(id)}>{label}</button>)}</div>
        <ul className="team-pool-list">{poolList.slice(0, 200).map(company => { const a = byCompany.get(company.id);
          return <li key={company.id} draggable={!busy} onDragStart={event => startDrag({ type: 'company', id: company.id }, event)} className="team-pool-item">
            <button type="button" className="team-company" onClick={() => onOpenCompany?.(company.id)}>{company.business_name}</button>
            <small>{company.ir_round ? `${company.ir_round}회차 · ` : ''}{a?.diagnosis.length ? `진단 ${a.diagnosis.map(nameOf).join('·')}` : '진단 없음'} · {a?.custom.length ? `맞춤 ${a.custom.map(nameOf).join('·')}` : '맞춤 없음'}</small>
          </li>; })}
          {!poolList.length && <li className="fine-print">{pool === 'need' ? '배정이 필요한 경영체가 없어요.' : '조건에 맞는 경영체가 없어요.'}</li>}
          {poolList.length > 200 && <li className="fine-print">200곳까지 보여요. 검색으로 좁혀 주세요.</li>}
        </ul>
      </aside>
      <div className="team-teams">
        {teams.map(team => <section key={team.head?.id || (team.solo ? 'solo' : 'loose')} className={`surface team-group${team.solo ? ' solo' : ''}`}>
          <header className="team-group-head"><h2>{team.solo ? `${COMPANY_LABEL} 컨설턴트` : team.head ? `${team.head.name} 헤드 팀` : '팀 미정'}</h2>
            <small>{team.solo ? '경영체가 직접 데려온 컨설턴트 · 헤드 없이 단독 · ' : ''}{team.members.length}명 · 경영체 {new Set(team.members.flatMap(member => (byConsultant.get(member.id) || []).map(row => row.company_id))).size}곳</small>
            {team.head && (admin || team.head.id === myHead) && <button type="button" className="text-button team-add" onClick={() => setAdding({ headId: team.head.id, headName: team.head.name })}>+ 구성원 추가</button>}</header>
          <div className="team-columns">{team.members.map(member => { const rows = (byConsultant.get(member.id) || []).filter(row => match(companyById.get(row.company_id)));
            const sorted = rows.slice().sort((a, b) => companyName(a.company_id).localeCompare(companyName(b.company_id), 'ko'));
            const shown = expanded[member.id] ? sorted : sorted.slice(0, SHOW);
            const count = k => (byConsultant.get(member.id) || []).filter(row => row.kind === k).length;
            return <div key={member.id} className={`team-col${over === member.id ? ' over' : ''}`} onDragOver={event => allowDrop(member, event)} onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOver(null); }} onDrop={event => { event.preventDefault(); drop(member, event); }}>
              <div className="team-col-head">
                <b>{member.name}</b>{member.is_head && <span className="team-tag head">헤드</span>}{isCompanyConsultant(member) && <span className="team-tag company">{COMPANY_LABEL}</span>}
                {admin && <span className={`team-tag ${member.profile_id ? (member.account?.must_change_password ? 'wait' : 'ok') : 'none'}`} title={member.account?.username ? `아이디 ${member.account.username}` : ''}>{member.profile_id ? (member.account?.must_change_password ? '첫 로그인 전' : '계정 있음') : '계정 없음'}</span>}
                <small>진단 {count('diagnosis')} · 맞춤 {count('custom')}</small>
                {admin && !isCompanyConsultant(member) && <TeamMenu member={member} heads={heads} busy={busy} onHead={value => run(() => apiRequest(session, `/team/consultants/${member.id}`, { method: 'PATCH', body: { is_head: value } }), `${member.name}님을 ${value ? '헤드로 지정' : '헤드에서 해제'}했어요.`)}
                  onMove={headId => run(() => apiRequest(session, `/team/consultants/${member.id}`, { method: 'PATCH', body: { head_id: headId } }), `${member.name}님의 소속을 바꿨어요.`)}
                  onIssue={() => setIssuing([member.id])} />}
              </div>
              <ul className="team-chips">{shown.map(row => <li key={row.id} draggable={!busy} onDragStart={event => startDrag({ type: 'assignment', ...row }, event)} className={`team-chip ${row.kind}`}>
                <span className="team-kind">{KIND_SHORT[row.kind]}</span>
                <button type="button" className="team-company" onClick={() => onOpenCompany?.(row.company_id)}>{companyName(row.company_id)}</button>
                <button type="button" className="team-remove" aria-label={`${companyName(row.company_id)} ${KIND_LABEL[row.kind]} 배정 빼기`} disabled={busy} onClick={() => { if (window.confirm(`${member.name}님의 ${companyName(row.company_id)} (${KIND_LABEL[row.kind]}) 배정을 뺄까요?`)) run(() => apiRequest(session, `/team/assignments/${row.id}`, { method: 'DELETE' }), '배정을 뺐어요.'); }}>×</button>
              </li>)}
                {!rows.length && <li className="team-empty">여기로 경영체를 끌어 놓으세요</li>}
              </ul>
              {sorted.length > SHOW && <button type="button" className="text-button" onClick={() => setExpanded(value => ({ ...value, [member.id]: !value[member.id] }))}>{expanded[member.id] ? '접기' : `${sorted.length - SHOW}곳 더 보기`}</button>}
            </div>; })}</div>
        </section>)}
        {!teams.length && <section className="surface"><p className="fine-print">아직 팀에 속한 컨설턴트가 없어요.</p></section>}
      </div>
    </div>
    {adding && <AddConsultantDialog session={session} mode="team" headId={adding.headId} headName={adding.headName} onClose={() => setAdding(null)} onDone={load} />}
    {issuing && <AccountIssueDialog session={session} consultants={consultants.filter(item => issuing.includes(item.id))} suggest={suggestUsername} pattern={USERNAME_RE}
      onClose={() => setIssuing(null)} onDone={async () => { await load(); }} />}
  </div>;
}

function TeamMenu({ member, heads, busy, onHead, onMove, onIssue }) {
  return <label className="team-menu"><span className="sr-only">{member.name} 설정</span>
    <select value="" disabled={busy} aria-label={`${member.name} 설정`} onChange={event => { const value = event.target.value; event.target.value = ''; if (value === 'head-on') onHead(true); else if (value === 'head-off') onHead(false); else if (value === 'issue') onIssue(); else if (value.startsWith('to:')) onMove(value.slice(3) || null); }}>
      <option value="">설정…</option>
      {member.is_head ? <option value="head-off">헤드 해제</option> : <option value="head-on">헤드로 지정</option>}
      {!member.is_head && heads.filter(head => head.id !== member.head_id).map(head => <option key={head.id} value={`to:${head.id}`}>{head.name} 팀으로 옮기기</option>)}
      {!member.is_head && member.head_id && <option value="to:">팀에서 빼기</option>}
      {!member.profile_id && <option value="issue">로그인 계정 발급</option>}
    </select></label>;
}

'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { PersonName } from '../people/PersonName';
import { apiRequest } from '../../modules/api';
import { PersonLink } from '../people/PersonPanel';
import { KINDS, KIND_LABEL, KIND_SHORT, COMPANY_LABEL, isCompanyConsultant, groupTeams, indexAssignments, needsAssignment, suggestUsername, USERNAME_RE } from '../../modules/team';
import AccountIssueDialog from './AccountIssueDialog';
import AddConsultantDialog from './AddConsultantDialog';
import TeamOverview from './TeamOverview';
import ConsultantRoster from '../roster/ConsultantRoster';
import TeamAvailability from '../availability/TeamAvailability';
import { addDays, addMonths, indexAvailability, kstToday, lastRequestAt, mondayOf, shortDays } from '../../modules/availability';
import ConsultantFitEditor, { FitSummary } from './ConsultantFitEditor';
import { expertiseSuggestions, planAutoAssign } from '../../modules/consultantRecommend';
import { canEditFit } from '../../modules/teamScope';

const SHOW = 12;
let dragging = null; // { type: 'company', id } | { type: 'assignment', id, company_id, kind, consultant_id }

// 컨설턴트 팀 화면. 헤드별로 소속 컨설턴트 칸을 보여 주고, 경영체를 끌어 놓아 배정한다.
// 칸 사이로 끌면 옮기기, Alt(⌥)를 누른 채 끌거나 '복사' 모드면 복사(같은 경영체를 다른 컨설턴트에게도 배정).
export default function TeamBoard({ session, viewer, onOpenCompany }) {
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
  const [view, setViewState] = useState(() => { if (typeof window === 'undefined') return 'overview'; const fromUrl = new URLSearchParams(window.location.search).get('tab'); return ['overview', 'board', 'availability', 'roster'].includes(fromUrl) ? fromUrl : (sessionStorage.getItem('apfs-team-view') || 'overview'); });
  const setView = next => { setViewState(next); try { sessionStorage.setItem('apfs-team-view', next); } catch { /* 저장 못 해도 괜찮음 */ } }; // overview: 팀 현황(컨설턴트 관리) · board: 배정 보드
  const [fitting, setFitting] = useState(null);
  const [plan, setPlan] = useState(null);
  const [newTeam, setNewTeam] = useState(false);
  const [availRows, setAvailRows] = useState([]);
  const loadAvail = useCallback(() => { const m = kstToday().slice(0, 7); return apiRequest(session, `/availability?from=${m}&to=${addMonths(m, 1)}`).then(rows => setAvailRows(rows || [])).catch(() => setAvailRows([])); }, [session]);
  const load = useCallback(() => Promise.all([apiRequest(session, '/team').then(next => { setData(next); setError(''); }).catch(problem => setError(problem.message)), loadAvail()]), [session, loadAvail]);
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
    if (payload.type === 'person') {
      // 사람을 다른 팀으로: 놓은 칸(사람 칸이면 그 사람의 팀, 팀 상자면 그 팀)의 팀장 아래로 옮긴다.
      const headId = target.teamHead !== undefined ? target.teamHead : (target.is_head ? target.id : target.head_id || null);
      const person = consultants.find(item => item.id === payload.id);
      if (!person || person.is_head || (person.head_id || null) === (headId || null)) return;
      return run(() => apiRequest(session, `/team/consultants/${person.id}`, { method: 'PATCH', body: { head_id: headId } }), headId ? `${person.name}님을 ${nameOf(headId)} 팀으로 옮겼어요.` : `${person.name}님을 팀에서 뺐어요.`);
    }
    const copy = mode === 'copy' || event?.altKey;
    if (payload.type === 'company') return run(() => apiRequest(session, '/team/assignments', { method: 'POST', body: { company_id: payload.id, consultant_id: target.id, kind } }), `${companyName(payload.id)} → ${target.name} (${KIND_LABEL[kind]}) 배정했어요.`);
    if (payload.consultant_id === target.id) return;
    if (copy) return run(() => apiRequest(session, '/team/assignments', { method: 'POST', body: { company_id: payload.company_id, consultant_id: target.id, kind: payload.kind } }), `${companyName(payload.company_id)}을(를) ${target.name}에게도 복사했어요 (${KIND_LABEL[payload.kind]}).`);
    return run(() => apiRequest(session, `/team/assignments/${payload.id}`, { method: 'PATCH', body: { consultant_id: target.id } }), `${companyName(payload.company_id)}: ${nameOf(payload.consultant_id)} → ${target.name} (${KIND_LABEL[payload.kind]})`);
  }
  const startDrag = (payload, event) => { dragging = payload; event.dataTransfer.effectAllowed = 'copyMove'; event.dataTransfer.setData('text/plain', payload.id); };
  const allowDrop = (target, event) => { if (!dragging) return; if (dragging.type === 'person') { if (!admin) return; event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = 'move'; if (over !== target.id) setOver(target.id); return; } event.preventDefault(); event.dataTransfer.dropEffect = mode === 'copy' || event.altKey ? 'copy' : 'move'; if (over !== target.id) setOver(target.id); };

  if (!data) return <section className="surface team-board">{error ? <p className="alert error">{error}</p> : <p className="fine-print">팀 정보를 불러오는 중…</p>}</section>;
  const noAccount = consultants.filter(item => item.active && !item.profile_id && (admin || item.head_id === myHead));
  const suggestions = expertiseSuggestions(companies);
  const canFit = member => canEditFit({ admin, headId: myHead }, member);
  const saveFit = (member, patch) => apiRequest(session, `/team/consultants/${member.id}/fit`, { method: 'PATCH', body: patch }).then(async () => { await load(); setNotice(`${member.name}님의 지역·전문분야를 저장했어요.`); });
  // 팀 안 자동 제안(팀장·관리자): 고른 종류가 비어 있는 우리 팀 경영체를 우리 팀 컨설턴트에게 고르게. 다른 팀 사람은 후보에 없다.
  function proposeTeamPlan() {
    const members = (myHead && !admin ? consultants : consultants.filter(item => !isCompanyConsultant(item))).filter(item => item.active !== false && !isCompanyConsultant(item));
    const open = companies.filter(company => company.status !== '포기' && !company.self_consultant && !byCompany.get(company.id)?.[kind]?.length && (admin ? needsAssignment(company, byCompany.get(company.id)) || byCompany.get(company.id) : true));
    const loadOf = Object.fromEntries(members.map(member => [member.id, (byConsultant.get(member.id) || []).length]));
    const fake = Object.entries(loadOf).flatMap(([id, n]) => Array.from({ length: n }, () => ({ consultant_id: id, status: '컨설팅 진행' })));
    setPlan(planAutoAssign(open, members, fake).map(item => ({ ...item, pick: item.consultant?.id || '' })));
  }
  const TAB_LIST = [['overview', admin ? '팀 현황' : '우리 팀 현황', '팀별 구성원과 담당 경영체'], ['board', '배정 보드', '경영체를 끌어 놓아 배정'], ['availability', '가능 일정', '컨설턴트가 고른 가능 날짜'], ...(admin ? [['roster', '컨설턴트 명단', '등록·연락처·정원·계정']] : [])];
  const tabs = <div className="team-tabs-row">
    <div className="team-cat" role="tablist" aria-label="컨설턴트 관리">{TAB_LIST.map(([id, label, hint]) => <button type="button" role="tab" key={id} aria-selected={view === id} className={view === id ? 'on' : ''} onClick={() => setView(id)}><b>{label}</b><small>{hint}</small></button>)}</div>
    {admin && view !== 'roster' && <button type="button" className="primary team-new" disabled={busy} onClick={() => setNewTeam(true)}>+ 새 팀 만들기</button>}
  </div>;
  const dialogs = <>
    {newTeam && <NewTeamDialog consultants={consultants} pseudo={!!session?.pseudoMode} busy={busy} onClose={() => setNewTeam(false)}
      onCreate={({ pickId, name }) => run(async () => {
        let id = pickId;
        if (!id) { const out = await apiRequest(session, '/team/members', { method: 'POST', body: { name, source: 'team', head_id: null } }); id = out?.id || out?.consultant?.id || out?.consultant_id; }
        if (!id) throw Error('새 팀장을 만들지 못했어요.');
        await apiRequest(session, `/team/consultants/${id}`, { method: 'PATCH', body: { is_head: true, head_id: null } });
        setNewTeam(false);
      }, `${pickId ? consultants.find(item => item.id === pickId)?.name : name} 팀을 만들었어요. 팀 칸의 '+ 구성원 추가'로 사람을 넣거나, 컨설턴트 메뉴에서 이 팀으로 옮기세요.`)} />}
    {fitting && <ConsultantFitEditor consultant={fitting} suggestions={suggestions} onClose={() => setFitting(null)} onSave={patch => saveFit(fitting, patch)} />}
    {plan && <TeamPlanDialog plan={plan} kind={kind} members={consultants} busy={busy} onPick={(companyId, id) => setPlan(rows => rows.map(row => row.company.id === companyId ? { ...row, pick: id } : row))} onClose={() => setPlan(null)}
      onApply={rows => run(async () => { for (const row of rows) await apiRequest(session, '/team/assignments', { method: 'POST', body: { company_id: row.company.id, consultant_id: row.pick, kind } }); setPlan(null); }, `${rows.length}곳을 ${KIND_LABEL[kind]}(으)로 배정했어요.`)} />}
  </>;
  const avail = indexAvailability(availRows), weekDates = Array.from({ length: 7 }, (_, i) => addDays(mondayOf(kstToday()), i)), requestAt = lastRequestAt();
  const availChip = member => { if (isCompanyConsultant(member)) return null; const text = shortDays(avail.days.get(member.id), weekDates.filter(date => date >= kstToday())); const fresh = (avail.updated.get(member.id) || '') >= requestAt;
    return <span className={`avail-chip${text ? '' : ' none'}`} title={fresh ? '이번 주 갱신함' : '이번 주 아직 갱신 전'}>{text ? `이번 주 ${text}` : '이번 주 가능 날짜 없음'}{fresh ? '' : ' ·갱신 전'}</span>; };
  if (view === 'availability') return <div className="team-board">{tabs}<TeamAvailability session={session} admin={admin} teams={teams.filter(team => !team.solo)} rows={availRows} loadCount={Object.fromEntries(consultants.map(item => [item.id, new Set((byConsultant.get(item.id) || []).map(row => row.company_id)).size]))} onChanged={loadAvail} />{dialogs}</div>;
  if (view === 'roster' && admin) return <div className="team-board">{tabs}<ConsultantRoster variant="embed" /></div>;
  if (view === 'overview' || (view === 'roster' && !admin)) return <div className="team-board">{tabs}
    {error && <p className="alert error" role="alert">{error}</p>}{notice && <p className="alert info" role="status">{notice}</p>}
    <TeamOverview data={data} viewer={viewer} onOpenCompany={onOpenCompany} onEditFit={member => canFit(member) ? setFitting(member) : null} />{dialogs}</div>;
  return <div className="team-board">{tabs}
    <section className="surface team-toolbar">
      <div className="team-toolbar-row">
        <div className="seg" role="group" aria-label="새로 놓을 때 배정 종류">{KINDS.map(([id, label]) => <button type="button" key={id} aria-pressed={kind === id} className={kind === id ? 'selected' : ''} onClick={() => setKind(id)}>{label}</button>)}</div>
        <div className="seg" role="group" aria-label="칸 사이로 끌 때">{[['move', '옮기기'], ['copy', '복사']].map(([id, label]) => <button type="button" key={id} aria-pressed={mode === id} className={mode === id ? 'selected' : ''} onClick={() => setMode(id)}>{label}</button>)}</div>
        <input className="team-search" type="search" value={query} placeholder="경영체 이름 검색" onChange={event => setQuery(event.target.value)} />
        {myHead && !admin && <button type="button" onClick={() => setAdding({ headId: myHead, headName: nameOf(myHead) })}>+ 우리 팀 컨설턴트 추가</button>}
        <button type="button" disabled={busy} onClick={proposeTeamPlan} title="지역·전문분야·남은 정원으로 고르게 나눈 제안을 봐요. 적용 전에는 저장되지 않아요.">{KIND_SHORT[kind]} 자동 제안</button>
        {(admin || myHead) && noAccount.length > 0 && <button type="button" className="primary" onClick={() => setIssuing(noAccount.map(item => item.id))}>로그인 계정 발급 ({noAccount.length}명)</button>}
      </div>
      <p className="fine-print team-help">컨설턴트 이름 칸을 끌어 다른 팀(또는 그 팀 사람 칸)에 놓으면 사람이 팀을 옮겨요. 왼쪽 경영체를 컨설턴트 칸에 놓으면 위에서 고른 종류(<b>{KIND_LABEL[kind]}</b>)로 배정돼요. 칸에 있는 경영체를 다른 칸으로 끌면 <b>{mode === 'copy' ? '복사' : '옮기기'}</b>{mode === 'copy' ? '' : ' (Alt/⌥를 누른 채 놓으면 복사)'}. 한 경영체에 진단·맞춤 컨설턴트가 다를 수 있고, 여러 명도 배정할 수 있어요.</p>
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
            <small>{company.ir_round ? `${company.ir_round}회차 · ` : ''}{a?.diagnosis.length ? <>진단 <Names ids={a.diagnosis} nameOf={nameOf} /></> : '진단 없음'} · {a?.custom.length ? <>맞춤 <Names ids={a.custom} nameOf={nameOf} /></> : '맞춤 없음'}</small>
          </li>; })}
          {!poolList.length && <li className="fine-print">{pool === 'need' ? '배정이 필요한 경영체가 없어요.' : '조건에 맞는 경영체가 없어요.'}</li>}
          {poolList.length > 200 && <li className="fine-print">200곳까지 보여요. 검색으로 좁혀 주세요.</li>}
        </ul>
      </aside>
      <div className="team-teams">
        {teams.map(team => { const teamKey = 'team:' + (team.head?.id || (team.solo ? 'solo' : 'loose')); return <section key={teamKey} className={`surface team-group${team.solo ? ' solo' : ''}${over === teamKey ? ' person-over' : ''}`}
          onDragOver={event => { if (dragging?.type === 'person' && !team.solo) allowDrop({ id: teamKey }, event); }} onDragLeave={event => { if (over === teamKey && !event.currentTarget.contains(event.relatedTarget)) setOver(null); }}
          onDrop={event => { if (dragging?.type !== 'person' || team.solo) return; event.preventDefault(); drop({ id: teamKey, teamHead: team.head?.id || null }, event); }}>
          <header className="team-group-head"><h2>{team.solo ? `${COMPANY_LABEL} 컨설턴트` : team.head ? <><PersonLink type="consultant" id={team.head.id}>{team.head.name}</PersonLink> 헤드 팀</> : '팀 미정'}</h2>
            <small>{team.solo ? '경영체가 직접 데려온 컨설턴트 · 헤드 없이 단독 · ' : ''}{team.members.length}명 · 경영체 {new Set(team.members.flatMap(member => (byConsultant.get(member.id) || []).map(row => row.company_id))).size}곳</small>
            {team.head && (admin || team.head.id === myHead) && <button type="button" className="text-button team-add" onClick={() => setAdding({ headId: team.head.id, headName: team.head.name })}>+ 구성원 추가</button>}</header>
          <div className="team-columns">{team.members.map(member => { const rows = (byConsultant.get(member.id) || []).filter(row => match(companyById.get(row.company_id)));
            const sorted = rows.slice().sort((a, b) => companyName(a.company_id).localeCompare(companyName(b.company_id), 'ko'));
            const shown = expanded[member.id] ? sorted : sorted.slice(0, SHOW);
            const count = k => (byConsultant.get(member.id) || []).filter(row => row.kind === k).length;
            return <div key={member.id} className={`team-col${over === member.id ? ' over' : ''}`} onDragOver={event => allowDrop(member, event)} onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOver(null); }} onDrop={event => { event.preventDefault(); drop(member, event); }}>
              <div className={`team-col-head${admin && !member.is_head && !isCompanyConsultant(member) ? ' person-drag' : ''}`} draggable={admin && !member.is_head && !isCompanyConsultant(member) && !busy} title={admin && !member.is_head && !isCompanyConsultant(member) ? '이 이름 칸을 끌어 다른 팀에 놓으면 팀을 옮겨요' : undefined}
                onDragStart={event => { if (!admin || member.is_head || isCompanyConsultant(member)) return; event.stopPropagation(); startDrag({ type: 'person', id: member.id }, event); }}>
                <b><PersonLink type="consultant" id={member.id}>{member.name}</PersonLink></b>{member.is_head && <span className="team-tag head">헤드</span>}{isCompanyConsultant(member) && <span className="team-tag company">{COMPANY_LABEL}</span>}
                {admin && <span className={`team-tag ${member.profile_id ? (member.account?.must_change_password ? 'wait' : 'ok') : 'none'}`} title={member.account?.username ? `아이디 ${member.account.username}` : ''}>{member.profile_id ? (member.account?.must_change_password ? '첫 로그인 전' : '계정 있음') : '계정 없음'}</span>}
                <small>진단 {count('diagnosis')} · 맞춤 {count('custom')}</small>{availChip(member)}
                {!isCompanyConsultant(member) && <small className="team-fit"><FitSummary consultant={member} />{canFit(member) && <button type="button" className="text-button" onClick={() => setFitting(member)}>고치기</button>}</small>}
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
        </section>; })}
        {!teams.length && <section className="surface"><p className="fine-print">아직 팀에 속한 컨설턴트가 없어요.</p></section>}
      </div>
    </div>
    {adding && <AddConsultantDialog session={session} mode="team" headId={adding.headId} headName={adding.headName} onClose={() => setAdding(null)} onDone={load} />}
    {issuing && <AccountIssueDialog session={session} consultants={consultants.filter(item => issuing.includes(item.id))} suggest={suggestUsername} pattern={USERNAME_RE}
      onClose={() => setIssuing(null)} onDone={async () => { await load(); }} />}
    {dialogs}
  </div>;
}

function TeamPlanDialog({ plan, kind, members, busy, onPick, onClose, onApply }) {
  const chosen = plan.filter(row => row.pick);
  const people = members.filter(item => item.active !== false && !isCompanyConsultant(item));
  return <div className="modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <div className="edit-modal auto-assign" role="dialog" aria-modal="true" aria-labelledby="team-plan-title">
      <h2 id="team-plan-title">{KIND_LABEL[kind]} 자동 제안</h2>
      <p className="muted">{plan.length ? `${plan.length}곳을 지역·전문분야·남은 정원으로 나눴어요. 고칠 곳은 담당을 바꾸고 적용하세요.` : '비어 있는 경영체가 없어요.'}</p>
      {plan.length > 0 && <div className="table-wrap auto-assign-table"><table className="view-table"><thead><tr><th>경영체</th><th>제안 근거</th><th>담당</th></tr></thead>
        <tbody>{plan.map(row => <tr key={row.company.id}><td><b>{row.company.business_name}</b></td><td className="muted">{row.text}</td>
          <td><select value={row.pick} aria-label={`${row.company.business_name} 담당`} onChange={event => onPick(row.company.id, event.target.value)}><option value="">이번엔 건너뛰기</option>{people.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></td></tr>)}</tbody></table></div>}
      <div className="modal-actions"><button type="button" onClick={onClose} disabled={busy}>닫기</button>
        <button type="button" className="primary" disabled={!chosen.length || busy} onClick={() => onApply(chosen)}>{busy ? '적용 중…' : `${chosen.length}곳 배정`}</button></div>
    </div></div>;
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
// 경영체 칸 아래 '진단 이형제·박상일' 같은 이름 줄: 이름마다 상세를 연다.
function Names({ ids, nameOf }) {
  return ids.map((id, index) => <span key={id + index}>{index ? '·' : ''}<PersonName type="consultant" id={id} name={nameOf(id)} fallback="이름 없음" /></span>);
}

// 새 팀 = 팀장 한 명. 명단에 있는 컨설턴트를 팀장으로 세우거나(실제·가상 모두), 가상 화면에서는 이름만으로 새 팀장을 만들 수 있다.
function NewTeamDialog({ consultants, pseudo, busy, onClose, onCreate }) {
  const options = consultants.filter(item => !item.is_head && !isCompanyConsultant(item) && item.active !== false);
  const [pickId, setPickId] = useState(options[0]?.id || '');
  const [name, setName] = useState('');
  const [how, setHow] = useState(options.length ? 'pick' : (pseudo ? 'new' : 'pick'));
  const ready = how === 'pick' ? !!pickId : name.trim().length > 0;
  return <div className="modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <form className="edit-modal" role="dialog" aria-modal="true" aria-label="새 팀 만들기" onSubmit={event => { event.preventDefault(); if (ready) onCreate(how === 'pick' ? { pickId } : { name: name.trim() }); }}>
      <h2>새 팀 만들기</h2>
      <p className="fine-print">팀은 팀장 한 명으로 만들어져요. 팀장을 정하면 '○○ 헤드 팀' 칸이 생기고, 그 칸에 구성원을 넣을 수 있어요.</p>
      <div className="seg" role="group" aria-label="팀장 고르는 방법">
        <button type="button" aria-pressed={how === 'pick'} className={how === 'pick' ? 'selected' : ''} onClick={() => setHow('pick')}>명단에서 고르기</button>
        {pseudo && <button type="button" aria-pressed={how === 'new'} className={how === 'new' ? 'selected' : ''} onClick={() => setHow('new')}>새 이름으로</button>}
      </div>
      {how === 'pick' ? (options.length
        ? <label>팀장으로 세울 컨설턴트<select value={pickId} onChange={event => setPickId(event.target.value)}>{options.map(item => <option key={item.id} value={item.id}>{item.name}{item.head_id ? ` (지금 ${consultants.find(c => c.id === item.head_id)?.name || ''} 팀)` : ''}</option>)}</select></label>
        : <p className="fine-print">팀장으로 세울 컨설턴트가 없어요. 먼저 컨설턴트 명단에서 사람을 추가해 주세요.</p>)
        : <label>새 팀장 이름<input value={name} maxLength={60} autoFocus onChange={event => setName(event.target.value)} placeholder="예: 가상 팀장 2" /></label>}
      <footer className="modal-actions"><button type="button" onClick={onClose}>취소</button><button type="submit" className="primary" disabled={busy || !ready}>팀 만들기</button></footer>
    </form>
  </div>;
}

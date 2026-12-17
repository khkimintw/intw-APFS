'use client';
import { useMemo, useState } from 'react';
import { teamSummary, teamsForViewer } from '../../modules/teamScope';
import { koreaDate } from '../../modules/operationsDashboard';
import { KIND_SHORT } from '../../modules/team';
import { FitSummary } from './ConsultantFitEditor';
import { PersonLink } from '../people/PersonPanel';

const md = date => (date ? `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}` : '');
const sessionText = session => (session ? `${md(session.scheduled_on)} ${session.kind === 'diagnosis' ? '진단' : `${session.round_number || ''}회차`}` : '');

// 팀장용 '컨설턴트 관리' 현황: 팀 요약 + 컨설턴트별(팀장 본인 포함) 담당 경영체의 단계·다음/지난 일정·보고·유선상담.
// data는 /team 응답(서버가 이미 팀 경계로 잘라서 준다). 관리자는 팀을 골라 본다.
export default function TeamOverview({ data, viewer, onOpenCompany, onEditFit }) {
  const today = koreaDate();
  const admin = !!data?.admin;
  const teams = useMemo(() => teamsForViewer(data?.consultants || [], admin ? { role: 'admin' } : { ...viewer, role: 'user' }), [data, admin, viewer]);
  const mine = teams.find(team => team.head.id === data?.head_id);
  const [teamId, setTeamId] = useState(mine?.head.id || teams[0]?.head.id || '');
  const [open, setOpen] = useState({});
  const [filter, setFilter] = useState('all');
  const team = teams.find(item => item.head.id === teamId) || teams[0];
  const summary = useMemo(() => team ? teamSummary({ members: team.members, assignments: data.assignments || [], companies: data.companies || [], sessions: data.sessions || [], today }) : null, [team, data, today]);
  const placed = new Set(teams.flatMap(item => item.members.map(member => member.id)));
  const loose = admin ? (data?.consultants || []).filter(row => row.active !== false && row.source !== 'company' && !placed.has(row.id)) : [];
  const looseNote = loose.length > 0 && <p className="alert info team-ov-loose">팀이 정해지지 않은 컨설턴트 {loose.length}명: {loose.map(row => row.team ? `${row.name}(예전 입력: ${row.team})` : row.name).join(', ')} — '컨설턴트 명단' 탭의 팀 칸에서 팀을 고르거나 팀장으로 세워 주세요.</p>;
  if (!team) return <section className="surface"><p className="fine-print">{admin ? '아직 팀장이 지정된 팀이 없어요. 배정 보드에서 컨설턴트를 팀장으로 지정해 주세요.' : '보여 줄 팀이 없어요.'}</p></section>;
  const rowsOf = member => member.companies.filter(item => filter === 'all' || (filter === 'overdue' ? item.overdue > 0 : filter === 'unscheduled' ? item.unscheduled : !item.phoneDone));
  return <div className="team-overview">{looseNote}
    <section className="surface team-ov-head">
      <div className="team-ov-title">
        {admin && teams.length > 1 ? <div className="team-ov-chips" role="tablist" aria-label="팀 고르기">{teams.map(item => <button type="button" role="tab" key={item.head.id} aria-selected={item.head.id === team.head.id} className={item.head.id === team.head.id ? 'on' : ''} onClick={() => setTeamId(item.head.id)}>{item.head.name} 팀<small>{item.members.length}명</small></button>)}</div>
          : <h2><PersonLink type="consultant" id={team.head.id}>{team.head.name}</PersonLink> 팀</h2>}
        <small>팀장도 직접 경영체를 맡아요. 경영체에서 컨설턴트를 구한 곳은 빠져 있어요.</small>
      </div>
      <div className="stat-row compact">
        <div className="stat"><span>구성원</span><strong>{summary.totals.members}</strong><small>팀장 포함</small></div>
        <div className="stat"><span>담당 경영체</span><strong>{summary.totals.companies}</strong><small>진단·맞춤 합계(중복 제외)</small></div>
        <div className="stat"><span>이번 달 회차</span><strong>{summary.totals.monthSessions}</strong><small>{today.slice(0, 7).replace('-', '년 ')}월</small></div>
        <div className={`stat${summary.totals.overdue ? ' warn' : ''}`}><span>밀린 보고서</span><strong>{summary.totals.overdue}</strong><small>방문 7일 지나도 미제출</small></div>
      </div>
      <div className="seg seg-small" role="group" aria-label="경영체 거르기">{[['all', '전체'], ['overdue', '보고 밀림'], ['unscheduled', '다음 일정 없음'], ['phone', '유선상담 전']].map(([id, label]) => <button type="button" key={id} aria-pressed={filter === id} className={filter === id ? 'selected' : ''} onClick={() => setFilter(id)}>{label}</button>)}</div>
    </section>
    <div className="team-ov-list">{summary.members.map(member => { const rows = rowsOf(member), expanded = open[member.consultant.id] ?? (rows.length <= 6);
      return <section key={member.consultant.id} className="surface team-ov-member">
        <header>
          <div><b><PersonLink type="consultant" id={member.consultant.id}>{member.consultant.name}</PersonLink></b>{member.isHead && <span className="team-tag head">팀장 · 직접 담당</span>}
            <small className="team-ov-fit"><FitSummary consultant={member.consultant} />{onEditFit && <button type="button" className="text-button" onClick={() => onEditFit(member.consultant)}>고치기</button>}</small></div>
          <ul className="team-ov-counts">
            <li>경영체 <b>{member.counts.companies}</b><small>진단 {member.counts.diagnosis} · 맞춤 {member.counts.custom}</small></li>
            <li>이번 달 <b>{member.counts.monthSessions}</b>회</li>
            <li className={member.counts.overdue ? 'warn' : ''}>보고 밀림 <b>{member.counts.overdue}</b></li>
            <li>유선상담 전 <b>{member.counts.phonePending}</b></li>
          </ul>
        </header>
        {rows.length ? <>
          <div className="table-wrap" hidden={!expanded}><table className="view-table team-ov-table"><thead><tr><th>경영체</th><th>맡은 일</th><th>단계</th><th>다음 일정</th><th>지난 회차·보고</th><th>유선상담</th></tr></thead>
            <tbody>{rows.map(item => <tr key={item.company.id} className={item.overdue ? 'overdue' : ''}>
              <td><button type="button" className="team-company" onClick={() => onOpenCompany?.(item.company.id)}>{item.company.business_name}</button></td>
              <td>{item.kinds.map(kind => KIND_SHORT[kind]).join('·')}</td>
              <td>{item.stage}</td>
              <td>{item.next ? sessionText(item.next) : <span className={item.unscheduled ? 'badge amber' : 'muted'}>{item.unscheduled ? '미정' : '—'}</span>}</td>
              <td>{item.last ? <>{sessionText(item.last)} · {item.report}{item.overdue ? <span className="badge red">밀림 {item.overdue}</span> : null}</> : <span className="muted">—</span>}</td>
              <td>{item.phoneDone ? <span className="badge green">완료</span> : <span className="muted">전</span>}</td>
            </tr>)}</tbody></table></div>
          <button type="button" className="text-button" onClick={() => setOpen(value => ({ ...value, [member.consultant.id]: !expanded }))}>{expanded ? '접기' : `경영체 ${rows.length}곳 보기`}</button>
        </> : <p className="fine-print">{member.companies.length ? '조건에 맞는 경영체가 없어요.' : '아직 맡은 경영체가 없어요.'}</p>}
      </section>; })}</div>
  </div>;
}

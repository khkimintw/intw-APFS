'use client';
import { useMemo, useState } from 'react';
import { apiRequest } from '../../modules/api';
import { STEPS, stepById, recruitState, normOrg, PARTICIPANT_STATUS, eventDate } from '../../modules/outreach';
import { formatDateTime } from '../../modules/format';

const RECRUIT_STEPS = STEPS.filter(step => step.kind === 'recruit');
const CONFIRM_STEPS = ['acvc_c1', 'acvc_c2'];
const short = label => label.replace('AC/VC ', '');

// 모집 현황: 1·2·3·4차 모집을 차수별로 한눈에, 확정 인원(정원), 운용사별 1인 규칙.
export default function RecruitTab({ session, ctx, settings, states, eventId, onChanged, onError, onOpenStep }) {
  const [filter, setFilter] = useState('all'), [query, setQuery] = useState('');
  const recruit = recruitState({ contacts: ctx.contacts, participants: ctx.participants, quota: settings.quota });
  const status = new Map(ctx.participants.map(item => [item.contact_id, item.status]));
  // 사람별로 받은 단계(처음 보낸 시각)
  const got = useMemo(() => {
    const map = new Map();
    for (const message of ctx.messages || []) {
      if (message.status !== 'sent' || !message.contact_id) continue;
      if (!map.has(message.contact_id)) map.set(message.contact_id, {});
      const at = message.sent_at || message.created_at, prev = map.get(message.contact_id)[message.step];
      if (!prev || prev > at) map.get(message.contact_id)[message.step] = at;
    }
    return map;
  }, [ctx.messages]);
  const firstRound = id => RECRUIT_STEPS.find(step => got.get(id)?.[step.id])?.id || '';
  const people = ctx.contacts.filter(contact => got.has(contact.id) || status.get(contact.id));
  const byRound = Object.fromEntries(RECRUIT_STEPS.map(step => {
    const ids = people.filter(contact => got.get(contact.id)?.[step.id]).map(contact => contact.id);
    return [step.id, { sent: ids.length, replied: ids.filter(id => ['applied', 'confirmed'].includes(status.get(id))).length, confirmed: ids.filter(id => status.get(id) === 'confirmed').length, declined: ids.filter(id => status.get(id) === 'declined').length }];
  }));
  const q = query.trim().toLowerCase();
  const rank = id => ({ confirmed: 0, applied: 1 }[status.get(id)] ?? 2);
  const rows = people.filter(contact => (!q || [contact.org, contact.name, contact.email].join(' ').toLowerCase().includes(q))
    && (filter === 'all' || (filter === 'replied' ? ['applied', 'confirmed'].includes(status.get(contact.id)) : filter === 'confirmed' ? status.get(contact.id) === 'confirmed' : firstRound(contact.id) === filter)))
    .sort((a, b) => rank(a.id) - rank(b.id) || String(a.org || '').localeCompare(String(b.org || ''), 'ko'));
  const confirmDue = states.find(state => CONFIRM_STEPS.includes(state.step.id) && state.status === 'action');

  async function setStatus(contact, value) {
    if (value === 'confirmed' && status.get(contact.id) !== 'confirmed') {
      const org = normOrg(contact.org);
      const sameOrg = org && ctx.contacts.find(other => other.id !== contact.id && normOrg(other.org) === org && status.get(other.id) === 'confirmed');
      if (sameOrg && !window.confirm(`같은 운용사(${contact.org})에서 ${sameOrg.name}님이 이미 확정됐어요. 운용사별 1인이 원칙인데 그래도 확정할까요?`)) return;
      if (recruit.full && !window.confirm(`이미 정원 ${recruit.quota}명이 다 찼어요. ${recruit.quota + 1}번째로 확정할까요?`)) return;
    }
    try { await apiRequest(session, `/outreach/${eventId}/participants`, { method: 'PATCH', body: { contact_id: contact.id, status: value || null } }); onChanged(); }
    catch (problem) { onError(problem.message); }
  }

  return <section className="surface ob-recruit">
    <div className="section-head"><div><h2>모집 현황</h2><p>회신 메일을 받으면 그분을 <b>확정</b>으로 바꿔 주세요. 확정(또는 참여 회신)된 분의 운용사는 다음 차수 모집에서 자동으로 빠지고, 정원이 차면 남은 모집은 멈춰요.</p></div></div>
    <div className={`ob-quota${recruit.full ? ' full' : ''}`}>
      <div className="ob-quota-bar" aria-hidden="true"><span style={{ width: `${Math.min(100, (recruit.confirmed / recruit.quota) * 100)}%` }} /></div>
      <b>확정 {recruit.confirmed} / {recruit.quota}명</b><span>참여 회신(확정 전) {recruit.applied}명 · 선정된 운용사 {recruit.confirmedOrgs.size}곳</span>
      {recruit.full && <strong className="ob-quota-done">정원이 다 찼어요.{confirmDue ? ' 확정 메일을 보내 주세요.' : ' 확정 메일까지 보냈어요.'}</strong>}
      {confirmDue && <button type="button" className="primary" onClick={() => onOpenStep(confirmDue.step.id)}>확정 메일 쓰기 ({confirmDue.pending}명)</button>}
    </div>
    <ol className="ob-rounds">{RECRUIT_STEPS.map(step => { const state = states.find(item => item.step.id === step.id); const r = byRound[step.id];
      return <li key={step.id} className={'is-' + (state?.status || '')}>
        <div className="ob-round-head"><b>{short(step.label)}</b><small>{state?.date ? `${state.date.slice(5).replace('-', '/')} · D${step.offset}` : ''}</small></div>
        <small className="ob-round-target">{step.target}</small>
        <dl><div><dt>보냄</dt><dd>{r.sent}</dd></div><div><dt>회신</dt><dd>{r.replied}</dd></div><div><dt>확정</dt><dd>{r.confirmed}</dd></div><div><dt>불참</dt><dd>{r.declined}</dd></div></dl>
        <div className="ob-round-foot">{state?.status === 'full' ? <span className="pill">정원 참 · 안 보내도 돼요</span> : state?.sentCount ? <span className="pill green">보냄</span>
          : <button type="button" className={['today', 'overdue'].includes(state?.status) ? 'primary' : 'ghost-button'} onClick={() => onOpenStep(step.id)}>메일 쓰기{state?.pending ? ` (${state.pending}명)` : ''}</button>}</div>
      </li>; })}</ol>
    <div className="ob-row ob-filters"><input className="ob-search" placeholder="운용사·이름·이메일 검색" value={query} onChange={event => setQuery(event.target.value)} />
      <div className="tabs" role="tablist" aria-label="차수">{[['all', '전체'], ...RECRUIT_STEPS.map(step => [step.id, short(step.label).replace(' 모집', '')]), ['replied', '회신'], ['confirmed', '확정']].map(([id, label]) => <button type="button" role="tab" key={id} aria-selected={filter === id} onClick={() => setFilter(id)}>{label}</button>)}</div></div>
    {rows.length ? <div className="table-wrap"><table className="ob-table"><thead><tr><th>운용사</th><th>이름</th>{RECRUIT_STEPS.map(step => <th key={step.id}>{short(step.label).replace(' 모집', '')}</th>)}<th>회신 상태</th><th>확정 메일</th></tr></thead>
      <tbody>{rows.map(contact => { const sent = got.get(contact.id) || {}; const state = status.get(contact.id) || ''; const mailed = CONFIRM_STEPS.map(id => sent[id]).find(Boolean);
        return <tr key={contact.id} className={state === 'confirmed' ? 'ob-confirmed' : ''}>
          <td>{contact.org || '—'}</td><td><b>{contact.name}</b>{contact.title && <small>{contact.title}</small>}</td>
          {RECRUIT_STEPS.map(step => <td key={step.id} className="ob-sent-cell">{sent[step.id] ? <span title={formatDateTime(sent[step.id])}>✓ <small>{formatDateTime(sent[step.id]).slice(5, 10)}</small></span> : ''}</td>)}
          <td><select aria-label={contact.name + ' 회신 상태'} value={state} onChange={event => setStatus(contact, event.target.value)}><option value="">회신 없음</option>{Object.entries(PARTICIPANT_STATUS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></td>
          <td>{mailed ? <small>{formatDateTime(mailed)}</small> : state === 'confirmed' ? <span className="pill amber">보낼 차례</span> : ''}</td>
        </tr>; })}</tbody></table></div>
      : <p className="empty-state">{ctx.messages.some(message => stepById(message.step)?.kind === 'recruit') ? '조건에 맞는 분이 없어요.' : `아직 보낸 모집 메일이 없어요.${eventDate(ctx.event) ? ' 1차 모집부터 보내 주세요.' : ''}`}</p>}
  </section>;
}

'use client';
import { useEffect, useMemo, useState } from 'react';
import { apiRequest } from '../../modules/api';
import { campaignSteps, stepById, recruitState, normOrg, PARTICIPANT_STATUS, eventDate, stepTemplate, templateVars, missingTokens, SITE_DEFAULTS } from '../../modules/outreach';
import { formatDateTime } from '../../modules/format';
import { attendeeOf, reportedOf } from '../../modules/outreachResponse';
import { AttendeeLine, ReportedNote } from './AttendeeNote';
import { PersonLink } from '../people/PersonPanel';

const CONFIRM_STEPS = ['acvc_c1', 'acvc_c2'];
const short = label => label.replace('AC/VC ', '');

// 모집 현황: 1·2·3·4차 모집을 차수별로 한눈에, 확정 인원(정원), 운용사별 1인 규칙.
export default function RecruitTab({ session, ctx, settings, states, eventId, onChanged, onError, onOpenStep, onSaveCampaign }) {
  const [filter, setFilter] = useState('all'), [query, setQuery] = useState(''), [busy, setBusy] = useState(false);
  // 이 회차의 모집 차수(일정에서 뺀 차수도 보낸 기록이 있으면 표에 남긴다)
  const RECRUIT_STEPS = campaignSteps(ctx.campaign, { all: true }).filter(step => step.kind === 'recruit');
  const [notifyTime, setNotifyTime] = useState(SITE_DEFAULTS.notify_time);
  useEffect(() => { apiRequest(session, '/settings/site').then(out => out?.notify_time && setNotifyTime(out.notify_time)).catch(() => {}); }, [session]);
  const autoSteps = settings.auto_steps || [], autoConfirm = settings.auto_confirm === 'on';
  const participant = new Map(ctx.participants.map(item => [item.contact_id, item]));
  const reviewCount = ctx.participants.filter(item => item.needs_review).length;
  const contactById = new Map(ctx.contacts.map(item => [item.id, item]));
  const differsCount = ctx.participants.filter(item => attendeeOf(item, contactById.get(item.contact_id))).length;
  const reportedCount = ctx.participants.filter(item => reportedOf(item)).length;
  async function handleReported(contact, action) {
    if (action === 'apply' && !window.confirm(`${contact.name}님 명단 정보를 받은 정보로 고칠까요? (활동 기록에 남아요)`)) return;
    setBusy(true);
    try { await apiRequest(session, `/outreach/${eventId}/reported`, { method: 'POST', body: { contact_id: contact.id, action } }); onChanged(); }
    catch (problem) { onError(problem.message); }
    finally { setBusy(false); }
  }
  async function saveAuto(patch, message) { setBusy(true); try { await onSaveCampaign({ settings: patch }, message); } finally { setBusy(false); } }
  function toggleAutoStep(step, on) {
    if (on) {
      const missing = missingTokens(Object.values(stepTemplate(ctx.campaign, step)).join('\n'), templateVars({ event: ctx.event, settings, recipient: { greeting: '담당자님' }, senderName: '' }));
      if (missing.length) { onError(`자동 발송은 문안의 빈칸을 먼저 채워야 해요: ${missing.map(key => '{{' + key + '}}').join(' ')} ('행사 정보·서명'에서 보내는 사람 등)`); return; }
      const state = states.find(item => item.step.id === step.id);
      const when = state?.status === 'overdue' ? '보낼 날이 지나서, 켜면 다음 확인(늦어도 30분 안)에 바로' : `${state?.date ? state.date.slice(5).replace('-', '/') : '보낼 날'} ${notifyTime}에`;
      if (!window.confirm(`${step.label}을 자동 발송할까요?\n${when} 그때의 추천 대상(${state?.pending || 0}명, 같은 운용사·정원 제외)에게 저장된 문안·첨부로 보내요.\n그 전까지는 언제든 끌 수 있어요.`)) return;
    }
    saveAuto({ auto_steps: on ? [...new Set([...autoSteps, step.id])] : autoSteps.filter(id => id !== step.id) }, on ? `${step.label} 자동 발송을 켰어요.` : `${step.label} 자동 발송을 껐어요.`);
  }
  async function simulate(contact, answer) {
    try { await apiRequest(session, `/outreach/${eventId}/simulate-response`, { method: 'POST', body: { contact_id: contact.id, answer, detail: answer === 'no' ? {} : answer === 'proxy' ? { name: '대리인', org: contact.org || '', title: '심사역', phone: '010-0000-0000', email: 'proxy@example.com', consent: true } : { name: contact.name, org: contact.org || '', title: contact.title || '', phone: '', email: contact.email, consent: true } } }); onChanged(); }
    catch (problem) { onError(problem.message); }
  }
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
  const rank = id => (participant.get(id)?.needs_review ? -2 : attendeeOf(participant.get(id), contactById.get(id)) ? -1 : ({ confirmed: 0, applied: 1 }[status.get(id)] ?? 2));
  const rows = people.filter(contact => (!q || [contact.org, contact.name, contact.email].join(' ').toLowerCase().includes(q))
    && (filter === 'all' || (filter === 'review' ? participant.get(contact.id)?.needs_review : filter === 'differs' ? !!attendeeOf(participant.get(contact.id), contact) : filter === 'reported' ? !!reportedOf(participant.get(contact.id)) : filter === 'replied' ? ['applied', 'confirmed'].includes(status.get(contact.id)) : filter === 'confirmed' ? status.get(contact.id) === 'confirmed' : firstRound(contact.id) === filter)))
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
    <div className="section-head"><div><h2>모집 현황</h2><p>모집 메일의 <b>[참석 가능]/[대리 참석]/[참석 어려움]</b> 버튼 응답은 여기에 바로 들어와요. 실제 참석자가 받은 분과 다르면 <b className="danger">● 실참여자 다름</b>으로 표시하고, 확정 메일은 실제 참석자에게(받은 분 참조) 보내요. 메일로 회신한 분은 상태를 직접 바꿔 주세요. 확정(또는 참여 회신)된 분의 운용사는 다음 차수 모집에서 자동으로 빠지고, 정원이 차면 남은 모집은 멈춰요.</p></div></div>
    <div className="ob-auto-row">
      <label className="ob-switch"><input type="checkbox" disabled={busy} checked={autoConfirm} onChange={event => saveAuto({ auto_confirm: event.target.checked ? 'on' : 'off' }, event.target.checked ? '회신 자동 확정을 켰어요.' : '회신 자동 확정을 껐어요.')} />
        <span><b>회신 자동 확정(선착순)</b><small>메일 속 [참석 가능]을 누른 순서대로 운용사당 1명·정원까지 확정. 같은 운용사·정원 참·운용사 없음 등 애매하면 '확인 필요'로 남겨요.</small></span></label>
      {reviewCount > 0 && <button type="button" className="pill amber ob-review-pill" onClick={() => setFilter('review')}>확인 필요 {reviewCount}명</button>}
      {differsCount > 0 && <button type="button" className="pill ob-pill-red" onClick={() => setFilter('differs')}>● 실참여자 다름 {differsCount}명</button>}
      {reportedCount > 0 && <button type="button" className="pill amber ob-review-pill" onClick={() => setFilter('reported')}>정보 수정 요청 {reportedCount}명</button>}
    </div>
    <div className={`ob-quota${recruit.full ? ' full' : ''}`}>
      <div className="ob-quota-bar" aria-hidden="true"><span style={{ width: `${Math.min(100, (recruit.confirmed / recruit.quota) * 100)}%` }} /></div>
      <b>확정 {recruit.confirmed} / {recruit.quota}명</b><span>참여 회신(확정 전) {recruit.applied}명 · 선정된 운용사 {recruit.confirmedOrgs.size}곳</span>
      {recruit.full && <strong className="ob-quota-done">정원이 다 찼어요.{confirmDue ? ' 확정 메일을 보내 주세요.' : ' 확정 메일까지 보냈어요.'}</strong>}
      {confirmDue && <button type="button" className="primary" onClick={() => onOpenStep(confirmDue.step.id)}>확정 메일 쓰기 ({confirmDue.pending}명)</button>}
    </div>
    <ol className="ob-rounds">{RECRUIT_STEPS.map(step => { const state = states.find(item => item.step.id === step.id); const r = byRound[step.id];
      return <li key={step.id} className={'is-' + (state?.status || '')}>
        <div className="ob-round-head"><b>{short(step.label)}</b><small>{step.removed_at ? '일정에서 뺌' : state?.date ? `${state.date.slice(5).replace('-', '/')} · D${step.offset}` : ''}</small></div>
        <small className="ob-round-target">{step.target}</small>
        <dl><div><dt>보냄</dt><dd>{r.sent}</dd></div><div><dt>회신</dt><dd>{r.replied}</dd></div><div><dt>확정</dt><dd>{r.confirmed}</dd></div><div><dt>불참</dt><dd>{r.declined}</dd></div></dl>
        <label className="ob-switch small"><input type="checkbox" disabled={busy || !!step.removed_at || !!state?.sentCount || state?.status === 'ended'} checked={autoSteps.includes(step.id)} onChange={event => toggleAutoStep(step, event.target.checked)} />
          <span>{autoSteps.includes(step.id) ? <b>자동 발송</b> : '자동 발송'}<small>{state?.sentCount ? '이미 보냄' : autoSteps.includes(step.id) ? (state?.status === 'full' ? '정원 참 · 안 보내요' : `${state?.date ? state.date.slice(5).replace('-', '/') : ''} ${notifyTime}에 ${state?.pending || 0}명`) : '끄면 알림만 · 직접 보내기'}</small></span></label>
        <div className="ob-round-foot">{step.removed_at ? <span className="pill">보낸 기록만 남김</span> : state?.status === 'full' ? <span className="pill">정원 참 · 안 보내도 돼요</span> : state?.sentCount ? <span className="pill green">보냄</span>
          : <button type="button" className={['today', 'overdue'].includes(state?.status) ? 'primary' : 'ghost-button'} onClick={() => onOpenStep(step.id)}>메일 쓰기{state?.pending ? ` (${state.pending}명)` : ''}</button>}</div>
      </li>; })}</ol>
    <div className="ob-row ob-filters"><input className="ob-search" placeholder="운용사·이름·이메일 검색" value={query} onChange={event => setQuery(event.target.value)} />
      <div className="tabs" role="tablist" aria-label="차수">{[['all', '전체'], ...RECRUIT_STEPS.map(step => [step.id, short(step.label).replace(' 모집', '')]), ['replied', '회신'], ['confirmed', '확정'], ['review', `확인 필요${reviewCount ? ' ' + reviewCount : ''}`], ['differs', `실참여자 다름${differsCount ? ' ' + differsCount : ''}`], ['reported', `정보 수정 요청${reportedCount ? ' ' + reportedCount : ''}`]].map(([id, label]) => <button type="button" role="tab" key={id} aria-selected={filter === id} onClick={() => setFilter(id)}>{label}</button>)}</div></div>
    {rows.length ? <div className="table-wrap"><table className="ob-table"><thead><tr><th>운용사</th><th>이름</th>{RECRUIT_STEPS.map(step => <th key={step.id}>{short(step.label).replace(' 모집', '')}</th>)}<th>응답</th><th>회신 상태</th><th>확정 메일</th>{session?.pseudoMode && <th>가상 응답</th>}</tr></thead>
      <tbody>{rows.map(contact => { const sent = got.get(contact.id) || {}; const state = status.get(contact.id) || ''; const mailed = CONFIRM_STEPS.map(id => sent[id]).find(Boolean);
        const part = participant.get(contact.id);
        return <tr key={contact.id} className={part?.needs_review ? 'ob-review' : state === 'confirmed' ? 'ob-confirmed' : ''}>
          <td>{contact.org || '—'}</td><td><b><PersonLink type="contact" id={contact.id}>{contact.name}</PersonLink></b>{contact.title && <small>{contact.title}</small>}<AttendeeLine contact={contact} participant={part} /></td>
          {RECRUIT_STEPS.map(step => <td key={step.id} className="ob-sent-cell">{sent[step.id] ? <span title={formatDateTime(sent[step.id])}>✓ <small>{formatDateTime(sent[step.id]).slice(5, 10)}</small></span> : ''}</td>)}
          <td className="ob-answer">{part?.responded_at ? <><span className={'pill ' + (part.source === 'auto' ? 'green' : '')}>{part.source === 'auto' ? '버튼 · 자동 확정' : part.source === 'button' ? '버튼 응답' : '직접 표시'}</span><small>{formatDateTime(part.responded_at).slice(5)}</small></> : part ? <small>직접 표시</small> : ''}
            {part?.response && part.response.answer !== 'no' && <small className="ob-detail">{part.response.answer === 'proxy' ? <b>대리 참석</b> : '본인 참석'}{!attendeeOf(part, contact) && part.response.phone ? ' · ' + part.response.phone : ''}{!attendeeOf(part, contact) && part.response.email && part.response.email !== String(contact.email || '').toLowerCase() ? ' · ' + part.response.email : ''}{part.response.consent_at ? ' · 개인정보 동의' : ''}</small>}
            <ReportedNote participant={part} busy={busy} onApply={() => handleReported(contact, 'apply')} onDismiss={() => handleReported(contact, 'dismiss')} />
            {part?.needs_review && <small className="ob-review-note">확인 필요 · {part.note || '담당자가 확인해 주세요'}</small>}</td>
          <td><select aria-label={contact.name + ' 회신 상태'} value={state} onChange={event => setStatus(contact, event.target.value)}><option value="">회신 없음</option>{Object.entries(PARTICIPANT_STATUS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></td>
          <td>{mailed ? <small>{formatDateTime(mailed)}</small> : state === 'confirmed' ? <span className="pill amber">보낼 차례</span> : ''}</td>
          {session?.pseudoMode && <td className="ob-sim"><button type="button" className="text-button" onClick={() => simulate(contact, 'yes')}>가능</button><button type="button" className="text-button" onClick={() => simulate(contact, 'proxy')}>대리</button><button type="button" className="text-button" onClick={() => simulate(contact, 'no')}>어려움</button></td>}
        </tr>; })}</tbody></table></div>
      : <p className="empty-state">{ctx.messages.some(message => stepById(message.step, ctx.campaign)?.kind === 'recruit') ? '조건에 맞는 분이 없어요.' : `아직 보낸 모집 메일이 없어요.${eventDate(ctx.event) ? ' 1차 모집부터 보내 주세요.' : ''}`}</p>}
  </section>;
}

'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiRequest, sendPseudoOutreachEmail, fetchPseudoOutreachInbox, fetchPseudoMailRule } from '../modules/api';
import { formatDateTime } from '../modules/format';
import { koreaDate } from '../modules/operationsDashboard';
import { koreanDay } from '../modules/irCalendar';
import {
  stepById, activeStepById, campaignSteps, campaignStages, newStage, stageTarget, tierChoices, MAX_STAGES, MAX_TIER, stepLabel, stepDday, stepDate, stepState, recipientsFor, stepTemplate, campaignSettings, templateVars, renderMail, missingTokens, mailText,
  eventDate, upcomingPresentations, splitTagged, tokenKind, TOKEN_FIELDS, tokenPanel, tokenSettingPatch, TOKEN_KIND_LABEL, parseContacts, parseContactBook, attachmentsTotal, MAX_ATTACH_BYTES, MAX_ATTACH_COUNT, TOKENS, PARTICIPANT_STATUS, DEFAULT_TEMPLATES, DEFAULT_SIGNATURE,
} from '../modules/outreach';
import { uploadOutreachFile, outreachThumb, outreachFileUrl } from '../modules/outreachFiles';
import RecruitTab from './outreach/RecruitTab';
import IrRoundEditor from './ir/IrRoundEditor';
import { PersonLink } from './people/PersonPanel';
import { PersonName } from './people/PersonName';
import { AttendeeLine, ReportedNote } from './outreach/AttendeeNote';
import { attendeeOf, reportedOf } from '../modules/outreachResponse';
import { testRecipientProblem, testRecipientAllowed, splitPseudoSend, MAX_REAL_PSEUDO_SENDS } from '../modules/pseudoTestMail';
import { sendButtonState, sendSummary } from '../modules/outreachComposer';
import { useApp } from './AppProvider';
import CcPicker from './outreach/CcPicker';
import { ccSummaryOn, ccSummaryMail } from '../modules/outreachCc';

const STATUS = {
  upcoming: ['예정', ''], today: ['오늘 보낼 날', 'amber'], overdue: ['지남 · 안 보냄', 'red'], done: ['보냄', 'green'], waiting: ['앞 단계 전', ''],
  action: ['보낼 사람 있음', 'amber'], clear: ['지금은 없음', ''], closed: ['2차로 넘어감', ''], ended: ['행사 끝', ''], full: ['정원 참 · 안 보내도 됨', ''],
};
const AUDIENCE = { investor: 'AC/VC', company: '경영체' };
const size = bytes => (bytes >= 1048576 ? (bytes / 1048576).toFixed(1) + 'MB' : Math.max(1, Math.round(bytes / 1024)) + 'KB');
const roundName = event => (event?.round_number ? `${event.round_number}회차` : (event?.title || 'IR')) + ' · ' + (eventDate(event) ? koreanDay(eventDate(event)) : '');

export default function OutreachView({ session, senderName = '', initialEvent = '', initialStep = '', initialResponse = '', onToast }) {
  const [events, setEvents] = useState(null), [eventId, setEventId] = useState(initialEvent);
  const [roundEdit, setRoundEdit] = useState(false), [roundsTick, setRoundsTick] = useState(0);
  const [data, setData] = useState(null), [loading, setLoading] = useState(false), [error, setError] = useState('');
  const [tab, setTab] = useState('steps'), [openStep, setOpenStep] = useState(initialStep);
  // 보내기가 끝나면 창을 닫고 이 페이지에 띄우는 안내('보낸 메일 보기')
  const [snack, setSnack] = useState(null);
  useEffect(() => { if (!snack) return undefined; const timer = window.setTimeout(() => setSnack(null), 9000); return () => window.clearTimeout(timer); }, [snack]);
  const today = koreaDate();
  // 로그인 토큰이 새로 바뀌어도(약 1시간마다) 쓰던 메일 창이 닫히지 않게, 세션은 ref로 읽고 회차가 바뀔 때만 새로 연다.
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const userId = session?.user?.id || '';

  useEffect(() => {
    apiRequest(sessionRef.current, '/ir-events').then(rows => {
      const list = (rows || []).filter(item => item.kind === 'presentation').sort((a, b) => a.starts_at.localeCompare(b.starts_at));
      setEvents(list);
      setEventId(current => current && list.some(item => item.id === current) ? current : (upcomingPresentations(list, today)[0] || list[list.length - 1])?.id || '');
    }).catch(problem => { setEvents([]); setError(problem.message); });
  }, [userId, roundsTick]); // eslint-disable-line react-hooks/exhaustive-deps

  const load = useCallback(async (quiet = false) => {
    if (!eventId) return;
    if (!quiet) setLoading(true);
    try { setData(await apiRequest(sessionRef.current, '/outreach/' + eventId)); setError(''); if (quiet && typeof window !== 'undefined') window.dispatchEvent(new Event('apfs-outreach-changed')); }
    catch (problem) { setError(problem.message); }
    finally { setLoading(false); }
  }, [eventId, userId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setData(current => (current?.event?.id === eventId ? current : null)); load(); }, [load, eventId]);
  // 가상 테스트 메일의 응답 화면에서 '가상 화면에 이 응답 넣어 보기'로 들어온 경우(가상 화면에서만)
  const appliedResponse = useRef(false);
  useEffect(() => {
    // 메일에서 연 새 탭은 가상 화면이 꺼져 있다: 응답을 이 탭에 맡겨 두었다가 가상 화면을 켜면 넣는다.
    const KEY = 'apfs-pending-pseudo-response';
    let pending = initialResponse;
    try { pending = pending || sessionStorage.getItem(KEY) || ''; } catch { /* storage blocked */ }
    if (!pending || appliedResponse.current) return;
    if (typeof window !== 'undefined' && initialResponse) { const url = new URL(window.location.href); url.searchParams.delete('pr'); window.history.replaceState(null, '', url.pathname + url.search); }
    if (!session?.pseudoMode) {
      try { sessionStorage.setItem(KEY, pending); } catch { /* storage blocked */ }
      if (initialResponse) onToast?.('가상 테스트 응답이에요. 위쪽에서 가상 화면(관리자)을 켜면 모집 현황에 넣어 드려요.');
      return;
    }
    if (!eventId || !data) return;
    appliedResponse.current = true;
    try { sessionStorage.removeItem(KEY); } catch { /* storage blocked */ }
    let pr = null;
    try { pr = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(pending.replace(/-/g, '+').replace(/_/g, '/')), ch => ch.charCodeAt(0)))); } catch { /* 잘못된 링크 */ }
    if (!pr?.c || !['yes', 'proxy', 'no'].includes(pr.a)) return;
    apiRequest(session, `/outreach/${eventId}/simulate-response`, { method: 'POST', body: { contact_id: pr.c, answer: pr.a, detail: { ...(pr.d || {}), consent: pr.a !== 'no' } } })
      .then(() => { setTab('recruit'); onToast?.('가상 테스트 메일에서 보낸 응답을 모집 현황에 넣었어요.'); load(true); })
      .catch(problem => setError(problem.message));
  }, [initialResponse, eventId, data, session?.pseudoMode]); // eslint-disable-line react-hooks/exhaustive-deps

  // 가상 테스트 메일을 받은 분이 다른 기기에서 누른 응답: 서버 수신함에서 받아 와 가상 모집 현황에 넣는다.
  const pseudoOn = !!session?.pseudoMode;
  useEffect(() => {
    if (!pseudoOn || typeof window === 'undefined') return undefined;
    let stop = false, running = false;
    const names = answer => ({ yes: '참석 가능', proxy: '대리 참석', no: '참석 어려움' })[answer] || answer;
    async function pull() {
      if (stop || running || document.visibilityState === 'hidden') return;
      running = true;
      try {
        const rows = await fetchPseudoOutreachInbox(sessionRef.current);
        // 이미 넣은 응답 표시는 공유 가상 데이터에 둔다(다른 관리자 화면에서도 두 번 넣지 않게)
        const seen = { ...((await apiRequest(sessionRef.current, '/outreach/inbox-seen').catch(() => null)) || {}) };
        const fresh = {};
        let changed = false;
        for (const row of rows || []) {
          if (stop || seen[row.sig] === row.responded_at) continue;
          try {
            await apiRequest(sessionRef.current, `/outreach/${row.event_id}/simulate-response`, { method: 'POST', body: { contact_id: row.contact_id, answer: row.answer, detail: { ...(row.detail || {}), consent: row.answer !== 'no' } } });
            const who = row.detail?.name ? `${row.detail.name}님` : '받는 분';
            onToast?.(`가상 테스트 메일 응답이 들어왔어요: ${row.answer === 'proxy' ? who + ' 대리 참석' : names(row.answer)}`);
            changed = true;
          } catch { /* 이 가상 화면에 없는 사람·회차는 건너뜀 */ }
          seen[row.sig] = row.responded_at; fresh[row.sig] = row.responded_at;
        }
        if (Object.keys(fresh).length) await apiRequest(sessionRef.current, '/outreach/inbox-seen', { method: 'POST', body: { seen: fresh } }).catch(() => null);
        if (changed && !stop) { setTab('recruit'); load(true); }
      } catch { /* 다음 차례에 다시 */ }
      finally { running = false; }
    }
    pull();
    const timer = window.setInterval(pull, 15000);
    window.addEventListener('focus', pull);
    return () => { stop = true; window.clearInterval(timer); window.removeEventListener('focus', pull); };
  }, [pseudoOn, userId, load]); // eslint-disable-line react-hooks/exhaustive-deps

  const ctx = data && data.event?.id === eventId ? data : null;
  const settings = ctx ? { ...campaignSettings(ctx.campaign, ctx.event), site_reply_to: ctx.site_reply_to || '' } : null;
  const states = useMemo(() => (ctx ? campaignSteps(ctx.campaign).map(step => stepState(step, ctx, today)) : []), [ctx, today]);
  const due = states.filter(state => ['today', 'overdue', 'action'].includes(state.status));

  async function saveCampaign(body, message) {
    try { const campaign = await apiRequest(session, '/outreach/' + eventId, { method: 'PUT', body }); setData(current => ({ ...current, campaign })); window.dispatchEvent(new Event('apfs-outreach-changed')); if (message) onToast?.(message); return true; }
    catch (problem) { setError(problem.message); return false; }
  }

  if (events && !events.length) return <section className="surface empty-state">IR 발표 일정이 아직 없어요. IR 캘린더에서 회차의 'IR 발표' 일정을 먼저 등록하면 안내 메일 일정이 자동으로 잡혀요.</section>;
  const step = openStep && ctx ? activeStepById(openStep, ctx.campaign) : null;
  return <div className="ob">
    <section className="surface ob-head">
      <label className="ob-event">IR 회차
        <select value={eventId} onChange={event => { setEventId(event.target.value); setOpenStep(''); }}>
          {(events || []).map(event => <option key={event.id} value={event.id}>{roundName(event)}{eventDate(event) < today ? ' (지난 회차)' : ''}</option>)}
        </select>
        {eventId && <button type="button" className="text-button" onClick={() => setRoundEdit(true)}>회차 고치기</button>}
      </label>
      {ctx && <div className="ob-facts">
        <span><b>{settings.title}</b></span>
        <span>{settings.time} · {settings.place}</span>
        <span>AC/VC 명단 {ctx.contacts.filter(item => item.active !== false).length}명 · 회차 경영체 {ctx.companies.filter(item => item.status !== '포기').length}곳</span>
      </div>}
      <p className="ob-rule">'모집 현황'에서 자동 발송을 켠 모집 단계만 보낼 날 알림 시각에 자동으로 나가요. 나머지는 보낼 날 알림을 보고 받는 사람·첨부를 확인한 뒤 직접 보냅니다.</p>
    </section>
    {error && <div className="alert error" role="alert">{error}<button type="button" onClick={() => setError('')}>닫기</button></div>}
    {snack && <div className="ob-snack" role="status"><span>✓ {snack.text}</span><button type="button" className="text-button" onClick={() => { setTab('history'); setSnack(null); }}>보낸 메일 보기</button><button type="button" className="icon-button" aria-label="안내 닫기" onClick={() => setSnack(null)}>×</button></div>}
    {ctx && due.length > 0 && <div className="ob-due" role="status"><b>지금 할 일 {due.length}건</b>{due.map(state => <button type="button" key={state.step.id} onClick={() => { setTab('steps'); setOpenStep(state.step.id); }}>{state.step.label} · {STATUS[state.status][0]}{state.status === 'action' ? ` ${state.pending}명` : ''}</button>)}</div>}
    <div className="tabs" role="tablist" aria-label="안내 메일">
      {[['steps', '발송 일정'], ['recruit', '모집 현황'], ['contacts', 'AC/VC 명단·회신'], ['companies', '경영체'], ['history', '보낸 메일'], ['settings', '행사 정보·서명']].map(([id, label]) => <button type="button" role="tab" key={id} aria-selected={tab === id} onClick={() => setTab(id)}>{label}</button>)}
    </div>
    {!ctx ? <section className="surface empty-state" role="status">{loading || !events ? '불러오는 중…' : '회차를 골라 주세요.'}</section>
      : tab === 'steps' ? <StepList ctx={ctx} states={states} onOpen={setOpenStep} onSettings={() => setTab('settings')} onSaveStages={(stages, message) => saveCampaign({ settings: { stages } }, message)} onMark={(id, on) => saveCampaign(on ? { done: { [id]: { at: new Date().toISOString(), note: '직접 완료 표시' } } } : { undone: [id] }, on ? '완료로 표시했어요.' : '완료 표시를 지웠어요.')} />
      : tab === 'recruit' ? <RecruitTab session={session} ctx={ctx} settings={settings} states={states} eventId={eventId} onChanged={() => load(true)} onError={setError} onOpenStep={setOpenStep} onSaveCampaign={saveCampaign} />
      : tab === 'contacts' ? <ContactsTab session={session} ctx={ctx} settings={settings} eventId={eventId} onChanged={() => load(true)} onError={setError} onToast={onToast} />
      : tab === 'companies' ? <CompaniesTab ctx={ctx} />
      : tab === 'history' ? <HistoryTab ctx={ctx} session={session} eventId={eventId} />
      : <SettingsTab key={(ctx.campaign?.id || '') + (ctx.campaign?.updated_at || '')} settings={settings} event={ctx.event} senderName={senderName} onSave={value => saveCampaign({ settings: value }, '행사 정보를 저장했어요.')} />}
    {ctx && step && <Composer key={eventId + step.id} session={session} ctx={ctx} step={step} settings={settings} senderName={senderName} eventId={eventId}
      onClose={() => setOpenStep('')} onSent={() => load(true)} onDone={summary => { setOpenStep(''); setTab(current => (current === 'history' ? current : 'steps')); setSnack(summary); load(true); }} onSaveSettings={patch => saveCampaign({ settings: patch })} onSaveTemplate={template => saveCampaign({ templates: { [step.id]: template } }, '이 단계 문안을 저장했어요.')} onToast={onToast} />}
    {roundEdit && <IrRoundEditor session={session} event={(events || []).find(e => e.id === eventId) || null} rounds={events || []} onSaved={() => { setRoundsTick(n => n + 1); load(true); }} onDeleted={() => { setEventId(''); setRoundsTick(n => n + 1); }} onClose={() => setRoundEdit(false)} />}
  </div>;
}

function StepList({ ctx, states, onOpen, onSettings, onMark, onSaveStages }) {
  const groups = [['investor', 'AC/VC 심사역 모집·확정'], ['company', '경영체 행사 안내']];
  const stages = campaignStages(ctx.campaign);
  const active = stages.filter(stage => !stage.removed_at), removed = stages.filter(stage => stage.removed_at);
  const [editing, setEditing] = useState(null), [removing, setRemoving] = useState(null), [busy, setBusy] = useState(false);
  const sentCount = id => ctx.messages.filter(message => message.step === id && message.status === 'sent').length;
  async function save(list, message) { setBusy(true); const ok = await onSaveStages(list, message); setBusy(false); return ok; }
  async function saveStage(stage) {
    const exists = stages.some(item => item.id === stage.id);
    const list = exists ? stages.map(item => (item.id === stage.id ? stage : item)) : [...stages, stage];
    if (await save(list, exists ? `${stage.label} 일정을 고쳤어요.` : `${stage.label}을 더했어요.`)) setEditing(null);
  }
  async function removeStage(stage) {
    const sent = sentCount(stage.id);
    if (await save(stages.filter(item => item.id !== stage.id), sent ? `${stage.label}을 일정에서 뺐어요. 보낸 기록은 남아 있어요.` : `${stage.label}을 지웠어요.`)) setRemoving(null);
  }
  const addStage = () => setEditing({ stage: newStage(ctx.campaign, ctx.messages.map(message => message.step)), fresh: true });
  return <div className="ob-steps">{groups.map(([audience, title]) => <section className="surface" key={audience}>
    <div className="ob-row ob-between"><h2>{title}</h2>{audience === 'investor' && <button type="button" className="ghost-button ob-add-stage" disabled={busy || active.length >= MAX_STAGES} onClick={addStage} title={active.length >= MAX_STAGES ? `모집 차수는 ${MAX_STAGES}개까지예요` : ''}>＋ 모집 차수 추가</button>}</div>
    <ol className="ob-timeline">{states.filter(state => state.step.audience === audience).map(state => {
      const [label, tone] = STATUS[state.status];
      const own = (state.step.dateSetting && ctx.campaign?.settings?.[state.step.dateSetting]) || state.step.date;
      const when = state.step.offset != null ? `${state.date ? koreanDay(state.date).replace(/^\d+년 /, '') : ''} · ${stepDday(state.step, ctx.event, ctx.campaign?.settings) || 'D' + state.step.offset}${own ? ' (직접 지정)' : ''}` : '회신 오는 대로';
      const recruit = state.step.kind === 'recruit';
      if (recruit && editing?.stage.id === state.step.id) return <li key={state.step.id} className="ob-step is-editing"><StageEditor stage={editing.stage} event={ctx.event} campaign={ctx.campaign} busy={busy} onCancel={() => setEditing(null)} onSave={saveStage} /></li>;
      return <li key={state.step.id} className={'ob-step is-' + state.status}>
        <div className="ob-when">{when}</div>
        <div className="ob-what"><b>{state.step.label}</b><small>{state.step.target}</small></div>
        <div className="ob-state"><span className={'pill ' + tone}>{label}</span>{state.sentCount > 0 && <small>{state.sentCount}명 보냄</small>}{state.marked && !state.sentCount && <small>직접 완료 표시</small>}</div>
        <div className="ob-actions">
          <button type="button" className={['today', 'overdue', 'action'].includes(state.status) ? 'primary' : 'ghost-button'} onClick={() => onOpen(state.step.id)}>메일 쓰기{state.pending ? ` (${state.pending}명)` : ''}</button>
          {state.step.offset != null && !state.sentCount && state.status !== 'ended' && <button type="button" className="text-button" onClick={() => onMark(state.step.id, !state.marked)}>{state.marked ? '완료 표시 지우기' : '보내지 않고 완료'}</button>}
          {state.step.dateSetting && state.status !== 'ended' && <button type="button" className="text-button" onClick={onSettings}>보낼 날 바꾸기</button>}
          {recruit && <button type="button" className="text-button" disabled={busy} onClick={() => setEditing({ stage: stages.find(item => item.id === state.step.id) })}>날짜·대상 고치기</button>}
          {recruit && <button type="button" className="text-button danger" disabled={busy} onClick={() => setRemoving(stages.find(item => item.id === state.step.id))}>지우기</button>}
        </div>
      </li>;
    })}
    {audience === 'investor' && editing?.fresh && <li className="ob-step is-editing"><StageEditor stage={editing.stage} event={ctx.event} campaign={ctx.campaign} busy={busy} fresh onCancel={() => setEditing(null)} onSave={saveStage} /></li>}
    </ol>
    {audience === 'investor' && removed.length > 0 && <p className="fine-print ob-removed">일정에서 뺀 차수(보낸 기록은 '보낸 메일'에 남아 있어요): {removed.map(stage => <span key={stage.id}>{stage.label} · {sentCount(stage.id)}명 보냄 <button type="button" className="text-button" disabled={busy || active.length >= MAX_STAGES} onClick={() => { const { removed_at, ...back } = stage; save(stages.map(item => (item.id === stage.id ? back : item)), `${stage.label}을 다시 일정에 넣었어요.`); }}>다시 넣기</button></span>)}</p>}
  </section>)}
  <p className="fine-print">모집 차수의 보낼 날(D-n)은 행사일({koreanDay(eventDate(ctx.event))}) 기준이고, 차수마다 날짜·대상을 고치거나 더하고 지울 수 있어요(새 회차는 이 차수 구조를 이어받아요). 확정 안내는 앞쪽(2차까지) 모집 뒤 1차, 나머지 모집 뒤 2차로 차수 순서를 따라가요. 경영체 행사 안내 메일은 이번 회차 IR 발표에 선정된 경영체(포기 제외)께만 가고, 기본 D-10이며 '행사 정보·서명' 탭에서 보낼 날을 바꿀 수 있어요. 확정이 정원(기본 10명)에 차면 남은 모집은 멈추고 확정 메일 알림이 바로 떠요.</p>
  {removing && <StageRemoveDialog stage={removing} sent={sentCount(removing.id)} last={active.length <= 1} auto={(ctx.campaign?.settings?.auto_steps || []).includes(removing.id)} busy={busy} onCancel={() => setRemoving(null)} onConfirm={() => removeStage(removing)} />}
  </div>;
}

// 모집 차수 하나 고치기/더하기: 이름, 보낼 날(D-n 또는 날짜), 대상(몇 차 대상까지 · 명단 전체), 미회신 다시 보내기
function StageEditor({ stage, event, campaign, busy, fresh, onCancel, onSave }) {
  const date = eventDate(event);
  const [form, setForm] = useState({ label: stage.label, mode: stage.date ? 'date' : 'offset', days: String(-stage.offset), date: stage.date || (date ? stepDate({ offset: stage.offset }, event) : ''), upTo: String(stage.upTo || 0), resend: !!stage.resend });
  const [problem, setProblem] = useState('');
  const top = Math.max(tierChoices(campaign).length, stage.upTo || 0, Number(String(stage.label).match(/(\d+)\s*차/)?.[1]) || 0);
  const tiers = Array.from({ length: Math.min(MAX_TIER, Math.max(1, top)) }, (_, index) => index + 1);
  function submit(event) {
    event.preventDefault(); setProblem('');
    let offset, chosen = '';
    if (form.mode === 'date') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(form.date)) { setProblem('보낼 날짜를 골라 주세요.'); return; }
      if (date && form.date > date) { setProblem('보낼 날은 행사일 이전이어야 해요.'); return; }
      offset = date ? Math.round((Date.parse(form.date) - Date.parse(date)) / 86400000) : -Number(form.days || 0);
      chosen = form.date;
    } else offset = -Math.round(Number(form.days));
    if (!Number.isInteger(offset) || offset > 0 || offset < -180) { setProblem('보낼 날은 행사 0~180일 전으로 정해 주세요.'); return; }
    onSave({ ...stage, label: form.label.trim() || stage.label, offset, date: chosen, upTo: Number(form.upTo) || 0, resend: form.resend });
  }
  return <form className="ob-stage-form" onSubmit={submit} aria-label={(fresh ? '새 모집 차수 ' : '') + stage.label + ' 고치기'}>
    <div className="ob-stage-grid">
      <label>이름<input value={form.label} maxLength={40} onChange={event => setForm({ ...form, label: event.target.value })} /></label>
      <fieldset><legend>보낼 날</legend>
        <label className="ob-check"><input type="radio" name={'mode-' + stage.id} checked={form.mode === 'offset'} onChange={() => setForm({ ...form, mode: 'offset' })} />행사
          <input type="number" min={0} max={180} className="ob-days" aria-label="행사 며칠 전" value={form.days} disabled={form.mode !== 'offset'} onChange={event => setForm({ ...form, days: event.target.value })} />일 전 (D-{form.days || 0})</label>
        <label className="ob-check"><input type="radio" name={'mode-' + stage.id} checked={form.mode === 'date'} onChange={() => setForm({ ...form, mode: 'date' })} />날짜로
          <input type="date" aria-label="보낼 날짜" value={form.date} max={date || undefined} disabled={form.mode !== 'date'} onChange={event => setForm({ ...form, date: event.target.value })} /></label>
      </fieldset>
      <label>받는 대상<select value={form.upTo} onChange={event => setForm({ ...form, upTo: event.target.value })}>
        {tiers.map(n => <option key={n} value={n}>{stageTarget({ upTo: n })}</option>)}
        <option value="0">AC/VC 명단 전체</option></select></label>
      <label className="ob-check"><input type="checkbox" checked={form.resend} onChange={event => setForm({ ...form, resend: event.target.checked })} />앞 차수에서 받았지만 아직 회신 없는 분께도 다시 보내기</label>
    </div>
    <p className="fine-print">'n차 대상까지'는 명단의 안내 차수가 n차 이하인 분(차수가 비어 있으면 최근 참여·참여 연도로)이에요. 같은 운용사에서 회신·확정한 분이 있거나 정원이 차면 자동으로 빠져요.</p>
    {problem && <p className="field-error" role="alert">{problem}</p>}
    <div className="ob-row"><button type="submit" className="primary" disabled={busy}>{busy ? '저장 중…' : fresh ? '이 차수 더하기' : '저장'}</button><button type="button" onClick={onCancel} disabled={busy}>취소</button></div>
  </form>;
}

// 모집 차수 지우기 확인: 보낸 메일이 있으면 기록은 남기고 일정에서만 뺀다.
function StageRemoveDialog({ stage, sent, last, auto, busy, onCancel, onConfirm }) {
  useEffect(() => { const esc = event => { if (event.key === 'Escape' && !busy) onCancel(); }; window.addEventListener('keydown', esc); return () => window.removeEventListener('keydown', esc); }, [busy, onCancel]);
  return <div className="modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !busy) onCancel(); }}>
    <div className="edit-modal ob-remove" role="alertdialog" aria-modal="true" aria-labelledby="ob-remove-title" aria-describedby="ob-remove-desc">
      <h2 id="ob-remove-title">{stage.label}을 지울까요?</h2>
      <div id="ob-remove-desc">
        {last ? <p className="field-error">모집 차수는 하나 이상 있어야 해서 지울 수 없어요. 날짜·대상을 고쳐 주세요.</p>
          : sent ? <p>이 차수로 이미 <b>{sent}명</b>에게 메일을 보냈어요. 보낸 기록은 '보낸 메일'과 모집 현황에 그대로 남고, <b>발송 일정·알림·자동 발송에서만 빠져요</b>. 나중에 '다시 넣기'로 되돌릴 수 있어요.</p>
          : <p>아직 이 차수로 보낸 메일이 없어요. 발송 일정에서 바로 지워져요.</p>}
        {!last && auto && <p className="field-error">이 차수에 켜 둔 자동 발송도 꺼져요.</p>}
        {!last && <p className="fine-print">확정 안내(1차·2차)는 남은 차수 순서에 맞춰 다시 계산돼요.</p>}
      </div>
      <div className="modal-actions"><button type="button" onClick={onCancel} disabled={busy}>취소</button>{!last && <button type="button" className="danger-button" disabled={busy} onClick={onConfirm}>{busy ? '지우는 중…' : sent ? '일정에서 빼기' : '지우기'}</button>}</div>
    </div>
  </div>;
}

function Composer({ session, ctx, step, settings: savedSettings, senderName, eventId, onClose, onSent, onDone, onSaveSettings, onSaveTemplate, onToast }) {
  // 창에서 고치는 중인 행사 정보 값(저장 전에도 미리보기에 바로 반영)
  const [draft, setDraft] = useState({}), [saveState, setSaveState] = useState({});
  const settings = useMemo(() => ({ ...savedSettings, ...draft }), [savedSettings, draft]);
  const base = stepTemplate(ctx.campaign, step);
  const [subject, setSubject] = useState(base.subject), [body, setBody] = useState(base.body);
  const [common, setCommon] = useState(base.attachments);
  const candidates = useMemo(() => recipientsFor(step, ctx), [step, ctx]);
  const [picked, setPicked] = useState(() => new Set(candidates.filter(item => item.selected).map(item => item.key)));
  const [personal, setPersonal] = useState({});
  const [previewKey, setPreviewKey] = useState(() => candidates.find(item => item.selected)?.key || candidates[0]?.key || '');
  const [busy, setBusy] = useState(''), [problem, setProblem] = useState(''), [confirm, setConfirm] = useState(false), [progress, setProgress] = useState(null), [query, setQuery] = useState('');
  // 가상 화면 테스트 메일: 기본은 로그인한 내 계정 주소. 허용 규칙(내 주소·회사 도메인·등록 주소)은 서버에서 받아 온다.
  const ownEmail = String(session?.user?.email || '').trim().toLowerCase();
  const [testTo, setTestTo] = useState(ownEmail.endsWith('.local') ? '' : ownEmail), [testNote, setTestNote] = useState('');
  const [mailRule, setMailRule] = useState(null);
  useEffect(() => {
    if (!session?.pseudoMode || !session?.access_token) return;
    fetchPseudoMailRule(session).then(out => { setMailRule({ ownEmail: out?.own || ownEmail, domain: out?.domain, configured: out?.configured || [] }); if (!testTo && out?.own) setTestTo(out.own); }).catch(() => setMailRule({ ownEmail, configured: [] }));
  }, [session?.pseudoMode]); // eslint-disable-line react-hooks/exhaustive-deps
  const rule = mailRule || { ownEmail, configured: [] };
  // 참조(CC) — 관리자: 회차 설정에 저장(다음 보내기·자동 발송·새 회차가 이어받음). 관리자 주소는 서버가 id로 다시 읽는다.
  const [ccAdmins, setCcAdmins] = useState(null);
  const [cc, setCc] = useState(() => ({ cc_admins: savedSettings.cc_admins || [], cc_extra: savedSettings.cc_extra || [], cc_summary: savedSettings.cc_summary || 'auto' }));
  useEffect(() => { apiRequest(session, '/outreach-cc-admins').then(list => setCcAdmins(Array.isArray(list) ? list : [])).catch(() => setCcAdmins([])); }, [session?.pseudoMode]); // eslint-disable-line react-hooks/exhaustive-deps
  async function changeCc(next) { setCc(next); const ok = await onSaveSettings(next); if (!ok) setProblem('참조 설정을 저장하지 못했어요. 다시 골라 주세요.'); }
  const ccEmails = [...(ccAdmins || []).filter(item => cc.cc_admins.includes(item.id)).map(item => item.email), ...cc.cc_extra];
  const ccCount = cc.cc_admins.length + cc.cc_extra.length;
  // 지난 보내기에서 실패한 분(다시 보내기 버튼)
  const [failedKeys, setFailedKeys] = useState([]);
  const bodyRef = useRef(null), panelRef = useRef(null), timers = useRef({});
  const dirty = subject !== base.subject || body !== base.body || JSON.stringify(common) !== JSON.stringify(base.attachments);
  const chosen = candidates.filter(item => picked.has(item.key));
  const preview = candidates.find(item => item.key === previewKey) || chosen[0] || null;
  const varsFor = recipient => templateVars({ event: ctx.event, settings, recipient, senderName });
  const mailFor = recipient => renderMail({ subject, body }, varsFor(recipient));
  // 미리보기: 빈칸은 '[미입력: 줌링크]'로 보여 보내기 전에 눈에 띄게(빈칸이 있으면 보내기 버튼은 막힌다)
  const previewFor = recipient => renderMail({ subject, body }, varsFor(recipient), { mark: true, tag: true });
  const filesFor = recipient => [...common, ...(personal[recipient.key] || [])];
  const missing = preview ? missingTokens(subject + '\n' + body, varsFor(preview)) : [];
  // 값 패널: 받는 사람이 없으면 받는 분 칸 없이 행사 값만 계산한다.
  const panel = tokenPanel({ subject, body, vars: varsFor(preview) });
  const oversize = chosen.filter(item => attachmentsTotal(filesFor(item)) > MAX_ATTACH_BYTES || filesFor(item).length > MAX_ATTACH_COUNT);
  // 모집 메일: 응답 버튼 자리(받는 분마다 전용 링크). 문안에 {{응답버튼}}이 없으면 맨 아래에 들어간다.
  const BUTTONS_MARK = '▶ [참석 가능]  [대리 참석]  [참석 어려움]  ← 받는 분 전용 응답 버튼';
  const withButtons = text => (step.kind !== 'recruit' ? text.replace(BUTTONS_MARK, '').trim() : text.includes(BUTTONS_MARK) ? text : text + '\n\n' + BUTTONS_MARK);
  const visible = candidates.filter(item => !query || (item.name + item.org + item.email).toLowerCase().includes(query.toLowerCase()));

  useEffect(() => { const esc = event => { if (event.key === 'Escape' && !busy && !progress?.running) onClose(); }; window.addEventListener('keydown', esc); return () => window.removeEventListener('keydown', esc); }, [busy, progress, onClose]);

  const draftRef = useRef(draft); draftRef.current = draft;
  const saveRef = useRef(onSaveSettings); saveRef.current = onSaveSettings;
  // 창을 닫을 때 아직 저장 안 된 값은 바로 저장한다.
  useEffect(() => () => { for (const [key, timer] of Object.entries(timers.current)) { window.clearTimeout(timer); if (key in draftRef.current) saveRef.current(tokenSettingPatch(key, draftRef.current[key])); } }, []);
  // 값 하나 저장: 입력을 멈추고 0.8초 뒤(또는 칸을 벗어날 때) 행사 정보·서명 탭과 같은 곳에 저장한다.
  async function saveValue(key, value) {
    window.clearTimeout(timers.current[key]); delete timers.current[key];
    setSaveState(current => ({ ...current, [key]: 'saving' }));
    const ok = await onSaveSettings(tokenSettingPatch(key, value));
    setSaveState(current => ({ ...current, [key]: ok ? 'saved' : 'error' }));
    if (ok) setDraft(current => { if (current[key] !== value) return current; const next = { ...current }; delete next[key]; return next; });
  }
  function editValue(key, value) {
    setDraft(current => ({ ...current, [key]: value }));
    setSaveState(current => ({ ...current, [key]: 'dirty' }));
    window.clearTimeout(timers.current[key]);
    timers.current[key] = window.setTimeout(() => saveValue(key, value), 800);
  }
  function flushValue(key) { if (timers.current[key]) saveValue(key, settings[key] ?? ''); }
  function focusValue(token) {
    const row = panelRef.current?.querySelector(`[data-token~="${token}"]`);
    if (!row) return;
    row.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    row.classList.remove('flash'); void row.offsetWidth; row.classList.add('flash');
  }
  function insertToken(token) {
    window.setTimeout(() => focusValue(token), 60);
    const el = bodyRef.current, text = `{{${token}}}`;
    if (!el) { setBody(body + text); return; }
    const start = el.selectionStart ?? body.length, end = el.selectionEnd ?? body.length;
    setBody(body.slice(0, start) + text + body.slice(end));
    requestAnimationFrame(() => { el.focus(); el.selectionStart = el.selectionEnd = start + text.length; });
  }
  async function upload(fileList, key) {
    const files = [...(fileList || [])];
    if (!files.length || !ctx.campaign) return;
    setBusy('upload'); setProblem('');
    try {
      const out = [];
      for (const file of files) out.push(await uploadOutreachFile(session, ctx.campaign.id, file));
      if (key) setPersonal(current => ({ ...current, [key]: [...(current[key] || []), ...out] }));
      else setCommon(current => [...current, ...out.map(item => ({ ...item, inline: /^image\//.test(item.type) }))]); // 그림은 올린 순서대로 본문 {{이미지}} 자리에(식순·지도 등 여러 장)
    } catch (error) { setProblem(error.message); }
    finally { setBusy(''); }
  }
  async function openFile(file) {
    if (session?.pseudoMode) {
      if (!file.uploaded) { setProblem('예전 가상 화면에서 이름만 저장된 첨부예요. 빼고 다시 추가하면 열어 보고 메일에도 같이 보낼 수 있어요.'); return; }
      const url = await outreachFileUrl(session, file); if (url) window.open(url, '_blank', 'noopener'); else setProblem('첨부 파일을 열지 못했어요.'); return;
    }
    try { const out = await apiRequest(session, `/outreach/${eventId}/file?path=${encodeURIComponent(file.path)}`); if (out?.url) window.open(out.url, '_blank', 'noopener'); }
    catch (error) { setProblem(error.message); }
  }
  // 가상 화면 테스트 메일 한 통(모집 메일이면 받는 분 전용 응답 버튼 포함)을 허용된 주소로 실제 발송
  function pseudoMailBody(item, to) {
    const contact = ctx.contacts.find(row => row.id === item.id) || {};
    const mail = mailFor(item);
    return { recipient: to, subject: mail.subject, body: mail.body, recruit: step.kind === 'recruit' && item.kind === 'investor',
      contact: { id: item.id, name: contact.name || item.name, org: contact.org || item.org, title: contact.title || '', email: item.email, phone: contact.phone || '' },
      event: { id: ctx.event.id, round_number: ctx.event.round_number, starts_at: ctx.event.starts_at }, settings,
      attachments: filesFor(item).map(file => ({ path: file.path, name: file.name, type: file.type, inline: !!file.inline })) };
  }
  async function send() {
    setConfirm(false); setProblem('');
    const pseudo = !!session?.pseudoMode;
    // 가상 화면: 허용된 테스트 주소(내 계정·회사 도메인·등록 주소)인 분은 실제로(한 번에 최대 MAX_REAL_PSEUDO_SENDS통), 나머지는 기록만
    const split = pseudo ? splitPseudoSend(chosen, rule) : { real: chosen, simulated: [] };
    const realKeys = new Set(split.real.map(item => item.key));
    const list = chosen.map(item => ({ item, state: 'wait', message: '', real: pseudo && realKeys.has(item.key) }));
    // 참조: 메일마다(cc_per_mail) 또는 다 보낸 뒤 요약 1통
    const summaryMode = ccCount > 0 && ccSummaryOn(cc.cc_summary, chosen.length);
    const ccBody = ccCount ? { cc_per_mail: !summaryMode, cc_admin_ids: cc.cc_admins, cc_extra: cc.cc_extra } : {};
    setProgress({ running: true, list });
    for (const row of list) {
      row.state = 'sending'; setProgress({ running: true, list: [...list] });
      const mail = mailFor(row.item);
      try {
        let delivered = null;
        if (row.real) delivered = await sendPseudoOutreachEmail(session, { ...pseudoMailBody(row.item, row.item.email), ...(ccCount && !summaryMode ? { cc: [row.item.cc, ...ccEmails].filter(Boolean) } : {}) });
        const out = await apiRequest(session, `/outreach/${eventId}/send`, { method: 'POST', includeMeta: true, body: { step: step.id, recipient_key: row.item.key, subject: mail.subject, body: mail.body, attachments: filesFor(row.item), again: row.item.sentThisStep, ...ccBody, ...(delivered ? { delivered: true, provider_email_id: delivered.provider_email_id, delivered_cc: delivered.cc_real || [], actor_name: senderName || undefined } : {}) } });
        row.state = 'sent'; row.id = (out?.data || out)?.id; row.cc = (out?.data || out)?.cc || '';
        row.message = delivered ? '실제 테스트 메일 보냄' + (delivered.buttons ? ' (응답 버튼 포함)' : '') + (delivered.attachments ? ` · 첨부 ${delivered.attachments}개` : '') + (delivered.cc_real?.length ? ` · 참조 ${delivered.cc_real.length}명 실제` : '') + (delivered.cc_simulated?.length ? ` · 참조 ${delivered.cc_simulated.length}명 가상 처리` : '') : pseudo ? '가상 기록만' : out?.warning || '';
      } catch (error) { row.state = 'failed'; row.message = error.message; }
      setProgress({ running: true, list: [...list] });
    }
    if (dirty) await onSaveTemplate({ subject, body, attachments: common });
    const summary = sendSummary({ label: step.label, rows: list, pseudo });
    if (pseudo && split.overCap) summary.text += ` · ${split.overCap}명은 한 번에 ${MAX_REAL_PSEUDO_SENDS}통 제한으로 가상 기록만`;
    if (summaryMode) summary.text += ' · ' + await sendCcSummary(list, pseudo);
    if (summary.close) { setProgress(null); onDone?.(summary); return; }
    // 실패가 있으면 창을 그대로 두고 결과를 위에 보여 준다. 실패한 분만 골라 둔다.
    const failed = list.filter(row => row.state === 'failed').map(row => row.item.key);
    setProgress({ running: false, list, summary });
    setFailedKeys(failed);
    setPicked(new Set(failed));
    onSent();
  }

  // 참조 대신 요약 1통. 실제: 서버가 발송 기록을 읽어 관리자에게. 가상: 허용된 테스트 주소만 실제로, 나머지는 가상 처리.
  async function sendCcSummary(list, pseudo) {
    try {
      if (pseudo) {
        const real = ccEmails.filter(email => testRecipientAllowed(email, rule));
        if (!real.length) return `요약 메일 ${ccEmails.length}명은 가상 처리`;
        const round = ctx.event.round_number ? ctx.event.round_number + '회차' : '';
        const mail = ccSummaryMail({ round, stepLabel: step.label, actor: senderName, pseudo: true, rows: list.map(row => ({ name: row.item.name, recipient: row.item.email, subject: mailFor(row.item).subject, status: row.state === 'sent' ? (row.real ? 'sent' : 'simulated') : 'failed', error: row.state === 'failed' ? row.message : '' })) });
        const out = await sendPseudoOutreachEmail(session, { recipient: real[0], cc: real.slice(1), subject: mail.subject, body: mail.text });
        return `요약 메일 ${1 + (out.cc_real?.length || 0)}명에게 보냄${ccEmails.length > real.length ? ` · ${ccEmails.length - real.length}명 가상 처리` : ''}`;
      }
      const ids = list.filter(row => row.id).map(row => row.id);
      const out = await apiRequest(session, `/outreach/${eventId}/send-summary`, { method: 'POST', body: { step: step.id, ids, names: list.filter(row => row.id).map(row => ({ id: row.id, name: row.item.name })), failures: list.filter(row => !row.id && row.state === 'failed').map(row => ({ name: row.item.name, recipient: row.item.email, error: row.message })), cc_admin_ids: cc.cc_admins, cc_extra: cc.cc_extra } });
      return `요약 메일 ${out?.to?.length || ccCount}명에게 보냄`;
    } catch (error) { return `요약 메일 실패: ${error.message}`; }
  }
  const ccSummaryNow = ccCount > 0 && ccSummaryOn(cc.cc_summary, chosen.length);
  const ccLabel = !ccCount ? '' : ccSummaryNow ? `참조 ${ccCount}명 · 요약 1통` : `참조 ${ccCount}명 · 메일마다`;
  const previewMail = preview ? previewFor(preview) : null;
  // 가상 화면: 미리보기 중인 분께 갈 메일을 테스트 주소로 실제로 받아 보기(모집 메일이면 응답 버튼까지)
  const testProblem = !preview ? '미리볼 받는 분을 골라 주세요.' : missing.length ? `빈 칸 ${missing.length}개(${missing.join(', ')})를 채워야 보낼 수 있어요.` : testRecipientProblem(testTo, rule);
  async function sendTest() {
    if (!preview || !previewMail || testProblem) return;
    setBusy('test'); setProblem(''); setTestNote('');
    try {
      const out = await sendPseudoOutreachEmail(session, pseudoMailBody(preview, testTo));
      setTestNote(`${out.recipient}로 보냈어요${out.buttons ? (out.inbox ? ' (응답 버튼 포함 · 누르면 이 가상 화면 모집 현황에 들어와요)' : ' (응답 버튼 포함 · 눌러도 실제 기록은 안 돼요)') : ''}. 첨부·본문 그림은 테스트 메일에서 빠져요.`);
    } catch (error) { setProblem(error.message); }
    finally { setBusy(''); }
  }
  const pseudoSplit = session?.pseudoMode ? splitPseudoSend(chosen, rule) : null;
  const button = sendButtonState({ selected: chosen.length, running: !!progress?.running, done: (progress?.list || []).filter(row => ['sent', 'failed'].includes(row.state)).length, total: (progress?.list || []).length,
    retry: failedKeys.length && failedKeys.length === chosen.length && chosen.every(item => failedKeys.includes(item.key)) ? failedKeys.length : 0, missing: missing.length, oversize: oversize.length, busy: !!busy });
  return <div className="modal-backdrop ob-composer-back" role="presentation">
    <div className="ob-composer" role="dialog" aria-modal="true" aria-labelledby="ob-composer-title">
      <div className="ob-composer-head">
        <div><span className="eyebrow">{AUDIENCE[step.audience]} · {step.target}</span><h2 id="ob-composer-title">{step.label}</h2></div>
        <button type="button" className="icon-button" aria-label="닫기" disabled={progress?.running} onClick={onClose}>×</button>
      </div>
      <div className="ob-composer-body">
        <section className="ob-col">
          <h3>문안</h3>
          <label className="ob-field">제목<input value={subject} maxLength={300} onChange={event => setSubject(event.target.value)} /></label>
          <label className="ob-field">본문<textarea ref={bodyRef} rows={16} value={body} onChange={event => setBody(event.target.value)} /></label>
          <div className="ob-tokens" aria-label="자동으로 채워지는 칸">{TOKENS.map(token => <button type="button" key={token} onClick={() => insertToken(token)}>{token}</button>)}</div>
          <p className="fine-print">{'{{받는분}}'} 같은 칸은 받는 사람마다 자동으로 채워져요. {'{{이미지}}'} 자리에 '본문에 넣기'를 켠 이미지(포스터 등)가 들어가요. 칸 이름을 누르면 본문에 넣고, 아래 값 칸으로 이동해요.</p>
          <TokenValues panel={panel} settings={settings} saveState={saveState} panelRef={panelRef} onEdit={editValue} onFlush={flushValue} />
          <div className="ob-row">
            <button type="button" className="ghost-button" disabled={!dirty || !!busy} onClick={async () => { setBusy('save'); await onSaveTemplate({ subject, body, attachments: common }); setBusy(''); }}>이 문안·공통 첨부 저장</button>
            <button type="button" className="text-button" onClick={() => { setSubject(DEFAULT_TEMPLATES[step.template].subject); setBody(DEFAULT_TEMPLATES[step.template].body); }}>기본 문안으로</button>
          </div>
          <h3>공통 첨부 <small>선택한 모든 분께</small></h3>
          <FileList session={session} files={common} onOpen={openFile} onRemove={index => setCommon(common.filter((_, i) => i !== index))} onInline={index => setCommon(common.map((file, i) => (i === index ? { ...file, inline: !file.inline } : file)))} />
          <label className="ob-upload">＋ 파일 추가<input type="file" multiple hidden disabled={!!busy} onChange={event => { upload(event.target.files); event.target.value = ''; }} /></label>
        </section>
        <section className="ob-col">
          <CcPicker admins={ccAdmins} ids={cc.cc_admins} extra={cc.cc_extra} mode={cc.cc_summary} ownEmail={ownEmail} recipients={chosen.length} pseudo={!!session?.pseudoMode} allowed={email => testRecipientAllowed(email, rule)} disabled={!!progress?.running} onChange={changeCc} />
          <div className="ob-row ob-between"><h3>받는 사람 <small>{chosen.length}/{candidates.length}명 선택</small></h3>
            <span><button type="button" className="text-button" onClick={() => setPicked(new Set(candidates.filter(item => item.email).map(item => item.key)))}>모두</button><button type="button" className="text-button" onClick={() => setPicked(new Set(candidates.filter(item => item.selected).map(item => item.key)))}>추천만</button><button type="button" className="text-button" onClick={() => setPicked(new Set())}>비우기</button></span></div>
          {candidates.length > 8 && <input className="ob-search" placeholder="이름·기관·이메일 검색" value={query} onChange={event => setQuery(event.target.value)} />}
          {!candidates.length && <p className="empty-state">{step.audience === 'investor' ? 'AC/VC 명단이 비어 있어요. "AC/VC 명단·회신" 탭에서 엑셀 명단을 붙여 넣어 주세요.' : `${ctx.event.round_number || ''}회차로 지정된 경영체가 없어요. IR 캘린더에서 경영체의 회차를 지정해 주세요.`}</p>}
          <ul className="ob-recipients">{visible.map(item => <li key={item.key} className={(picked.has(item.key) ? 'on ' : '') + (previewKey === item.key ? 'previewing' : '')}>
            <label><input type="checkbox" checked={picked.has(item.key)} disabled={!item.email} onChange={() => setPicked(current => { const next = new Set(current); if (next.has(item.key)) next.delete(item.key); else next.add(item.key); return next; })} />
              <span><b>{String(item.key).startsWith('contact:') ? <PersonLink type="contact" id={String(item.key).slice(8)}>{item.name}</PersonLink> : item.name}</b>{item.org && <em>{item.org}</em>}<small>{item.email || '이메일 없음'}{item.toAttendee && <span className="ob-to-attendee">→ 실참여자에게</span>}{item.cc ? ` · 참조(CC) ${item.recipientName ? item.recipientName + ' ' : ''}${item.cc}` : ''}</small>
              {item.attendee && <AttendeeLine contact={ctx.contacts.find(row => row.id === item.id)} attendee={item.attendee} />}</span></label>
            <div className="ob-badges">{item.selected && <span className="pill green">추천</span>}{item.sentThisStep && <span className="pill amber">이 단계 받음</span>}{item.badges.map(badge => <span className={'pill' + (badge.startsWith('실참여자 다름') ? ' ob-pill-red' : badge === '정보 수정 요청' ? ' amber' : '')} key={badge}>{badge.startsWith('실참여자 다름') ? '● ' + badge : badge}</span>)}</div>
            <div className="ob-row">
              <button type="button" className="text-button" onClick={() => setPreviewKey(item.key)}>미리보기</button>
              <label className="text-button ob-upload-small">＋ 이분께만 첨부<input type="file" multiple hidden disabled={!!busy} onChange={event => { upload(event.target.files, item.key); event.target.value = ''; }} /></label>
            </div>
            {(personal[item.key] || []).length > 0 && <FileList session={session} small files={personal[item.key]} onOpen={openFile} onRemove={index => setPersonal(current => ({ ...current, [item.key]: current[item.key].filter((_, i) => i !== index) }))} />}
          </li>)}</ul>
        </section>
        <section className="ob-col ob-preview">
          <h3>미리보기 {preview && <small>{preview.name}</small>}</h3>
          {previewMail ? <div className="ob-mail">
            <p className="ob-mail-to">받는 사람: {preview.email || '이메일 없음'}{(preview.cc || (ccCount && !ccSummaryNow)) ? ` · 참조(CC): ${[preview.cc, ...(ccSummaryNow ? [] : ccEmails)].filter(Boolean).join(', ')}` : ''}</p>
            <p className="ob-mail-subject"><Tagged text={previewMail.subject} /></p>
            {(() => {
              const inline = filesFor(preview).filter(file => file.inline && /^image\//.test(file.type));
              const text = withButtons(mailText(previewMail.body.replace(/^[ \t]*\{\{\s*이미지\s*\}\}[ \t]*$/m, IMG_MARK).replace(/^[ \t]*\{\{\s*응답버튼\s*\}\}[ \t]*$/m, BUTTONS_MARK)));
              const [before, ...rest] = text.split(IMG_MARK), after = rest.join('');
              const images = inline.map(file => <PreviewImage key={file.path} session={session} file={file} />);
              return <>{<pre><Tagged text={before} /></pre>}{rest.length ? images : null}{after.trim() && <pre><Tagged text={after} /></pre>}{!rest.length && images}</>;
            })()}
            <PreviewAttachments session={session} files={filesFor(preview).filter(file => !(file.inline && /^image\//.test(file.type)))} onOpen={openFile} />
          </div> : <p className="empty-state">받는 사람을 고르면 실제로 갈 메일이 보여요.</p>}
          {missing.length > 0 && <p className="field-error" role="alert">비어 있는 칸: {missing.join(', ')} — 왼쪽 '이 메일에 들어가는 값'에서 바로 채울 수 있어요.</p>}
          {session?.pseudoMode && previewMail && <div className="ob-testmail"><b>테스트 메일로 받아 보기</b><p className="fine-print">미리보기 중인 {preview.name}님께 갈 메일을 아래 테스트 주소로 실제로 보내요(허용된 주소만).</p>
            <div className="ob-row"><input type="email" aria-label="테스트 받는 주소" placeholder="내 계정 주소 또는 @intw.co.kr 주소" value={testTo} onChange={event => setTestTo(event.target.value)} /><button type="button" className="ghost-button" disabled={!!busy || !!testProblem} aria-describedby="ob-test-why" onClick={sendTest}>{busy === 'test' ? '보내는 중…' : '테스트 발송'}</button></div>
            {testProblem ? <p className="field-error ob-why" id="ob-test-why" role="status">{testProblem}</p> : <p className="fine-print" id="ob-test-why">보낼 수 있는 주소: 내 계정 주소{rule.ownEmail ? `(${rule.ownEmail})` : ''}, @{rule.domain || 'intw.co.kr'} 주소{rule.configured?.length ? `, 등록된 테스트 주소 ${rule.configured.length}개` : ''}</p>}
            {testNote && <p className="fine-print" role="status">{testNote}</p>}</div>}
        </section>
      </div>
      {problem && <p className="field-error ob-problem" role="alert">{problem}</p>}
      {progress && <div className={'ob-progress' + (progress.summary?.failed ? ' has-failed' : '')} role="status">
        <b>{progress.running ? `보내는 중… ${progress.list.filter(row => ['sent', 'failed'].includes(row.state)).length}/${progress.list.length}` : `보내기 결과: 성공 ${progress.summary?.sent || 0} · 실패 ${progress.summary?.failed || 0}`}</b>
        {!progress.running && progress.summary?.failed > 0 && <span className="fine-print"> 실패한 분만 골라 두었어요. 아래 '실패한 {progress.summary.failed}명 다시 보내기'를 누르거나 창을 닫으세요.</span>}
        <ul>{progress.list.map(row => <li key={row.item.key} className={row.state}>{String(row.item.key).startsWith('contact:') ? <PersonLink type="contact" id={String(row.item.key).slice(8)}>{row.item.name}</PersonLink> : row.item.name} <small>{row.item.email}</small> — {row.state === 'sent' ? '보냄' + (row.message ? ' · ' + row.message : '') : row.state === 'failed' ? '실패: ' + row.message : row.state === 'sending' ? '보내는 중' : '대기'}</li>)}</ul></div>}
      <div className="ob-composer-foot">
        <span className="fine-print">{session?.pseudoMode ? (pseudoSplit?.real.length ? `가상 화면: 고른 분 중 테스트 주소(내 계정·@${rule.domain || 'intw.co.kr'}·등록 주소) ${pseudoSplit.real.length}명은 실제로 보내고(응답 버튼 포함), 나머지 ${pseudoSplit.simulated.length}명은 기록만 남겨요.` : '가상 화면: 실제로 보내지 않고 기록만 남겨요. 내 계정·회사(@intw.co.kr) 주소로 명단에 넣은 분께는 실제로 보내요.') : '한 분께 한 통씩 따로 보내요(받는 사람끼리 주소가 보이지 않아요). 회신은 행사 정보의 회신 주소로 와요.'}</span>
        {ccLabel && <span className="pill ob-cc-pill" title={ccEmails.join(', ')}>{ccLabel}</span>}
        <button type="button" onClick={onClose} disabled={progress?.running}>닫기</button>
        <button type="button" className="primary" disabled={button.disabled} onClick={() => setConfirm(true)}>{button.label}</button>
      </div>
      {confirm && <div className="ob-confirm" role="alertdialog" aria-labelledby="ob-confirm-title">
        <h3 id="ob-confirm-title">{chosen.length}명에게 보낼까요?</h3>
        <p>{step.label} · 공통 첨부 {common.length}개{Object.values(personal).some(list => list.length) ? ' · 개별 첨부 있음' : ''}</p>
        {ccCount > 0 && <p className={ccSummaryNow ? 'fine-print' : 'field-error'}>참조 {ccCount}명({ccEmails.join(', ')}) · {ccSummaryNow ? '다 보낸 뒤 결과 요약 메일 1통만 받아요.' : `메일마다 참조로 받아요: 받는 분 ${chosen.length}명이면 참조된 분은 메일 ${chosen.length}통을 받아요.`}</p>}
        {pseudoSplit && <p className={pseudoSplit.real.length ? 'field-error' : 'fine-print'}>{pseudoSplit.real.length ? `실제 메일 ${pseudoSplit.real.length}통이 테스트 주소로 나가요: ${pseudoSplit.real.map(item => item.email).join(', ')}` : '실제로 나가는 메일은 없어요(가상 기록만).'}{pseudoSplit.overCap ? ` · ${pseudoSplit.overCap}명은 한 번에 ${MAX_REAL_PSEUDO_SENDS}통 제한으로 기록만` : ''}</p>}
        {chosen.some(item => item.sentThisStep) && <p className="field-error">이 단계 메일을 이미 받은 {chosen.filter(item => item.sentThisStep).length}명에게 다시 보내요.</p>}
        <div className="modal-actions"><button type="button" onClick={() => setConfirm(false)}>취소</button><button type="button" className="primary" onClick={send}>보내기</button></div>
      </div>}
    </div>
  </div>;
}

// 미리보기 글: 칸에서 채운 부분에 마우스를 올리면 어느 칸·어디 값인지 보인다.
function Tagged({ text }) {
  return splitTagged(text).map((part, index) => (part.token
    ? <span key={index} className={'ob-filled' + (/^\[미입력: /.test(part.text) ? ' empty' : '')} title={tokenSource(part.token)}>{part.text}</span>
    : part.text));
}
const tokenSource = token => {
  const kind = tokenKind(token), field = TOKEN_FIELDS[token];
  return `{{${token}}} · ${TOKEN_KIND_LABEL[kind]}${field ? ` '${field.label}'` : ''}${token === '일시' ? ' (날짜는 IR 캘린더)' : ''}`;
};
const SAVE_LABEL = { dirty: '입력 중…', saving: '저장 중…', saved: '저장됨', error: '저장 못 함' };
// 메일 쓰기 창의 '이 메일에 들어가는 값': 문안에 쓰인 칸만, 지금 들어갈 값과 함께. 행사 정보 칸은 여기서 바로 고친다.
function TokenValues({ panel, settings, saveState, panelRef, onEdit, onFlush }) {
  if (!panel.rows.length) return null;
  const input = row => {
    const { key, input: type = 'text', placeholder, min, max } = row.field;
    const props = { id: 'ob-v-' + key, value: settings[key] ?? '', placeholder, onChange: event => onEdit(key, event.target.value), onBlur: () => onFlush(key), 'aria-invalid': row.empty || undefined };
    return type === 'textarea' ? <textarea rows={3} {...props} /> : <input type={type} min={min} max={max} {...props} />;
  };
  return <div className="ob-values" ref={panelRef} aria-label="이 메일에 들어가는 값">
    <div className="ob-row ob-between"><h3>이 메일에 들어가는 값</h3>
      {panel.emptyCount > 0 ? <span className="pill red" role="status">빈 값 {panel.emptyCount}개 — 채워야 보낼 수 있어요</span> : <span className="pill green">모두 채워짐</span>}</div>
    <p className="fine-print">행사 정보 칸은 여기서 고치면 '행사 정보·서명' 탭에도 같이 저장되고 미리보기에 바로 보여요.</p>
    <ul>{panel.rows.map(row => <li key={row.id} data-token={row.tokens.map(item => item.token).join(' ')} className={'ob-value ' + row.kind + (row.empty ? ' empty' : '')}>
      <div className="ob-value-head"><span>{row.tokens.map(item => <code key={item.token}>{`{{${item.token}}}`}</code>)}</span>
        <small>{row.field ? row.field.label : TOKEN_KIND_LABEL[row.kind]}{row.field && saveState[row.field.key] && <em className={'ob-save ' + saveState[row.field.key]}> · {SAVE_LABEL[saveState[row.field.key]]}</em>}</small></div>
      {row.kind === 'event' ? <>
        {input(row)}
        {row.tokens.some(item => item.value && item.value !== String(settings[row.field.key] ?? '')) && <small className="fine-print">들어가는 모양: {row.tokens.map(item => item.value || '[미입력]').join(' / ')}</small>}
        {row.field.note && <small className="fine-print">{row.field.note}</small>}
      </>
      : row.kind === 'calendar' ? <p className="ob-value-ro">{row.tokens[0].value || '[미입력]'} <small>IR 캘린더의 IR 발표 일정에서 와요 · 바꾸려면 IR 캘린더에서 일정을 고쳐 주세요</small></p>
      : row.kind === 'recipient' ? <p className="ob-value-ro">{row.tokens[0].value || (row.empty ? '[미입력]' : '')} <small>받는 분마다 자동{row.tokens[0].value ? ' · 지금은 미리보기 중인 분 값' : ''}</small></p>
      : row.kind === 'auto' ? <p className="ob-value-ro">{row.tokens[0].token === '응답버튼' ? '[참석 가능] [대리 참석] [참석 어려움]' : '본문에 넣기를 켠 이미지'} <small>{row.tokens[0].token === '응답버튼' ? '받는 분 전용 버튼 (자동) · 버튼 이름은 고정이에요' : '보낼 때 자동'}</small></p>
      : <p className="ob-value-ro">[미입력] <small>모르는 칸이에요 · 칸 이름을 확인해 주세요</small></p>}
    </li>)}</ul>
  </div>;
}

function useThumb(session, file) {
  const [url, setUrl] = useState(null);
  useEffect(() => { let live = true; outreachThumb(session, file).then(value => { if (live) setUrl(value); }); return () => { live = false; }; }, [session, file?.path]); // eslint-disable-line react-hooks/exhaustive-deps
  return url;
}
function FileThumb({ session, file, onOpen }) {
  const url = useThumb(session, file);
  const ext = (String(file.name).match(/\.([a-z0-9]{1,5})$/i)?.[1] || '파일').toUpperCase();
  return <button type="button" className="ob-thumb" onClick={() => onOpen?.(file)} aria-label={file.name + ' 열기'}>{url ? <img src={url} alt="" /> : <span>{ext}</span>}</button>;
}
function PreviewImage({ session, file }) {
  const url = useThumb(session, file);
  return url ? <img className="ob-mail-img" src={url} alt={file.name} /> : <p className="ob-mail-img-missing">[본문 이미지: {file.name}]</p>;
}
function PreviewAttachments({ session, files, onOpen }) {
  if (!files.length) return null;
  return <div className="ob-mail-attach"><b>첨부 {files.length}개</b><ul>{files.map(file => <li key={file.path}><FileThumb session={session} file={file} onOpen={onOpen} /><span><button type="button" className="text-button" onClick={() => onOpen?.(file)}>{file.name}</button><small>{size(file.size)}</small></span></li>)}</ul></div>;
}

const IMG_MARK = '\u0000이미지\u0000';
function FileList({ session, files, onOpen, onRemove, onInline, small }) {
  if (!files.length) return small ? null : <p className="fine-print">첨부 없음</p>;
  return <ul className={'ob-files' + (small ? ' small' : '')}>{files.map((file, index) => <li key={file.path}>
    <FileThumb session={session} file={file} onOpen={onOpen} />
    <button type="button" className="text-button" onClick={() => onOpen(file)}>{file.name}</button><small>{size(file.size)}</small>
    {onInline && /^image\//.test(file.type) && <label className="ob-inline"><input type="checkbox" checked={!!file.inline} onChange={() => onInline(index)} />본문에 넣기</label>}
    <button type="button" className="text-button danger" aria-label={file.name + ' 빼기'} onClick={() => onRemove(index)}>빼기</button>
  </li>)}</ul>;
}

function ContactsTab({ session, ctx, settings, eventId, onChanged, onError, onToast }) {
  const [query, setQuery] = useState(''), [paste, setPaste] = useState(false), [editing, setEditing] = useState(null), [filter, setFilter] = useState('all');
  const status = new Map(ctx.participants.map(item => [item.contact_id, item.status]));
  const part = new Map(ctx.participants.map(item => [item.contact_id, item]));
  const differs = contact => !!attendeeOf(part.get(contact.id), contact);
  const differsCount = ctx.contacts.filter(differs).length, reportedCount = ctx.participants.filter(item => reportedOf(item)).length;
  const [busy, setBusy] = useState(false);
  async function handleReported(contact, action) {
    if (action === 'apply' && !window.confirm(`${contact.name}님 명단 정보를 받은 정보로 고칠까요? (활동 기록에 남아요)`)) return;
    setBusy(true);
    try { await apiRequest(session, `/outreach/${eventId}/reported`, { method: 'POST', body: { contact_id: contact.id, action } }); onChanged(); }
    catch (problem) { onError(problem.message); }
    finally { setBusy(false); }
  }
  const tiers = tierChoices(ctx.campaign);
  const sharedPseudo = !!useApp()?.pseudoShare?.shared; // 관리자 공유 가상 저장소
  const counts = { applied: 0, confirmed: 0, declined: 0 };
  for (const item of ctx.participants) counts[item.status] = (counts[item.status] || 0) + 1;
  const rows = ctx.contacts.filter(item => (!query || [item.org, item.name, item.email, item.title].join(' ').toLowerCase().includes(query.toLowerCase()))
    && (filter === 'all' || (filter === 'none' ? !status.get(item.id) : filter === 'differs' ? differs(item) : filter === 'reported' ? !!reportedOf(part.get(item.id)) : status.get(item.id) === filter)));
  async function setStatus(contactId, value) {
    try { await apiRequest(session, `/outreach/${eventId}/participants`, { method: 'PATCH', body: { contact_id: contactId, status: value || null } }); onChanged(); }
    catch (problem) { onError(problem.message); }
  }
  async function patch(contact, body) {
    try { await apiRequest(session, '/investor-contacts/' + contact.id, { method: 'PATCH', body }); onChanged(); }
    catch (problem) { onError(problem.message); }
  }
  return <section className="surface">
    <div className="section-head"><div><h2>AC/VC 명단 · 이번 회차 회신{session?.pseudoMode && sharedPseudo && <span className="ob-shared-tag" title="가상 화면에서 추가·수정한 명단은 다른 관리자 가상 화면에도 보여요(실제 명단과는 따로).">공유 테스트 명단 · 모두에게 보여요</span>}</h2><p>참여 회신 {counts.applied} · 확정 {counts.confirmed}/{settings.quota || 10} · 불참 {counts.declined} · 명단 {ctx.contacts.length}명{differsCount > 0 && <> · <b className="danger">● 실참여자 다름 {differsCount}명</b></>}{reportedCount > 0 && <> · <b>정보 수정 요청 {reportedCount}명</b></>}</p></div>
      <div className="ob-row"><button type="button" className="ghost-button" onClick={() => setEditing({})}>＋ 한 명 추가</button><button type="button" className="primary" onClick={() => setPaste(true)}>엑셀에서 붙여넣기</button></div></div>
    <p className="fine-print ob-tight">회신 메일이 오면 '이번 회차 회신'을 바꿔 주세요. 검토 중이면 <b>참여 회신</b>, 모시기로 하면 <b>확정</b>. 확정된 분의 운용사는 다음 차수 모집에서 빠지고, 확정된 분께 확정 메일 알림이 떠요(정원이 차면 바로). '안내 차수'가 있으면 그 차수 모집부터 받아요(1차 대상은 1차부터, 3차 대상은 3차부터). 차수가 비어 있으면 '최근 참여'는 1차, 최근 1년 참여는 2차부터예요.</p>
    <div className="ob-row ob-filters"><input className="ob-search" placeholder="기관·이름·이메일 검색" value={query} onChange={event => setQuery(event.target.value)} />
      <div className="tabs" role="tablist" aria-label="회신 상태">{[['all', '전체'], ['applied', '참여 회신'], ['confirmed', '확정'], ['declined', '불참'], ['none', '회신 없음'], ['differs', `● 실참여자 다름${differsCount ? ' ' + differsCount : ''}`], ['reported', `정보 수정 요청${reportedCount ? ' ' + reportedCount : ''}`]].map(([id, label]) => <button type="button" role="tab" key={id} aria-selected={filter === id} onClick={() => setFilter(id)}>{label}</button>)}</div></div>
    {ctx.contacts.length ? <div className="table-wrap"><table className="ob-table"><thead><tr><th>기관</th><th>이름</th><th>이메일</th><th>안내 차수</th><th>최근 참여</th><th>참여 연도</th><th>이번 회차 회신</th><th aria-label="관리" /></tr></thead>
      <tbody>{rows.map(contact => <tr key={contact.id} className={contact.active === false ? 'off' : ''}>
        <td>{contact.org || '—'}</td><td><b><PersonLink type="contact" id={contact.id}>{contact.name}</PersonLink></b>{contact.title && <small>{contact.title}</small>}<AttendeeLine contact={contact} participant={part.get(contact.id)} /><ReportedNote participant={part.get(contact.id)} busy={busy} onApply={() => handleReported(contact, 'apply')} onDismiss={() => handleReported(contact, 'dismiss')} /></td><td>{contact.email}</td>
        <td><select aria-label={contact.name + ' 안내 차수'} value={contact.tier || ''} onChange={event => patch(contact, { tier: event.target.value ? Number(event.target.value) : null })}><option value="">—</option>{[...new Set([...tiers, ...(contact.tier ? [contact.tier] : [])])].sort((a, b) => a - b).map(n => <option key={n} value={n}>{n}차</option>)}</select></td>
        <td><input type="checkbox" aria-label={contact.name + ' 최근 참여'} checked={!!contact.recent_participant} onChange={event => patch(contact, { recent_participant: event.target.checked })} /></td>
        <td>{contact.last_year || '—'}</td>
        <td><select aria-label={contact.name + ' 회신 상태'} value={status.get(contact.id) || ''} onChange={event => setStatus(contact.id, event.target.value)}><option value="">회신 없음</option>{Object.entries(PARTICIPANT_STATUS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></td>
        <td><button type="button" className="text-button" onClick={() => setEditing(contact)}>수정</button></td>
      </tr>)}</tbody></table></div>
      : <p className="empty-state">아직 명단이 없어요. 쓰시던 AC/VC 리스트 엑셀에서 표를 복사해 '엑셀에서 붙여넣기'로 한 번에 올려 주세요.</p>}
    {paste && <ContactPaste onClose={() => setPaste(false)} onImport={async rows => { const out = await apiRequest(session, '/investor-contacts/import', { method: 'POST', body: { rows } }); onToast?.(`새로 ${out.inserted}명, 고침 ${out.updated}명`); onChanged(); }} />}
    {editing && <ContactForm contact={editing} tiers={tiers} onClose={() => setEditing(null)} onSave={async body => {
      if (editing.id) await apiRequest(session, '/investor-contacts/' + editing.id, { method: 'PATCH', body });
      else await apiRequest(session, '/investor-contacts', { method: 'POST', body });
      onChanged(); setEditing(null);
    }} onDelete={editing.id ? async () => { await apiRequest(session, '/investor-contacts/' + editing.id, { method: 'DELETE' }); onChanged(); setEditing(null); } : null} />}
  </section>;
}

function ContactPaste({ onClose, onImport }) {
  const [text, setText] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState(''), [sheet, setSheet] = useState(null);
  const parsed = useMemo(() => sheet || parseContacts(text), [text, sheet]);
  async function readFile(file) {
    if (!file) return;
    setError('');
    try {
      const XLSX = await import('xlsx');
      const wb = XLSX.read(await file.arrayBuffer());
      const out = parseContactBook(wb.SheetNames.map(name => ({ name, table: XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: false, defval: '' }) })));
      if (!out.rows.length) { setError('파일에서 이메일이 있는 분을 찾지 못했어요. 머리글(운용사·관련인력·e-mail)이 있는지 확인해 주세요.'); return; }
      setSheet({ ...out, file: file.name }); setText('');
    } catch { setError('엑셀 파일을 읽지 못했어요. .xlsx 파일인지 확인해 주세요.'); }
  }
  return <div className="modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <div className="edit-modal" role="dialog" aria-modal="true" aria-labelledby="ob-paste-title">
      <h2 id="ob-paste-title">AC/VC 명단 붙여넣기</h2>
      <p className="muted">엑셀에서 표를 복사해 붙여 넣으세요. 첫 줄이 머리글이면 머리글(기관·이름·직책·이메일·연락처·최근 참여·참여년도·메모)을 보고 읽고, 없으면 이 순서대로 읽어요. 이메일이 같은 분은 새로 만들지 않고 빈 칸이 아닌 값만 고쳐요.</p>
      <label className="ob-upload">📄 엑셀 파일 그대로 올리기 (심사역 모집 명단 등)<input type="file" accept=".xlsx,.xls" hidden onChange={event => { readFile(event.target.files?.[0]); event.target.value = ''; }} /></label>
      {sheet && <p role="status" className="fine-print">{sheet.file}: {sheet.rows.some(row => row.tier) ? `시트 이름(1차·2차…)을 보고 몇 차 안내 대상인지 넣었어요(${[...new Set(sheet.rows.map(row => row.tier).filter(Boolean))].sort((a, b) => a - b).map(n => `${n}차 ${sheet.rows.filter(row => row.tier === n).length}명`).join(' · ')}). 여러 시트에 나오는 분은 앞 차수로.` : "'□ 2024년 …' 구역을 보고 연도를 넣었어요."} 이메일이 같은 분은 한 번만{sheet.skipped ? ` · 이메일이 없어 건너뛴 분 ${sheet.skipped}명` : ''}. <button type="button" className="text-button" onClick={() => setSheet(null)}>파일 취소</button></p>}
      <textarea rows={sheet ? 3 : 8} disabled={!!sheet} value={text} onChange={event => setText(event.target.value)} autoFocus aria-label="붙여 넣을 명단" placeholder={'기관\t이름\t직책\t이메일\t연락처\t최근 참여\t참여년도\n가온벤처스\t김가온\t심사역\tkim@example.com\t\tO\t2026'} />
      {text.trim() && <p role="status"><b>{parsed.rows.length}명 읽음</b>{parsed.skipped > 0 && <span className="danger"> · 이메일이 없어 건너뛴 줄 {parsed.skipped}개</span>}</p>}
      {parsed.rows.length > 0 && <div className="table-wrap"><table className="ob-table"><thead><tr><th>기관</th><th>이름</th><th>이메일</th><th>{parsed.rows.some(row => row.tier) ? '안내 차수' : '최근 참여'}</th><th>연도</th></tr></thead>
        <tbody>{parsed.rows.slice(0, 6).map(row => <tr key={row.email}><td>{row.org || '—'}</td><td>{row.name}</td><td>{row.email}</td><td>{row.tier ? row.tier + '차' : row.recent_participant ? '예' : ''}</td><td>{row.last_year || ''}</td></tr>)}</tbody></table>{parsed.rows.length > 6 && <p className="muted">외 {parsed.rows.length - 6}명</p>}</div>}
      {error && <p className="field-error" role="alert">{error}</p>}
      <div className="modal-actions"><button type="button" onClick={onClose} disabled={busy}>취소</button><button type="button" className="primary" disabled={!parsed.rows.length || busy} onClick={async () => { setBusy(true); setError(''); try { await onImport(parsed.rows); onClose(); } catch (problem) { setError(problem.message); setBusy(false); } }}>{busy ? '올리는 중…' : `${parsed.rows.length}명 올리기`}</button></div>
    </div>
  </div>;
}

function ContactForm({ contact, tiers = [1, 2, 3, 4], onClose, onSave, onDelete }) {
  const [form, setForm] = useState({ org: contact.org || '', name: contact.name || '', title: contact.title || '', email: contact.email || '', phone: contact.phone || '', recent_participant: !!contact.recent_participant, tier: contact.tier || '', last_year: contact.last_year || '', note: contact.note || '', active: contact.active !== false });
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [sure, setSure] = useState(false);
  const field = (key, label, props = {}) => <label>{label}<input value={form[key]} onChange={event => setForm({ ...form, [key]: event.target.value })} {...props} /></label>;
  return <div className="modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <form className="edit-modal" role="dialog" aria-modal="true" aria-labelledby="ob-contact-title" onSubmit={async event => { event.preventDefault(); setBusy(true); setError(''); try { await onSave(form); } catch (problem) { setError(problem.message); setBusy(false); } }}>
      <h2 id="ob-contact-title">{contact.id ? '명단 수정' : '한 명 추가'}</h2>
      <div className="form-grid">
        {field('org', '기관')}{field('name', '이름 *', { required: true, maxLength: 100 })}{field('title', '직책')}{field('email', '이메일 *', { required: true, type: 'email' })}{field('phone', '연락처')}{field('last_year', '최근 참여 연도', { inputMode: 'numeric', placeholder: '2026' })}
        <label className="span-two">메모<input value={form.note} onChange={event => setForm({ ...form, note: event.target.value })} /></label>
        <label>안내 차수<select value={form.tier} onChange={event => setForm({ ...form, tier: event.target.value })}><option value="">— (최근 참여·연도로)</option>{[...new Set([...tiers, ...(contact.tier ? [contact.tier] : [])])].sort((a, b) => a - b).map(n => <option key={n} value={n}>{n}차부터</option>)}</select></label>
        <label className="ob-check"><input type="checkbox" checked={form.recent_participant} onChange={event => setForm({ ...form, recent_participant: event.target.checked })} />최근 참여 인력 (1차 모집 대상)</label>
        <label className="ob-check"><input type="checkbox" checked={!form.active} onChange={event => setForm({ ...form, active: !event.target.checked })} />보내지 않음 (명단에서 제외)</label>
      </div>
      {error && <p className="field-error" role="alert">{error}</p>}
      <div className="modal-actions">
        {onDelete && (sure ? <button type="button" className="danger-button" disabled={busy} onClick={async () => { setBusy(true); try { await onDelete(); } catch (problem) { setError(problem.message); setBusy(false); } }}>정말 지우기</button> : <button type="button" className="danger-button" onClick={() => setSure(true)}>지우기</button>)}
        <button type="button" onClick={onClose} disabled={busy}>취소</button><button className="primary" disabled={busy}>{busy ? '저장 중…' : '저장'}</button>
      </div>
    </form>
  </div>;
}

function CompaniesTab({ ctx }) {
  const list = recipientsFor(stepById('co_all'), ctx);
  const dropped = ctx.companies.filter(company => company.status === '포기');
  return <section className="surface">
    <div className="section-head"><div><h2>{ctx.event.round_number ? ctx.event.round_number + '회차' : ''} IR 발표 선정 경영체</h2><p>선정 경영체 {list.length}곳 · 이메일 없음 {list.filter(item => !item.email).length}곳</p></div></div>
    <p className="fine-print ob-tight">IR 캘린더나 기업 상세에서 경영체의 IR 회차를 이 회차로 지정하면 여기에 들어오고, 경영체 행사 안내 메일은 이분들께만 가요. 메일은 담당자 이메일, 없으면 대표자 이메일로 가요.</p>
    {list.length ? <div className="table-wrap"><table className="ob-table"><thead><tr><th>경영체</th><th>받는 분</th><th>이메일</th><th>보낸 메일</th></tr></thead>
      <tbody>{list.map(item => <tr key={item.key}><td><b>{item.name}</b></td><td>{item.greeting}</td><td>{item.email || <span className="danger">이메일 없음</span>}</td><td>{item.badges.filter(badge => badge !== '이메일 없음').join(', ') || '—'}</td></tr>)}</tbody></table></div>
      : <p className="empty-state">이 회차로 지정된 경영체가 없어요.</p>}
    {dropped.length > 0 && <p className="fine-print">포기 처리된 {dropped.length}곳({dropped.map(item => item.business_name).join(', ')})은 보내지 않아요.</p>}
  </section>;
}

function HistoryTab({ ctx }) {
  const names = new Map([...ctx.contacts.map(item => ['contact:' + item.id, item.name + (item.org ? ' · ' + item.org : '')]), ...ctx.companies.map(item => ['company:' + item.id, item.business_name])]);
  const contactById = new Map(ctx.contacts.map(item => [item.id, item]));
  const partById = new Map(ctx.participants.map(item => [item.contact_id, item]));
  const attendeeFor = message => (message.contact_id ? attendeeOf(partById.get(message.contact_id), contactById.get(message.contact_id)) : null);
  return <section className="surface">
    <div className="section-head"><div><h2>보낸 메일</h2><p>이 회차에서 보낸 메일 {ctx.messages.filter(item => item.status === 'sent').length}통 · 실패 {ctx.messages.filter(item => item.status === 'failed').length}통</p></div></div>
    {ctx.messages.length ? <ul className="ob-history">{ctx.messages.map(message => <li key={message.id}><details>
      <summary><span className={'pill ' + (message.status === 'sent' ? 'green' : message.status === 'failed' ? 'red' : 'amber')}>{message.status === 'sent' ? '보냄' : message.status === 'failed' ? '실패' : '보내는 중'}</span>
        <b>{stepLabel(message.step, ctx.campaign)}</b>{message.pseudo_delivered && <span className="pill green">실제 테스트 메일</span>}<span>{message.contact_id && names.get('contact:' + message.contact_id) ? <PersonLink type="contact" id={message.contact_id}>{names.get('contact:' + message.contact_id)}</PersonLink> : names.get(message.contact_id ? 'contact:' + message.contact_id : 'company:' + message.company_id) || message.recipient}{attendeeFor(message) && <> <span className="ob-red-dot" aria-hidden="true" /> <span className="ob-differs-badge">실참여자 다름 · {attendeeFor(message).name}</span></>}{message.contact_id && contactById.get(message.contact_id) && String(message.recipient || '').toLowerCase() !== String(contactById.get(message.contact_id).email || '').toLowerCase() && <span className="ob-to-attendee">→ {message.recipient}</span>}</span><time>{formatDateTime(message.sent_at || message.created_at)}</time><span className="ob-actor">{message.actor_name ? <>보낸 사람 <PersonName type="profile" id={message.actor_id} name={message.actor_name} /></> : ''}</span></summary>
      <div className="ob-mail"><p className="ob-mail-to">받는 사람: {message.recipient}{message.cc ? ` · 참조(CC) ${String(message.cc).split(',').filter(Boolean).length}명: ${message.cc}` : ''}{message.actor_name ? <> · 보낸 사람: <PersonName type="profile" id={message.actor_id} name={message.actor_name} /></> : ''} · {message.status === 'sent' ? '보낸 시각' : '시도한 시각'}: {formatDateTime(message.sent_at || message.created_at)}</p><p className="ob-mail-subject">{message.subject}</p>{message.body && <pre>{mailText(message.body)}</pre>}
        {(message.attachments || []).length > 0 && <p className="ob-mail-files">첨부 {message.attachments.map(file => file.name + (file.inline ? '(본문)' : '')).join(', ')}</p>}
        {attendeeFor(message) && <AttendeeLine contact={contactById.get(message.contact_id)} attendee={attendeeFor(message)} />}
        {message.error_message && <p className="field-error">{message.error_message}</p>}</div>
    </details></li>)}</ul> : <p className="empty-state">아직 보낸 메일이 없어요.</p>}
  </section>;
}

function SettingsTab({ settings, event, senderName, onSave }) {
  const noticeStep = stepById('co_all');
  const noticeDefault = stepDate(noticeStep, event);
  const [form, setForm] = useState(settings), [busy, setBusy] = useState(false);
  const field = (key, label, { wide, ...props } = {}) => <label className={wide ? 'span-two' : ''}>{label}<input value={form[key] ?? ''} onChange={event => setForm({ ...form, [key]: event.target.value })} {...props} /></label>;
  return <form className="surface" onSubmit={async event => { event.preventDefault(); setBusy(true); await onSave(form); setBusy(false); }}>
    <div className="section-head"><div><h2>행사 정보 · 보내는 사람</h2><p>메일의 {'{{행사명}}'}, {'{{장소}}'} 같은 칸에 들어가는 값이에요.</p></div><button className="primary" disabled={busy}>{busy ? '저장 중…' : '저장'}</button></div>
    <div className="form-grid">
      {field('title', '행사명 {{행사명}}', { wide: true })}
      {field('time', '시간 {{시간}}', { placeholder: '13:30~17:00' })}
      <label>회신 기한 {'{{회신기한}}'}<input type="date" value={form.reply_by || ''} onChange={event => setForm({ ...form, reply_by: event.target.value })} /></label>
      {field('official_title', '공식 행사명 {{공식행사명}} (확정·안내 메일)', { wide: true })}
      {field('place', '장소 {{장소}} (모집 메일)', { wide: true })}
      {field('venue', '행사장 {{행사장}} (확정·안내 메일)')}{field('address', '행사장 주소 {{행사장주소}}')}
      {field('content', '내용 {{내용}}')}{field('field', '분야 {{분야}}')}
      {field('fee', '수당 {{수당}} (모집 메일)')}{field('fee_amount', '수당 금액 {{수당금액}} (확정 메일)', { placeholder: '20만원' })}
      <label>선정 인원 {'{{선정인원}}'}<input type="number" min={1} max={100} value={form.quota ?? 10} onChange={event => setForm({ ...form, quota: event.target.value })} /></label>
      {field('sender', '보내는 사람 {{보내는사람}}', { placeholder: senderName ? senderName + ' 매니저' : '홍길동 매니저' })}
      {field('reply_to', '회신 받을 주소', { type: 'email', placeholder: '비우면 사이트 공통 회신 주소 (관리자 > 발송 이력)' })}
      <h3 className="span-two ob-form-head">경영체 행사 안내 메일</h3>
      <label>보낼 날<input type="date" value={form.notice_date || ''} max={eventDate(event) || undefined} onChange={event => setForm({ ...form, notice_date: event.target.value })} />
        <small className="fine-print">{form.notice_date ? <>직접 지정 · <button type="button" className="text-button" onClick={() => setForm({ ...form, notice_date: '' })}>기본(D{noticeStep.offset})으로</button></> : `비우면 행사 ${-noticeStep.offset}일 전${noticeDefault ? ' (' + koreanDay(noticeDefault).replace(/^\d+년 /, '') + ')' : ''}`}</small></label>
      <label>IR 최종 자료 회신 기한 {'{{자료기한}}'}<input type="date" value={form.deck_due || ''} onChange={event => setForm({ ...form, deck_due: event.target.value })} /></label>
      {field('talk_time', '발표시간 {{발표시간}}', { placeholder: '10분 발표 & 5분 질의응답' })}
      <label>사전 줌 교육 날짜 {'{{교육일}}'}<input type="date" value={form.edu_date || ''} onChange={event => setForm({ ...form, edu_date: event.target.value })} /></label>
      {field('edu_time', '교육 시간 {{교육시간}}', { placeholder: '15:00 ~ 16:00' })}
      {field('company_count', '참여 경영체 수 {{참여경영체수}}', { inputMode: 'numeric', placeholder: '10' })}
      {field('zoom_link', '줌 링크 {{줌링크}}', { type: 'url', placeholder: 'https://zoom.us/j/…' })}
      {field('zoom_id', '회의 ID {{회의ID}}', { placeholder: '000 000 0000' })}
      {field('zoom_pw', '줌 암호 {{줌암호}}')}
      {field('max_attendees', '최대 참석 인원 {{최대참석인원}}', { inputMode: 'numeric', placeholder: '2' })}
      <p className="span-two fine-print">회신 메일 {'{{회신메일}}'}은 위 '회신 받을 주소', 비어 있으면 사이트 공통 회신 주소({settings.site_reply_to || '관리자 > 발송 이력'})가 들어가요. 식순·오시는 길 그림은 메일 쓰기에서 이미지를 올리고 '본문에 넣기'를 켜면 4번 자리에 순서대로 들어가요. 비어 있는 칸은 미리보기에 [미입력: …]으로 보이고, 채우기 전에는 보낼 수 없어요.</p>
      <label className="span-two">서명 {'{{서명}}'}<textarea rows={4} value={form.signature ?? DEFAULT_SIGNATURE} onChange={event => setForm({ ...form, signature: event.target.value })} /></label>
    </div>
    <p className="fine-print">문안은 회차마다 저장되고, 새 회차를 처음 열면 직전 회차에서 고친 문안·서명을 이어받아요(첨부는 회차마다 새로 올려요).</p>
  </form>;
}

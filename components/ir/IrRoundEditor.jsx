'use client';
// IR 회차 고치기·추가·삭제 대화상자. IR 캘린더와 안내 메일 화면이 같이 쓴다.
// event: 고칠 일정(없으면 새로 추가). rounds: 전체 일정(번호 중복 미리 알림용, 없어도 됨).
// 회차 번호를 바꾸면 연결된 경영체도 새 번호로 함께 옮겨진다(서버 DB 함수가 한 번에 처리). 삭제는 항상 확인을 받는다.
import { useEffect, useMemo, useState } from 'react';
import { apiRequest } from '../../modules/api';
import { duplicateOf, duplicateMessage, IR_KIND_LABEL } from '../../modules/irRounds';
import { inputInSeoul, timestampFromSeoul } from '../../modules/irCalendar';
import { koreaDate } from '../../modules/operationsDashboard';
import '../people/personPanel.css';

const KINDS = [['presentation', 'IR 발표'], ['deadline', 'IR 자료 마감'], ['rehearsal', 'IR 리허설'], ['meeting', '투자사·기타 미팅']];

function draftOf(event, defaults) {
  if (!event) return { kind: 'presentation', round_number: '', title: '', date: defaults?.date || '', time: '14:00', note: '', ...(defaults || {}) };
  const time = inputInSeoul(event.starts_at).slice(11);
  return { kind: event.kind, round_number: event.round_number || '', title: event.title || '', note: event.note || '', date: koreaDate(new Date(event.starts_at)), time: time === '00:00' ? '' : time };
}

export default function IrRoundEditor({ session, event = null, rounds = [], defaults = null, startDeleting = false, onSaved, onDeleted, onClose }) {
  const [draft, setDraft] = useState(() => draftOf(event, defaults));
  const [usage, setUsage] = useState(null), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [related, setRelated] = useState(true), [deleting, setDeleting] = useState(!!startDeleting && !!event);
  const [mode, setMode] = useState(''), [moveTo, setMoveTo] = useState('');
  const set = (key, value) => setDraft(old => ({ ...old, [key]: value }));
  const meeting = draft.kind === 'meeting';
  const round = draft.round_number === '' ? null : Number(draft.round_number);
  useEffect(() => {
    if (!event?.id) return;
    let alive = true;
    apiRequest(session, `/ir-events/${event.id}/usage`).then(data => { if (alive) setUsage(data); }).catch(() => { if (alive) setUsage(null); });
    return () => { alive = false; };
  }, [session, event?.id]);
  useEffect(() => {
    function onKey(e) { if (e.key === 'Escape' && !busy) onClose(); }
    document.addEventListener('keydown', onKey); return () => document.removeEventListener('keydown', onKey);
  }, [busy, onClose]);
  const dup = useMemo(() => (meeting || !round ? null : duplicateOf(rounds, { id: event?.id || null, kind: draft.kind, round_number: round })), [rounds, event?.id, draft.kind, round, meeting]);
  const renumber = !!event && usage?.owner && round !== event.round_number;
  const otherRounds = useMemo(() => [...new Set(rounds.filter(r => r.kind === 'presentation' && r.round_number && r.id !== event?.id && r.round_number !== event?.round_number).map(r => r.round_number))].sort((a, b) => a - b), [rounds, event]);
  // 새 일정은 회차 번호가 필요하고, 기존 일정은 번호를 비워 둘 수 있다(번호 없는 IR).
  const roundOk = round === null ? (meeting || !!event) : Number.isInteger(round) && round >= 1 && round <= 999;
  const invalid = !draft.date || (meeting && !draft.title.trim()) || !roundOk || !!dup;

  async function save(e) {
    e.preventDefault(); if (invalid || busy) return;
    if (renumber && usage.companies > 0 && !window.confirm(`${event.round_number}회차를 ${round}회차로 바꿀까요?\n\n연결된 경영체 ${usage.companies}곳도 ${round}회차로 함께 옮겨요.${usage.sent ? `\n이 회차로 보낸 안내 메일 ${usage.sent}통의 기록은 그대로 남아요.` : ''}`)) return;
    const body = { kind: draft.kind, round_number: round, title: draft.title.trim() || null, note: draft.note.trim() || null, starts_at: timestampFromSeoul(`${draft.date}T${draft.time || '00:00'}`) };
    if (event) body.move_related = related;
    setBusy(true); setError('');
    try {
      const saved = await apiRequest(session, event ? `/ir-events/${event.id}` : '/ir-events', { method: event ? 'PATCH' : 'POST', body });
      await onSaved?.(saved);
      onClose();
    } catch (problem) { setError(problem.message || '저장하지 못했어요.'); }
    finally { setBusy(false); }
  }
  async function remove() {
    if (busy) return;
    const label = event.kind === 'meeting' ? event.title || '미팅' : `${event.round_number || ''}회차 ${IR_KIND_LABEL[event.kind]}`;
    const linked = usage?.owner ? usage.companies : 0;
    if (linked && !mode) { setError(`이 회차에 연결된 경영체가 ${linked}곳 있어요. 아래에서 어떻게 할지 골라 주세요.`); return; }
    if (mode === 'move' && !moveTo) { setError('경영체를 옮길 회차를 골라 주세요.'); return; }
    const what = !linked ? '' : mode === 'move' ? `\n연결된 경영체 ${linked}곳은 ${moveTo}회차로 옮겨요.` : mode === 'unlink' ? `\n연결된 경영체 ${linked}곳은 회차 연결이 풀려요.` : `\n연결된 경영체 ${linked}곳은 ${event.round_number}회차 번호를 그대로 가져요.`;
    const mail = usage?.campaign ? '\n이 회차의 안내 메일 설정·회신 기록도 함께 지워져요.' : '';
    if (!window.confirm(`'${label}' 일정을 삭제할까요? 되돌릴 수 없어요.${what}${mail}`)) return;
    setBusy(true); setError('');
    try {
      const query = linked ? `?companies=${mode}${mode === 'move' ? `&move_to=${moveTo}` : ''}` : '';
      await apiRequest(session, `/ir-events/${event.id}${query}`, { method: 'DELETE' });
      await onDeleted?.(event);
      onClose();
    } catch (problem) { setError(problem.message || '삭제하지 못했어요.'); }
    finally { setBusy(false); }
  }

  return <div className="modal-backdrop"><form className="edit-modal irc-dialog" role="dialog" aria-modal="true" aria-labelledby="irr-title" onSubmit={save}>
    <div className="section-head"><div><h2 id="irr-title">{event ? '회차 고치기' : '회차 추가'}</h2><p>한국 시간 기준이에요. 번호를 바꾸면 연결된 경영체도 함께 옮겨져요.</p></div>
      <button type="button" className="icon-button" aria-label="닫기" disabled={busy} onClick={onClose}>×</button></div>
    {usage && <div className="irr-usage" role="status">
      {usage.owner ? <span>연결된 경영체 <b>{usage.companies}곳</b>{usage.company_names?.length ? ` (${usage.company_names.slice(0, 5).join(', ')}${usage.companies > 5 ? ' 외' : ''})` : ''}</span> : event?.kind === 'presentation' && <span>같은 번호의 다른 발표 일정이 있어 경영체 연결은 그 일정을 따라가요.</span>}
      {usage.campaign && <span>안내 메일: 보낸 메일 <b>{usage.sent}통</b> · 회신 {usage.participants}명</span>}
      {usage.related?.length > 0 && <span>같은 회차 일정: {usage.related.map(r => IR_KIND_LABEL[r.kind]).join(', ')}</span>}
    </div>}
    <div className="irc-kind-pick" role="radiogroup" aria-label="일정 유형">{KINDS.map(([id, label]) => <button type="button" role="radio" key={id} aria-checked={draft.kind === id} className={id} onClick={() => set('kind', id)}>{label}</button>)}</div>
    <div className="irc-form">
      {!meeting && <label>회차 번호<span className="irc-round-input"><input type="number" min="1" max="999" required={!event} value={draft.round_number} onChange={e => set('round_number', e.target.value)} aria-invalid={!!dup} />회차</span></label>}
      <label className={meeting ? 'wide' : ''}>{meeting ? '미팅 이름' : '제목·공식 행사명 (선택)'}<input maxLength={120} required={meeting} value={draft.title} placeholder={meeting ? '예: 투자사 미팅' : '예: 농식품 투자 IR'} onChange={e => set('title', e.target.value)} /></label>
      <label>날짜<input type="date" required value={draft.date} onChange={e => set('date', e.target.value)} /></label>
      <div className="irr-time"><label>시간<input type="time" value={draft.time} disabled={!draft.time} onChange={e => set('time', e.target.value)} /></label>
        <label className="pp-check"><input type="checkbox" checked={!draft.time} onChange={e => set('time', e.target.checked ? '' : '14:00')} />시간 미정</label></div>
      <label className="wide">메모<textarea rows={3} maxLength={2000} value={draft.note} onChange={e => set('note', e.target.value)} /></label>
    </div>
    {dup && <p className="form-message" role="alert">{duplicateMessage(round, draft.kind)}</p>}
    {renumber && <div className="irr-usage"><span><b>{event.round_number}회차 → {round || '?'}회차</b>: 연결된 경영체 {usage.companies}곳도 함께 옮겨요.</span>
      {usage.related?.length > 0 && <label className="pp-check" style={{ flexDirection: 'row', gap: 6 }}><input type="checkbox" checked={related} onChange={e => setRelated(e.target.checked)} />같은 회차의 마감·리허설 일정 번호도 함께 바꾸기</label>}</div>}
    {error && <p className="form-message" role="alert">{error}</p>}
    {event && deleting && <div className="irr-danger">
      <b>일정 삭제</b>
      {usage?.sent > 0 ? <span>이 회차로 안내 메일을 {usage.sent}통 보냈어요. 기록을 지키려고 삭제할 수 없어요. 번호·날짜가 틀렸다면 위에서 고쳐 주세요.</span>
        : usage?.owner && usage.companies > 0 ? <>
          <span>연결된 경영체 {usage.companies}곳을 어떻게 할까요?</span>
          <label><input type="radio" name="irr-mode" checked={mode === 'move'} disabled={!otherRounds.length} onChange={() => setMode('move')} />다른 회차로 옮기기
            <select aria-label="옮길 회차" value={moveTo} disabled={mode !== 'move'} onChange={e => setMoveTo(e.target.value)}><option value="">회차 선택</option>{otherRounds.map(n => <option key={n} value={n}>{n}회차</option>)}</select></label>
          <label><input type="radio" name="irr-mode" checked={mode === 'unlink'} onChange={() => setMode('unlink')} />회차 연결 풀기</label>
          <label><input type="radio" name="irr-mode" checked={mode === 'keep'} onChange={() => setMode('keep')} />번호는 그대로 두기 (나중에 같은 번호 일정을 다시 만들 때)</label>
        </> : <span>연결된 경영체는 없어요.{usage?.campaign ? ' 이 회차의 안내 메일 설정도 함께 지워져요.' : ''}</span>}
      <div className="modal-actions"><button type="button" disabled={busy} onClick={() => { setDeleting(false); setError(''); }}>그만두기</button>
        <button type="button" className="danger" disabled={busy || usage?.sent > 0} onClick={remove}>삭제</button></div>
    </div>}
    <div className="modal-actions">
      {event && !deleting && <button type="button" className="danger-text" disabled={busy} onClick={() => setDeleting(true)} style={{ marginRight: 'auto' }}>삭제…</button>}
      <button type="button" disabled={busy} onClick={onClose}>취소</button>
      <button className="primary" disabled={busy || invalid}>{busy ? '저장 중…' : '저장'}</button>
    </div>
  </form></div>;
}

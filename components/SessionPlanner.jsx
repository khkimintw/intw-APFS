'use client';
import { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../modules/api';
import { sessionError } from '../modules/workflow';
import { setIrDeck } from '../modules/irDeck';
import { koreaDate } from '../modules/operationsDashboard';

// 유선상담 중에 바로 잡는 일정: 기업진단 1회 + 맞춤형 컨설팅 최대 3회.
// 기존 상담 회차(consultation_sessions)를 그대로 쓰므로 캘린더·컨설턴트 일정·보고 현황에 같이 나온다.
const SLOTS = [['diagnosis', 1, '기업진단'], ['consulting', 1, '맞춤형 컨설팅 1회'], ['consulting', 2, '맞춤형 컨설팅 2회'], ['consulting', 3, '맞춤형 컨설팅 3회']];
const slotKey = (kind, round) => `${kind}-${round}`;
const weekday = date => (date ? ['일', '월', '화', '수', '목', '금', '토'][new Date(date + 'T00:00:00').getDay()] : '');

function SlotRow({ label, session, kind, round, busy, onSave, onRemove, canAdd }) {
  const [date, setDate] = useState(session?.scheduled_on || '');
  const [time, setTime] = useState(session?.scheduled_time?.slice(0, 5) || '');
  const [remote, setRemote] = useState(!!session?.remote);
  useEffect(() => { setDate(session?.scheduled_on || ''); setTime(session?.scheduled_time?.slice(0, 5) || ''); setRemote(!!session?.remote); }, [session]);
  const dirty = session ? (date !== (session.scheduled_on || '') || time !== (session.scheduled_time?.slice(0, 5) || '') || remote !== !!session.remote) : !!date;
  const hasReport = !!session?.report_file_name;
  return <li className={'plan-slot' + (session ? ' set' : '') + (kind === 'diagnosis' ? ' diagnosis' : '')}>
    <span className="plan-slot-label"><b>{label}</b>{session ? (session.scheduled_on ? <small>{session.scheduled_on} ({weekday(session.scheduled_on)}){session.scheduled_time ? ' ' + session.scheduled_time.slice(0, 5) : ''}{session.remote ? ' · 비대면' : ''}</small> : <small>날짜 미정</small>) : <small>아직 없음</small>}</span>
    {session || canAdd ? <>
      <input type="date" aria-label={`${label} 날짜`} value={date} onChange={event => setDate(event.target.value)} disabled={busy} />
      <input type="time" aria-label={`${label} 시간`} value={time} onChange={event => setTime(event.target.value)} disabled={busy} step={600} />
      <label className="plan-remote"><input type="checkbox" checked={remote} onChange={event => setRemote(event.target.checked)} disabled={busy} /> 비대면</label>
      <span className="plan-actions">
        <button type="button" className={dirty ? 'primary small' : 'ghost-button small'} disabled={busy || !dirty} onClick={() => onSave({ kind, round, session, date, time, remote })}>{session ? '저장' : '등록'}</button>
        {session && <button type="button" className="text-button danger-text" disabled={busy} onClick={() => onRemove(session, label, hasReport)}>삭제</button>}
      </span>
    </> : <span className="plan-wait fine-print">앞 회차를 먼저 등록하세요</span>}
  </li>;
}

// IR-DECK(디자인): 진행했으면 날짜와 함께 체크 → 청구내역 '2. 컨설팅' 탭 IR-DECK 칸으로 청구된다.
function DeckRow({ company, busy, onSave }) {
  const saved = company.ir_deck_on || '';
  const [done, setDone] = useState(!!saved), [date, setDate] = useState(saved);
  useEffect(() => { setDone(!!saved); setDate(saved); }, [saved]);
  const next = done ? date : '';
  const dirty = next !== saved && (!done || !!date);
  return <li className={'plan-slot deck' + (saved ? ' set' : '')}>
    <span className="plan-slot-label"><b>IR-DECK 디자인</b><small>{saved ? `${saved} (${weekday(saved)}) 진행 · 청구 대상` : '아직 안 함'}</small></span>
    <input type="date" aria-label="IR-DECK 디자인 진행일" value={date} onChange={event => { setDate(event.target.value); if (event.target.value) setDone(true); }} disabled={busy} />
    <span className="plan-deck-note fine-print">디자인을 진행했으면 체크</span>
    <label className="plan-remote"><input type="checkbox" checked={done} onChange={event => { setDone(event.target.checked); if (event.target.checked && !date) setDate(koreaDate()); }} disabled={busy} /> 진행함</label>
    <span className="plan-actions">
      <button type="button" className={dirty ? 'primary small' : 'ghost-button small'} disabled={busy || !dirty} onClick={() => onSave(next || null)}>저장</button>
    </span>
  </li>;
}

export default function SessionPlanner({ company, session: auth, onToast, onChanged }) {
  const [sessions, setSessions] = useState(null), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const load = useCallback(async () => {
    try { setSessions(await apiRequest(auth, `/companies/${company.id}/sessions`) || []); }
    catch (problem) { setSessions([]); setError(problem.message || '일정을 불러오지 못했어요.'); }
  }, [auth, company.id]);
  useEffect(() => { load(); }, [load]);
  const find = (kind, round) => (sessions || []).find(item => item.kind === kind && Number(item.round_number) === round);

  async function save({ kind, round, session, date, time, remote }) {
    setBusy(true); setError('');
    try {
      if (session) await apiRequest(auth, `/sessions/${session.id}`, { method: 'PATCH', body: { scheduled_on: date || null, scheduled_time: time || null, remote } });
      else {
        const problem = sessionError({ kind, round_number: round, scheduled_on: date }, sessions || []);
        if (problem) throw new Error(problem);
        await apiRequest(auth, `/companies/${company.id}/sessions`, { method: 'POST', body: { kind, round_number: round, scheduled_on: date || null, scheduled_time: time || null, remote } });
      }
      await load(); await onChanged?.();
      onToast?.(`${kind === 'diagnosis' ? '기업진단' : `맞춤형 컨설팅 ${round}회`} 일정을 ${session ? '고쳤어요' : '등록했어요'}. 캘린더에도 보여요.`);
    } catch (problem) { setError(problem.message || '저장하지 못했어요.'); }
    finally { setBusy(false); }
  }
  async function remove(session, label, hasReport) {
    const warn = hasReport ? '\n이 회차에는 올린 보고서가 있어요. 삭제하면 보고서 연결도 사라져요.' : '';
    if (!window.confirm(`${label} 일정을 삭제할까요?${warn}`)) return;
    setBusy(true); setError('');
    try { await apiRequest(auth, `/sessions/${session.id}`, { method: 'DELETE' }); await load(); await onChanged?.(); onToast?.(`${label} 일정을 삭제했어요.`); }
    catch (problem) { setError(problem.message || '삭제하지 못했어요.'); }
    finally { setBusy(false); }
  }

  async function saveDeck(day) {
    setBusy(true); setError('');
    try { await setIrDeck(auth, company.id, day); await onChanged?.(); onToast?.(day ? `IR-DECK 디자인 진행(${day})을 저장했어요. 보고·정산 청구내역에 들어가요.` : 'IR-DECK 디자인 진행을 지웠어요.'); }
    catch (problem) { setError(problem.message || '저장하지 못했어요.'); }
    finally { setBusy(false); }
  }
  const abandoned = company.status === '포기';
  return <div className="session-planner">
    <div className="plan-head"><h3>기업진단 · 맞춤형 컨설팅 일정</h3><small>여기서 잡으면 캘린더·컨설턴트 일정에 바로 들어가요. 비대면·IR-DECK 디자인 체크는 보고·정산 청구내역에 그대로 반영돼요.</small></div>
    {abandoned ? <p className="fine-print">포기 처리된 경영체라 일정을 잡을 수 없어요.</p>
      : sessions === null ? <p className="fine-print">일정 불러오는 중…</p>
      : <ul className="plan-slots">{SLOTS.map(([kind, round, label]) => <SlotRow key={slotKey(kind, round)} label={label} kind={kind} round={round} session={find(kind, round)} busy={busy}
          canAdd={kind === 'diagnosis' || round === 1 || !!find(kind, round - 1)} onSave={save} onRemove={remove} />)}
          <DeckRow company={company} busy={busy} onSave={saveDeck} /></ul>}
    {error && <p className="alert error" role="alert">{error}</p>}
  </div>;
}

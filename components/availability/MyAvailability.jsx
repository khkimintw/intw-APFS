'use client';
// 컨설턴트 본인(또는 팀장·관리자가 그 사람 대신)의 '컨설팅 가능한 날짜' 고르기. 이번 달·다음 달, 날짜를 눌러 켜고 끈다.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiRequest } from '../../modules/api';
import { addMonths, kstToday, lastRequestAt, needsUpdate, weekdaysOf } from '../../modules/availability';
import { formatDateTime } from '../../modules/format';
import AvailabilityCalendar from './AvailabilityCalendar';
import './availability.css';

export default function MyAvailability({ session, consultantId = null, name = '', marks = {}, compact = false, onSaved, onLater }) {
  const today = kstToday(), months = useMemo(() => [today.slice(0, 7), addMonths(today.slice(0, 7), 1)], [today]);
  const [month, setMonth] = useState(months[0]);
  const [saved, setSaved] = useState(null); // { [month]: { days:Set, note, updated_at } }
  const [draft, setDraft] = useState({});
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [done, setDone] = useState('');
  const myId = consultantId;

  const load = useCallback(async () => {
    try {
      const rows = await apiRequest(session, `/availability?from=${months[0]}&to=${months[1]}`) || [];
      const mine = rows.filter(row => row.consultant_id === myId);
      const next = {};
      for (const m of months) { const row = mine.find(item => item.month === m); next[m] = { days: new Set((row?.days || []).map(d => String(d).slice(0, 10))), note: row?.note || '', updated_at: row?.updated_at || null }; }
      setSaved(next); setDraft(Object.fromEntries(months.map(m => [m, { days: new Set(next[m].days), note: next[m].note }]))); setError('');
    } catch (problem) { setError(problem.message || '가능 날짜를 불러오지 못했어요.'); setSaved({}); }
  }, [session, months, myId]);
  useEffect(() => { load(); }, [load]);

  const cur = draft[month] || { days: new Set(), note: '' };
  const dirty = saved && months.some(m => { const a = saved[m], b = draft[m]; if (!a || !b) return false; if (a.note !== b.note || a.days.size !== b.days.size) return true; for (const d of a.days) if (!b.days.has(d)) return true; return false; });
  const rows = saved ? months.map(m => ({ updated_at: saved[m]?.updated_at })) : [];
  const stale = saved && needsUpdate(rows);
  const lastAt = rows.reduce((max, row) => (row.updated_at && row.updated_at > max ? row.updated_at : max), '');
  const setDays = fn => setDraft(old => ({ ...old, [month]: { ...old[month], days: fn(new Set(old[month]?.days || [])) } }));
  const toggle = date => setDays(set => { if (set.has(date)) set.delete(date); else set.add(date); return set; });
  const toggleMany = (dates, on) => setDays(set => { for (const date of dates) { if (on) set.add(date); else set.delete(date); } return set; });

  async function save() {
    if (busy) return;
    setBusy(true); setError(''); setDone('');
    try {
      for (const m of months) {
        const a = saved[m], b = draft[m];
        const changed = !a?.updated_at || a.note !== b.note || a.days.size !== b.days.size || [...a.days].some(d => !b.days.has(d)) || stale;
        if (changed) await apiRequest(session, '/availability', { method: 'PUT', body: { consultant_id: myId, month: m, days: [...b.days].sort(), note: b.note } });
      }
      await load();
      const total = months.reduce((n, m) => n + (draft[m]?.days.size || 0), 0);
      setDone(myId && name ? `${name}님 가능 날짜를 저장했어요.` : `저장했어요. 두 달 동안 ${total}일 가능으로 팀장에게 보여요.`);
      onSaved?.();
    } catch (problem) { setError(problem.message || '저장하지 못했어요.'); }
    finally { setBusy(false); }
  }

  const left = weekdaysOf(month).filter(date => date >= today);
  return <section className={`avail-card${compact ? ' compact' : ''}`} aria-labelledby="avail-title">
    <header className="avail-card-head">
      <div>
        <h2 id="avail-title">{name ? `${name}님 컨설팅 가능 날짜` : '컨설팅 가능한 날짜'}</h2>
        <p>가능한 날을 눌러 고르세요. 팀장이 이 날짜를 보고 경영체를 배정해요. 매주 월요일 오전 9시에 갱신 알림이 와요.</p>
      </div>
      {saved && <span className={`avail-status ${stale ? 'warn' : 'ok'}`}>{stale ? (lastAt ? `이번 주 갱신 전 · 마지막 ${formatDateTime(lastAt)}` : '아직 한 번도 안 적었어요') : `이번 주 갱신 완료 ✓ ${formatDateTime(lastAt)}`}</span>}
    </header>
    <div className="avail-months" role="tablist" aria-label="달 고르기">{months.map(m => <button key={m} type="button" role="tab" aria-selected={m === month} className={m === month ? 'on' : ''} onClick={() => setMonth(m)}>
      <b>{Number(m.slice(5))}월</b><small>{draft[m]?.days.size || 0}일 가능</small></button>)}</div>
    {saved === null ? <p className="fine-print" role="status">불러오는 중…</p> : <>
      <AvailabilityCalendar month={month} selected={cur.days} today={today} marks={marks} onToggle={toggle} onToggleMany={toggleMany} />
      <div className="avail-tools">
        <button type="button" className="text-button" disabled={!left.length} onClick={() => toggleMany(left, true)}>남은 평일 모두</button>
        <button type="button" className="text-button" disabled={!cur.days.size} onClick={() => setDays(set => { for (const d of [...set]) if (d >= today) set.delete(d); return set; })}>이 달 비우기</button>
        <span className="avail-legend"><i className="on" />가능<i className="today" />오늘{Object.keys(marks).length > 0 && <><i className="mark" />잡힌 일정</>}</span>
      </div>
      <label className="avail-note">메모 <small>(선택)</small><input value={cur.note} maxLength={200} placeholder="예: 오전만 가능, 지방 출장 가능, 18일은 오후만" onChange={event => setDraft(old => ({ ...old, [month]: { ...old[month], note: event.target.value } }))} /></label>
    </>}
    {error && <p className="alert error" role="alert">{error}</p>}
    {done && <p className="alert ok" role="status">{done}</p>}
    <footer className="avail-actions">
      {onLater && <button type="button" onClick={onLater}>{name ? "닫기" : "나중에"}</button>}
      <button type="button" className="primary" disabled={busy || saved === null || (!dirty && !stale)} onClick={save}>{busy ? '저장 중…' : dirty ? '저장하기' : stale ? '이대로 이번 주 확인' : '저장됨'}</button>
    </footer>
  </section>;
}

/** 로그인·월요일 9시 이후 처음 들어왔을 때, 이번 주에 아직 갱신 안 했으면 띄우는 창(이번 주에 '나중에'를 누르면 다시 안 띄움) */
export function AvailabilityPrompt({ session, consultantId, marks }) {
  const [open, setOpen] = useState(false);
  const key = 'apfs-avail-later:' + lastRequestAt();
  useEffect(() => {
    if (!consultantId) return undefined;
    let alive = true;
    try { if (localStorage.getItem(key)) return undefined; } catch { /* 저장소 없음 */ }
    const months = [kstToday().slice(0, 7), addMonths(kstToday().slice(0, 7), 1)];
    apiRequest(session, `/availability?from=${months[0]}&to=${months[1]}`).then(rows => { if (alive && needsUpdate((rows || []).filter(row => row.consultant_id === consultantId))) setOpen(true); }).catch(() => {});
    return () => { alive = false; };
  }, [session, consultantId, key]);
  if (!open) return null;
  const later = () => { try { localStorage.setItem(key, '1'); } catch { /* 무시 */ } setOpen(false); };
  return <div className="modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) later(); }}>
    <div className="edit-modal avail-modal" role="dialog" aria-modal="true" aria-label="이번 주 컨설팅 가능 날짜">
      <MyAvailability session={session} consultantId={consultantId} marks={marks} compact onSaved={() => setTimeout(() => setOpen(false), 900)} onLater={later} />
    </div>
  </div>;
}

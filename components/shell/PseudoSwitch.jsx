'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../AppProvider';
import { personaList } from '../../modules/teamScope';
import { readPseudoData, writePseudoData, resetPseudoData, pseudoSeedData, pseudoUserRecordCount } from '../../modules/pseudoApi';
import { resetSharedPseudo, restoreSharedPseudo, listPseudoBackups } from '../../modules/pseudoSync';
import { hasRealRoster, stripRealRoster } from '../../modules/pseudoRealRoster';
import { apiRequest } from '../../modules/api';

const LABEL = { admin: '관리자', user: '사용자' };
const UNDO_REASONS = new Set(['예시로 되돌리기', '더미 데이터 비우기', '더미 데이터 다시 넣기']);
// 가상 화면 미리보기 전환. 실제 데이터와 분리된 브라우저 전용 모드다.
// '보는 사람'을 고르면(관리자 · 팀장 · 컨설턴트 · 경영체 계정) 그 사람이 보는 화면 그대로 그린다. 실제 계정으로 들어가는 것이 아니다.
// 업무 중 실수로 눌리지 않도록 작은 버튼 하나만 보이고, 눌러서 펼친 뒤에 고른다.
export default function PseudoSwitch({ pseudoMode, setPseudoMode, canExit = true, onChange }) {
  const { setPseudoPersona, pseudoAs, profile, actualProfile, liveSession, previewOnly, refreshPseudoProfile, pseudoShare } = useApp();
  const shared = !!pseudoShare?.shared;
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false), [note, setNote] = useState('');
  // 공유 가상 데이터 백업(되돌리기 전 자동 백업). 24시간 안의 마지막 되돌리기는 '되돌리기 취소'로 바로 되살린다.
  const [backups, setBackups] = useState(null);
  useEffect(() => { if (open && shared && backups === null) listPseudoBackups().then(rows => setBackups(rows || [])).catch(() => setBackups([])); }, [open, shared, backups]);
  const recent = (backups || []).filter(row => Date.now() - Date.parse(row.created_at) < 7 * 86400000).slice(0, 5);
  const undoable = recent.find(row => UNDO_REASONS.has(row.reason) && Date.now() - Date.parse(row.created_at) < 86400000);
  async function restore(row) {
    if (!window.confirm(`${new Date(row.created_at).toLocaleString('ko-KR')} 백업(${row.record_count}건)으로 공유 가상 데이터를 되살릴까요?\n모든 관리자 가상 화면이 그때 상태로 바뀌어요. 지금 상태도 먼저 백업해 둬요.`)) return;
    setBusy(true); setNote('');
    try { const out = await restoreSharedPseudo(row.id); setNote(`되살렸어요: ${out?.restored ?? row.record_count}건.`); refreshPseudoProfile?.(); setBackups(null); }
    catch (problem) { setNote(problem.message); } finally { setBusy(false); }
  }
  const [tick, setTick] = useState(0);
  const rootRef = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = event => { if (rootRef.current && !rootRef.current.contains(event.target)) setOpen(false); };
    const esc = event => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', close); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, [open]);
  // 고를 수 있는 사람은 네 가지로만 줄인다: 관리자 · 소유자 · 헤드 컨설턴트(팀장) · 개인 컨설턴트(팀원).
  const choices = useMemo(() => {
    if (!open) return [];
    try {
      const d = readPseudoData(), list = personaList(d.profiles, d.consultants);
      const roleOf = id => d.profiles.find(item => item.id === id)?.role;
      return [
        ['관리자', list.find(item => item.kind === 'admin' && roleOf(item.id) === 'admin')],
        ['소유자', list.find(item => item.kind === 'admin' && roleOf(item.id) === 'host')],
        ['헤드 컨설턴트', list.find(item => item.kind === 'head')],
        ['개인 컨설턴트', list.find(item => item.kind === 'consultant' && item.team && item.team !== '팀 미정') || list.find(item => item.kind === 'consultant')],
      ].filter(([, persona]) => persona);
    } catch { return []; }
  }, [open, tick]);
  const pick = mode => { setOpen(false); setPseudoMode(mode); onChange?.(mode); };
  const pickPersona = persona => { setOpen(false); setPseudoPersona(persona); onChange?.(persona.kind === 'admin' ? 'admin' : 'user'); };
  const realAdmin = !previewOnly && ['host', 'admin'].includes(actualProfile?.role) && !!liveSession?.access_token;
  // 가상 화면에는 실제 명단을 두지 않는다. 예전에 복사해 둔 실제 명단이 남아 있으면 걷어낸다(사람이 가상 화면에서 만든 기록은 남김).
  const [realLeft, setRealLeft] = useState(false);
  useEffect(() => { try { setRealLeft(hasRealRoster(readPseudoData())); } catch { setRealLeft(false); } }, [open, tick]);
  useEffect(() => {
    if (!pseudoMode || (shared && !realAdmin)) return;
    try { const data = readPseudoData(); if (hasRealRoster(data)) { writePseudoData(stripRealRoster(data)); setTick(n => n + 1); refreshPseudoProfile?.(); setNote('가상 화면에 남아 있던 실제 명단을 걷어냈어요. 가상 예시 팀만 남았어요.'); } } catch { /* 다음에 다시 */ }
  }, [pseudoMode, shared, realAdmin]); // eslint-disable-line react-hooks/exhaustive-deps
  function clearReal() {
    if (!window.confirm('가상 화면에서 실제 명단(팀·컨설턴트·경영체 이름)을 걷어낼까요? 가상 화면에서 직접 만든 기록은 남아요.')) return;
    writePseudoData(stripRealRoster(readPseudoData())); setTick(n => n + 1); refreshPseudoProfile?.(); setNote('실제 명단을 걷어냈어요.');
  }
  async function resetSample() {
    if (!shared) {
      if (!window.confirm('가상 화면 데이터를 처음(빈) 상태로 되돌릴까요? 가상 계정만 남고 연습 기록은 모두 지워져요. (이 브라우저에만 저장된 연습 데이터)')) return;
      resetPseudoData(); setTick(n => n + 1); refreshPseudoProfile?.(); setNote('처음(빈) 상태로 되돌렸어요.'); return;
    }
    // 공유 가상 데이터: 실제 관리자만, 서버에 먼저 백업하고 되돌린다(24시간 안에 '되돌리기 취소').
    if (!realAdmin) { setNote('공유 가상 데이터는 관리자만 처음 상태로 되돌릴 수 있어요.'); return; }
    const mine = pseudoUserRecordCount();
    if (!window.confirm(`공유 가상 데이터를 처음(빈) 상태로 되돌릴까요? 가상 계정만 남아요.\n모든 관리자의 가상 화면이 함께 바뀌어요. 사람이 추가·수정한 기록 ${mine}건이 화면에서 사라져요.\n되돌리기 전에 서버에 백업하고, 24시간 안에는 '되돌리기 취소'로 되살릴 수 있어요.`)) return;
    setBusy(true); setNote('');
    try { await resetSharedPseudo(pseudoSeedData()); setTick(n => n + 1); refreshPseudoProfile?.(); setBackups(null); setNote('처음(빈) 상태로 되돌렸어요. 백업해 뒀어요.'); }
    catch (problem) { setNote(problem.message); } finally { setBusy(false); }
  }
  const current = pseudoMode ? (pseudoAs ? profile?.display_name : LABEL[pseudoMode]) : null;
  return <div className={`pseudo-mini${pseudoMode ? ' on' : ''}`} ref={rootRef}>
    <div className="pseudo-mini-row">
      <button type="button" className="pseudo-mini-toggle" aria-expanded={open} aria-controls="pseudo-mini-menu" title="테스트용 가상 화면 (실제 데이터와 분리)" onClick={() => setOpen(!open)}>
        <i aria-hidden="true" />{pseudoMode ? `가상 화면 · ${current}` : '가상 화면 테스트'}<span aria-hidden="true">{open ? '▴' : '▾'}</span>
      </button>
      {pseudoMode && canExit && <button type="button" className="pseudo-mini-exit" onClick={() => pick(null)}>나가기</button>}
    </div>
    {open && <div className="pseudo-mini-menu" id="pseudo-mini-menu" role="group" aria-label="가상 화면 선택">
      <small>{shared ? '관리자끼리 함께 쓰는 연습 화면이에요(실제 데이터와 따로). 고른 사람의 화면 그대로 보여요.' : '이 브라우저에만 저장되는 연습 화면이에요. 고른 사람의 화면 그대로 보여요.'}</small>
      {choices.map(([label, persona]) => <button type="button" key={label} aria-pressed={pseudoAs === persona.id} onClick={() => pickPersona(persona)}>{label}<em>{persona.kind === 'admin' ? persona.name : persona.team || persona.name}</em></button>)}
      {!choices.length && ['admin', 'user'].map(mode => <button type="button" key={mode} aria-pressed={pseudoMode === mode} onClick={() => pick(mode)}>{LABEL[mode]} 화면으로 보기</button>)}
      <div className="pseudo-mini-tools">
        {realLeft && (!shared || realAdmin) && <button type="button" className="text-button" disabled={busy} onClick={clearReal}>실제 명단 걷어내기</button>}
        {(!shared || realAdmin) && <button type="button" className="text-button" disabled={busy} onClick={resetSample}>처음 상태로 비우기</button>}
        {shared && realAdmin && undoable && <button type="button" className="text-button" disabled={busy} onClick={() => restore(undoable)}>되돌리기 취소</button>}
      </div>
      {shared && realAdmin && recent.length > 0 && <details className="pseudo-backups"><summary>공유 가상 데이터 백업 {recent.length}개</summary>
        {recent.map(row => <button type="button" key={row.id} className="text-button" disabled={busy} onClick={() => restore(row)}>{new Date(row.created_at).toLocaleString('ko-KR')} · {row.reason} · {row.record_count}건 되살리기</button>)}
      </details>}
      {note && <small role="status">{note}</small>}
      {pseudoMode && canExit && <button type="button" className="pseudo-return" onClick={() => pick(null)}>운영 화면으로 돌아가기</button>}
    </div>}
  </div>;
}

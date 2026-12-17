'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../AppProvider';
import { personaList } from '../../modules/teamScope';
import { readPseudoData, writePseudoData, resetPseudoData } from '../../modules/pseudoApi';
import { buildRealRosterData } from '../../modules/pseudoRealRoster';
import { apiRequest } from '../../modules/api';

const LABEL = { admin: '관리자', user: '사용자' };
// 가상 화면 미리보기 전환. 실제 데이터와 분리된 브라우저 전용 모드다.
// '보는 사람'을 고르면(관리자 · 팀장 · 컨설턴트 · 경영체 계정) 그 사람이 보는 화면 그대로 그린다. 실제 계정으로 들어가는 것이 아니다.
// 업무 중 실수로 눌리지 않도록 작은 버튼 하나만 보이고, 눌러서 펼친 뒤에 고른다.
export default function PseudoSwitch({ pseudoMode, setPseudoMode, canExit = true, onChange }) {
  const { setPseudoPersona, pseudoAs, profile, actualProfile, liveSession, previewOnly, refreshPseudoProfile } = useApp();
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false), [note, setNote] = useState('');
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
  async function copyReal() {
    if (!window.confirm('실제 명단 구조(팀·팀장·컨설턴트 이름, 경영체 이름·배정·회차 일정)를 이 브라우저의 가상 화면에 복사할까요?\n연락처·이메일·주소·메모는 가져오지 않고, 실제 DB에는 아무것도 쓰지 않아요.\n지금 가상 화면 연습 데이터는 바뀌어요.')) return;
    setBusy(true); setNote('');
    try {
      const team = await apiRequest(liveSession, '/team');
      if (!team?.admin) throw Error('관리자만 실제 명단을 복사할 수 있어요.');
      const next = buildRealRosterData(readPseudoData(), team);
      writePseudoData(next); setTick(n => n + 1); refreshPseudoProfile?.();
      setNote(`복사했어요: 컨설턴트 ${next.realRoster.consultants}명 · 경영체 ${next.realRoster.companies}곳 · 회차 ${next.realRoster.sessions}건. 위에서 보는 사람을 고르세요.`);
      if (!pseudoMode) setPseudoMode('admin');
    } catch (problem) { setNote(problem.message); } finally { setBusy(false); }
  }
  function resetSample() {
    if (!window.confirm('가상 화면 데이터를 처음 예시로 되돌릴까요? (이 브라우저에만 저장된 연습 데이터)')) return;
    resetPseudoData(); setTick(n => n + 1); refreshPseudoProfile?.(); setNote('예시 데이터로 되돌렸어요.');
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
      <small>이 브라우저에만 저장되는 연습 화면이에요. 고른 사람의 화면 그대로 보여요.</small>
      {choices.map(([label, persona]) => <button type="button" key={label} aria-pressed={pseudoAs === persona.id} onClick={() => pickPersona(persona)}>{label}<em>{persona.kind === 'admin' ? persona.name : persona.team || persona.name}</em></button>)}
      {!choices.length && ['admin', 'user'].map(mode => <button type="button" key={mode} aria-pressed={pseudoMode === mode} onClick={() => pick(mode)}>{LABEL[mode]} 화면으로 보기</button>)}
      <div className="pseudo-mini-tools">
        {realAdmin && <button type="button" className="text-button" disabled={busy} onClick={copyReal}>{busy ? '복사 중…' : '실제 명단으로 채우기'}</button>}
        <button type="button" className="text-button" onClick={resetSample}>예시로 되돌리기</button>
      </div>
      {note && <small role="status">{note}</small>}
      {pseudoMode && canExit && <button type="button" className="pseudo-return" onClick={() => pick(null)}>운영 화면으로 돌아가기</button>}
    </div>}
  </div>;
}

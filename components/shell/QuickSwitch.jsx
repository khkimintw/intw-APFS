'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useApp } from '../AppProvider';
import Icon from '../Icons';
import { personaList, PERSONA_LABEL } from '../../modules/teamScope';
import { readPseudoData } from '../../modules/pseudoApi';

// 관리자용 빠른 이동: 운영 화면 · 컨설턴트 관리 · 권한 · 팀장 변경 내역 · 가상 화면(보는 사람)을 한 곳에서.
// 가상 화면은 브라우저 안의 연습 데이터일 뿐, 실제 계정으로 들어가는 것이 아니다.
export default function QuickSwitch() {
  const { actualProfile, pseudoMode, setPseudoMode, setPseudoPersona, previewOnly } = useApp();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = event => { if (ref.current && !ref.current.contains(event.target)) setOpen(false); };
    const esc = event => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', close); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, [open]);
  const people = useMemo(() => { if (!open) return []; try { const d = readPseudoData(); return personaList(d.profiles, d.consultants).filter(item => ['admin', 'head', 'consultant'].includes(item.kind)); } catch { return []; } }, [open]);
  if (!(previewOnly || ['host', 'admin'].includes(actualProfile?.role))) return null;
  const go = href => { setOpen(false); if (pseudoMode && !previewOnly) setPseudoMode(null); router.push(href); };
  const as = persona => { setOpen(false); setPseudoPersona(persona); router.push('/'); };
  return <div className="quick-switch-wrap" ref={ref} style={{ position: 'relative' }}>
    <button type="button" className="util-link" aria-expanded={open} onClick={() => setOpen(!open)}><Icon name="assign" size={16} /><span className="hide-narrow">빠른 이동</span></button>
    {open && <div className="quick-switch-menu pseudo-mini-menu" role="menu" style={{ position: 'absolute', right: 0, top: '110%', zIndex: 50, minWidth: 240, background: '#fff' }}>
      <div className="pseudo-persona-group"><b>운영</b>
        <button type="button" onClick={() => go('/')}>운영 화면</button>
        <button type="button" onClick={() => go('/?s=team')}>컨설턴트 관리(팀 현황)</button>
        <button type="button" onClick={() => go('/admin/accounts?tab=access')}>권한 한눈에</button>
        <button type="button" onClick={() => go('/admin/activity?heads=1')}>팀장 변경 내역</button>
      </div>
      <div className="pseudo-persona-group"><b>가상 화면으로 보기</b>
        {people.slice(0, 14).map(persona => <button type="button" key={persona.id} onClick={() => as(persona)}>{persona.name}<em>{PERSONA_LABEL[persona.kind]}{persona.team && persona.kind !== 'head' ? ` · ${persona.team}` : ''}</em></button>)}
        {people.length > 14 && <small>나머지는 왼쪽 아래 ‘가상 화면’에서 골라요.</small>}
        {pseudoMode && !previewOnly && <button type="button" onClick={() => go('/')}>가상 화면 나가기</button>}
      </div>
    </div>}
  </div>;
}

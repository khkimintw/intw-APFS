'use client';
import { useEffect, useRef, useState } from 'react';
const LABEL = { admin: '관리자', user: '사용자' };
// 가상 화면 미리보기 전환. 실제 데이터와 분리된 브라우저 전용 모드다.
// 업무 중 실수로 눌리지 않도록 작은 버튼 하나만 보이고, 눌러서 펼친 뒤에 화면을 고른다(두 번 눌러야 들어간다).
export default function PseudoSwitch({ pseudoMode, setPseudoMode, canExit = true, onChange }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = event => { if (rootRef.current && !rootRef.current.contains(event.target)) setOpen(false); };
    const esc = event => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', close); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, [open]);
  const pick = mode => { setOpen(false); setPseudoMode(mode); onChange?.(mode); };
  return <div className={`pseudo-mini${pseudoMode ? ' on' : ''}`} ref={rootRef}>
    <div className="pseudo-mini-row">
      <button type="button" className="pseudo-mini-toggle" aria-expanded={open} aria-controls="pseudo-mini-menu" title="테스트용 가상 화면 (실제 데이터와 분리)" onClick={() => setOpen(!open)}>
        <i aria-hidden="true" />{pseudoMode ? `가상 화면 · ${LABEL[pseudoMode]}` : '가상 화면 테스트'}<span aria-hidden="true">{open ? '▴' : '▾'}</span>
      </button>
      {pseudoMode && canExit && <button type="button" className="pseudo-mini-exit" onClick={() => pick(null)}>나가기</button>}
    </div>
    {open && <div className="pseudo-mini-menu" id="pseudo-mini-menu" role="group" aria-label="가상 화면 선택">
      <small>이 브라우저에만 저장되는 연습 화면이에요.</small>
      {['admin', 'user'].map(mode => <button type="button" key={mode} aria-pressed={pseudoMode === mode} onClick={() => pick(mode)}>{LABEL[mode]} 화면으로 보기</button>)}
      {pseudoMode && canExit && <button type="button" className="pseudo-return" onClick={() => pick(null)}>운영 화면으로 돌아가기</button>}
    </div>}
  </div>;
}

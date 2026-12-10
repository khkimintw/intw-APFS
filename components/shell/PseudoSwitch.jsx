'use client';
const LABEL = { admin: '관리자', user: '사용자', manager: '기획실' };
// 가상 화면 미리보기 전환. 실제 데이터와 분리된 브라우저 전용 모드다.
export default function PseudoSwitch({ pseudoMode, setPseudoMode, canExit = true, onChange }) {
  const pick = mode => { setPseudoMode(mode); onChange?.(mode); };
  return <div className="pseudo-switch" aria-label="가상 화면 미리보기">
    <small>{pseudoMode ? '가상 화면 전환' : '화면 미리보기'}</small>
    <div className="seg seg-small" role="group">
      {['admin', 'user', 'manager'].map(mode => <button type="button" key={mode} aria-pressed={pseudoMode === mode} onClick={() => pick(mode)}>{LABEL[mode]}</button>)}
    </div>
    {pseudoMode && canExit && <button type="button" className="text-button pseudo-return" onClick={() => pick(null)}>운영 화면으로 돌아가기</button>}
  </div>;
}

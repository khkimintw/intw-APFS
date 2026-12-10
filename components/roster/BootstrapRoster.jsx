'use client';
import { useEffect, useState } from 'react';
import { apiRequest } from '../../modules/api';

// 원본 엑셀의 "진단 컨설턴트" 이름으로 명단을 만든다. 미리보기 → 확인 순서이고, 확정 전에는 아무것도 저장하지 않는다.
export default function BootstrapRoster({ session, onClose, onDone }) {
  const [data, setData] = useState(null), [error, setError] = useState(''), [assign, setAssign] = useState(true), [busy, setBusy] = useState(false), [picked, setPicked] = useState(null);
  useEffect(() => {
    let alive = true;
    apiRequest(session, '/consultants/bootstrap').then(out => { if (alive) { setData(out); setPicked(new Set((out.names || []).filter(item => !item.exists).map(item => item.name))); } })
      .catch(problem => { if (alive) setError(problem.message); });
    return () => { alive = false; };
  }, [session]);
  useEffect(() => { const esc = event => { if (event.key === 'Escape' && !busy) onClose(); }; window.addEventListener('keydown', esc); return () => window.removeEventListener('keydown', esc); }, [busy, onClose]);
  const names = data?.names || [];
  const chosen = names.filter(item => picked?.has(item.name));
  const toggle = name => setPicked(current => { const next = new Set(current); if (next.has(name)) next.delete(name); else next.add(name); return next; });
  async function apply() {
    setBusy(true); setError('');
    try { const out = await apiRequest(session, '/consultants/bootstrap', { method: 'POST', body: { names: chosen.map(item => item.name), assign } }); await onDone(out); }
    catch (problem) { setError(problem.message); setBusy(false); }
  }
  return <div className="modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <div className="edit-modal" role="dialog" aria-modal="true" aria-labelledby="bootstrap-title">
      <h2 id="bootstrap-title">원본 엑셀의 진단 컨설턴트로 명단 만들기</h2>
      <p className="muted">엑셀의 “진단 컨설턴트” 열에 적힌 이름으로 명단을 만들어요. 이름만 등록하고, 이메일·정원은 나중에 명단에서 채워요. ‘없음’·‘기업진단’은 제외했어요.</p>
      {error && <p className="alert error" role="alert">{error}</p>}
      {!data && !error && <p className="empty" role="status">불러오는 중…</p>}
      {data && !names.length && <p className="empty">원본에 적힌 진단 컨설턴트 이름이 없어요.</p>}
      {names.length > 0 && <>
        <div className="table-wrap"><table className="view-table"><thead><tr><th scope="col"><span className="sr-only">선택</span></th><th scope="col">이름</th><th scope="col">경영체</th><th scope="col">상태</th></tr></thead>
          <tbody>{names.map(item => <tr key={item.name}><td><input type="checkbox" aria-label={`${item.name} 선택`} checked={!!picked?.has(item.name)} disabled={busy} onChange={() => toggle(item.name)} /></td><td><b>{item.name}</b></td><td>{item.count}곳</td><td>{item.exists ? <span className="pill">이미 명단에 있음</span> : <span className="pill green">새로 등록</span>}</td></tr>)}</tbody></table></div>
        <label className="check-row"><input type="checkbox" checked={assign} disabled={busy} onChange={event => setAssign(event.target.checked)} /> 이 이름의 경영체도 함께 배정 (선택한 {chosen.reduce((sum, item) => sum + item.count, 0)}곳 중 아직 담당이 없는 곳만)</label>
        <p className="hint">{assign ? '확정하면 명단 등록과 배정이 함께 저장돼요. 안내 메일은 보내지 않아요.' : '명단만 만들고 배정은 하지 않아요.'}</p>
      </>}
      <div className="modal-actions"><button type="button" onClick={onClose} disabled={busy}>닫기</button><button type="button" className="primary" disabled={busy || !chosen.length} onClick={apply}>{busy ? '만드는 중…' : `${chosen.length}명 명단 만들기`}</button></div>
    </div>
  </div>;
}

'use client';
import { useMemo, useState } from 'react';
import { parseRosterText, splitNewRows } from '../../modules/consultants';

// 엑셀에서 복사한 명단을 붙여 넣어 한 번에 올린다. 열 순서: 이름, 이메일, 연락처, 팀, 지역, 전문분야, 정원 (머리글이 있으면 머리글 기준).
export default function RosterPaste({ existing, onImport, onClose }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const parsed = useMemo(() => parseRosterText(text), [text]);
  const { fresh, duplicate } = useMemo(() => splitNewRows(parsed.rows, existing), [parsed, existing]);
  async function submit() {
    if (!fresh.length || busy) return;
    setBusy(true); setError('');
    try { await onImport(fresh); onClose(true); }
    catch (problem) { setError(problem.message); setBusy(false); }
  }
  return <div className="modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) onClose(false); }}>
    <div className="edit-modal roster-paste" role="dialog" aria-modal="true" aria-labelledby="roster-paste-title">
      <h2 id="roster-paste-title">엑셀에서 붙여넣기</h2>
      <p className="muted">엑셀에서 표를 복사해 아래에 붙여 넣으세요. 열 순서는 <b>이름, 이메일, 연락처, 팀, 지역, 전문분야, 정원</b>이에요. 첫 줄이 머리글이면 머리글 순서를 따라요.</p>
      <textarea value={text} onChange={event => setText(event.target.value)} rows={8} placeholder={'이름\t이메일\t연락처\t팀\t지역\t전문분야\t정원\n김하늘\tsky@example.com\t010-0000-0000\t컨설팅 1팀\t경기, 충남\t스마트농업\t8'} aria-label="붙여넣을 명단" autoFocus />
      {text.trim() && <div className="roster-paste-summary" role="status">
        <b>{fresh.length}명 올릴 수 있어요</b>
        {duplicate.length > 0 && <span> · 이미 있는 이메일 {duplicate.length}명은 건너뛰어요</span>}
        {parsed.errors.length > 0 && <span className="danger"> · 읽지 못한 줄 {parsed.errors.length}개</span>}
        {parsed.errors.length > 0 && <ul>{parsed.errors.slice(0, 4).map(item => <li key={item.line}>{item.line}번째 줄 “{item.text}” — {item.message}</li>)}</ul>}
        {fresh.length > 0 && <div className="table-wrap"><table className="view-table"><thead><tr><th>이름</th><th>팀</th><th>이메일</th><th>지역</th><th>정원</th></tr></thead>
          <tbody>{fresh.slice(0, 8).map((row, index) => <tr key={index}><td>{row.name}</td><td>{row.team || '—'}</td><td>{row.email || '—'}</td><td>{(row.region || []).join(', ') || '—'}</td><td>{row.capacity || 10}</td></tr>)}</tbody></table>
          {fresh.length > 8 && <p className="muted">외 {fresh.length - 8}명</p>}</div>}
      </div>}
      {error && <p className="field-error" role="alert">{error}</p>}
      <div className="modal-actions"><button type="button" onClick={() => onClose(false)}>취소</button><button type="button" className="primary" disabled={!fresh.length || busy} onClick={submit}>{busy ? '올리는 중…' : fresh.length ? `${fresh.length}명 올리기` : '올릴 명단이 없어요'}</button></div>
    </div>
  </div>;
}

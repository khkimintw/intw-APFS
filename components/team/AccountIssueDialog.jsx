'use client';
import { useState } from 'react';
import { apiRequest } from '../../modules/api';

// 로그인 계정 발급(관리자). 아이디는 이름으로 제안하고 고칠 수 있다. 처음 비밀번호는 관리자가 직접 정하고, 받은 사람은 첫 로그인 때 바꾼다.
export default function AccountIssueDialog({ session, consultants, suggest, pattern, onClose, onDone }) {
  const [names, setNames] = useState(() => Object.fromEntries(consultants.map(item => [item.id, suggest(item.name)])));
  const [picked, setPicked] = useState(() => consultants.map(item => item.id));
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);
  const origin = typeof window === 'undefined' ? '' : window.location.origin;
  const chosen = consultants.filter(item => picked.includes(item.id));
  const bad = chosen.filter(item => !pattern.test(names[item.id] || ''));
  const dup = chosen.filter((item, i) => chosen.findIndex(other => names[other.id] === names[item.id]) !== i);
  async function submit(event) {
    event.preventDefault();
    if (!chosen.length || bad.length || dup.length || password.length < 8) return;
    if (!window.confirm(`${chosen.length}명의 로그인 계정을 만들까요?\n모두 같은 처음 비밀번호로 만들어지고, 첫 로그인 때 각자 비밀번호를 바꾸게 돼요.`)) return;
    setBusy(true); setError('');
    try {
      const out = await apiRequest(session, '/team/accounts', { method: 'POST', body: { password, items: chosen.map(item => ({ consultant_id: item.id, username: names[item.id] })) } });
      setResult(out); setPassword(''); await onDone?.();
    } catch (problem) { setError(problem.message); } finally { setBusy(false); }
  }
  const message = result?.done?.length ? [
    '[농금원 투자 전 지원사업 업무 사이트 계정 안내]',
    `접속: ${origin}`,
    ...result.done.map(item => `· ${item.name}님 아이디: ${item.username}`),
    '처음 비밀번호: (따로 알려드린 비밀번호)',
    '로그인 화면에서 아이디와 처음 비밀번호를 넣으면 새 비밀번호로 바꾸는 화면이 나옵니다. 바꾼 뒤 내 프로필에서 아이디·연락처를 고칠 수 있고, 구글 계정도 연결할 수 있어요.',
  ].join('\n') : '';
  return <div className="modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <form className="edit-modal account-issue" role="dialog" aria-modal="true" aria-labelledby="issue-title" onSubmit={submit}>
      <h2 id="issue-title">로그인 계정 발급</h2>
      {!result ? <>
        <p className="fine-print">아이디는 영문 소문자·숫자·. _ - 로 3~30자예요. 받은 분이 나중에 내 프로필에서 바꿀 수 있어요.</p>
        <ul className="account-issue-list">{consultants.map(item => <li key={item.id}>
          <label className="account-issue-pick"><input type="checkbox" checked={picked.includes(item.id)} onChange={event => setPicked(list => event.target.checked ? [...list, item.id] : list.filter(id => id !== item.id))} /> <b>{item.name}</b>{item.is_head && <span className="team-tag head">헤드</span>}</label>
          <input value={names[item.id] || ''} aria-label={`${item.name} 아이디`} disabled={!picked.includes(item.id)} onChange={event => setNames(value => ({ ...value, [item.id]: event.target.value.trim().toLowerCase() }))} className={picked.includes(item.id) && !pattern.test(names[item.id] || '') ? 'invalid' : ''} />
        </li>)}</ul>
        <label className="account-issue-password">처음 비밀번호 (모두 같게, 8자 이상)
          <input type="password" autoComplete="new-password" value={password} minLength={8} required onChange={event => setPassword(event.target.value)} /></label>
        {bad.length > 0 && <p className="alert error">아이디 형식을 확인해 주세요: {bad.map(item => item.name).join(', ')}</p>}
        {dup.length > 0 && <p className="alert error">같은 아이디가 있어요: {dup.map(item => names[item.id]).join(', ')}</p>}
        {error && <p className="alert error" role="alert">{error}</p>}
        <div className="modal-actions"><button type="button" onClick={onClose} disabled={busy}>취소</button><button className="primary" disabled={busy || !chosen.length || bad.length > 0 || dup.length > 0 || password.length < 8}>{busy ? '만드는 중…' : `${chosen.length}명 계정 만들기`}</button></div>
      </> : <>
        <p className="alert info">{result.done.length}명 계정을 만들었어요.{result.failed.length ? ` ${result.failed.length}명은 실패했어요.` : ''}</p>
        {result.failed.length > 0 && <ul className="fine-print">{result.failed.map(item => <li key={item.consultant_id}>{consultants.find(c => c.id === item.consultant_id)?.name}: {item.message}</li>)}</ul>}
        {message && <><label className="account-issue-message">카톡 안내 문구 (비밀번호는 따로 알려 주세요)<textarea readOnly rows={8} value={message} onFocus={event => event.target.select()} /></label>
          <button type="button" className="ghost-button" onClick={() => navigator.clipboard?.writeText(message)}>안내 문구 복사</button></>}
        <div className="modal-actions"><button type="button" className="primary" onClick={onClose}>닫기</button></div>
      </>}
    </form>
  </div>;
}

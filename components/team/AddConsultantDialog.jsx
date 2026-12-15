'use client';
import { useEffect, useMemo, useState } from 'react';
import { apiRequest } from '../../modules/api';
import { KINDS, suggestUsername, USERNAME_RE, COMPANY_LABEL } from '../../modules/team';

// 컨설턴트 추가 + 로그인 계정 만들기.
//  mode 'team'    : 헤드 팀 구성원 추가(헤드 본인 또는 관리자). headId = 들어갈 팀의 헤드.
//  mode 'company' : 경영체가 직접 지정한 단독 컨설턴트(관리자). company = 지정한 경영체. 이미 등록된 경영체 지정 컨설턴트를 고를 수도 있다.
export default function AddConsultantDialog({ session, mode = 'team', headId = null, headName = '', company = null, existing = [], onClose, onDone }) {
  const [pickExisting, setPickExisting] = useState('');
  const [name, setName] = useState(''), [phone, setPhone] = useState('');
  const [username, setUsername] = useState(''), [touched, setTouched] = useState(false);
  const [password, setPassword] = useState('');
  const [kinds, setKinds] = useState(['diagnosis', 'custom']);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [done, setDone] = useState(null);
  useEffect(() => { if (!touched) setUsername(suggestUsername(name)); }, [name, touched]);
  const solo = mode === 'company';
  const reuse = solo && pickExisting;
  const valid = reuse ? kinds.length > 0 : name.trim() && USERNAME_RE.test(username) && password.length >= 8 && (!solo || kinds.length > 0);
  const origin = typeof window === 'undefined' ? '' : window.location.origin;
  const others = useMemo(() => existing.filter(item => item.active !== false), [existing]);
  async function submit(event) {
    event.preventDefault(); if (!valid || busy) return;
    setBusy(true); setError('');
    try {
      if (reuse) {
        for (const kind of kinds) await apiRequest(session, '/team/assignments', { method: 'POST', body: { company_id: company.id, consultant_id: pickExisting, kind } });
        await onDone?.(); onClose(); return;
      }
      const out = await apiRequest(session, '/team/members', { method: 'POST', body: { name: name.trim(), phone: phone.trim(), source: solo ? 'company' : 'team', head_id: solo ? null : headId, username, password, company_id: solo ? company.id : null, kinds: solo ? kinds : null } });
      setPassword(''); setDone(out); await onDone?.();
    } catch (problem) { setError(problem.message); } finally { setBusy(false); }
  }
  const message = done ? [
    '[농금원 투자 전 지원사업 운영관리 사이트 계정 안내]',
    `${done.name}님, 계정을 만들어 드렸습니다.`,
    `접속: ${origin}`,
    `아이디: ${done.username}`,
    '처음 비밀번호: (따로 알려드린 비밀번호)',
    '처음 로그인하면 새 비밀번호를 정하는 화면이 나옵니다.',
    solo ? `담당하시는 경영체(${company?.business_name || ''})의 자료만 보입니다.` : '',
  ].filter(Boolean).join('\n') : '';
  return <div className="modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <form className="edit-modal account-issue" role="dialog" aria-modal="true" aria-labelledby="add-consultant-title" onSubmit={submit}>
      <h2 id="add-consultant-title">{solo ? `${COMPANY_LABEL} 컨설턴트` : `${headName ? `${headName} 팀에 ` : ''}컨설턴트 추가`}</h2>
      {done ? <>
        <p className="alert info">{done.name}님 계정을 만들었어요. 아이디 <b>{done.username}</b></p>
        <label className="account-issue-message">카톡 안내 문구 (비밀번호는 따로 알려 주세요)<textarea readOnly rows={7} value={message} onFocus={event => event.target.select()} /></label>
        <div className="modal-actions"><button type="button" className="ghost-button" onClick={() => navigator.clipboard?.writeText(message)}>안내 문구 복사</button><button type="button" className="primary" onClick={onClose}>닫기</button></div>
      </> : <>
        {solo ? <p className="fine-print"><b>{company?.business_name}</b>이(가) 직접 데려온 컨설턴트예요. 헤드 없이 단독으로 표시되고, 로그인하면 배정된 경영체만 볼 수 있어요.</p>
          : <p className="fine-print">추가한 분은 {headName || '이'} 팀 구성원이 되고 로그인 계정이 함께 만들어져요. 처음 로그인할 때 비밀번호를 바꾸게 돼요.</p>}
        {solo && others.length > 0 && <label className="account-issue-password">이미 등록된 {COMPANY_LABEL} 컨설턴트에서 고르기
          <select value={pickExisting} onChange={event => setPickExisting(event.target.value)}><option value="">새로 등록</option>{others.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
        {!reuse && <>
          <label className="account-issue-password">이름<input required maxLength={40} value={name} onChange={event => setName(event.target.value)} /></label>
          <label className="account-issue-password">연락처 (선택)<input value={phone} inputMode="tel" onChange={event => setPhone(event.target.value)} placeholder="010-0000-0000" /></label>
          <label className="account-issue-password">아이디 (이름 첫소리+성, 고칠 수 있어요)<input required value={username} autoCapitalize="none" spellCheck={false} className={username && !USERNAME_RE.test(username) ? 'invalid' : ''} onChange={event => { setTouched(true); setUsername(event.target.value.trim().toLowerCase()); }} /></label>
          <label className="account-issue-password">처음 비밀번호 (8자 이상, 첫 로그인 때 바꿔요)<input type="password" required minLength={8} autoComplete="new-password" value={password} onChange={event => setPassword(event.target.value)} /></label>
        </>}
        {solo && <fieldset className="team-kinds"><legend>맡는 일</legend>{KINDS.map(([id, label]) => <label key={id}><input type="checkbox" checked={kinds.includes(id)} onChange={event => setKinds(list => event.target.checked ? [...list, id] : list.filter(k => k !== id))} /> {label}</label>)}</fieldset>}
        {error && <p className="alert error" role="alert">{error}</p>}
        <div className="modal-actions"><button type="button" onClick={onClose} disabled={busy}>취소</button><button className="primary" disabled={busy || !valid}>{busy ? '처리 중…' : reuse ? '배정하기' : '추가하고 계정 만들기'}</button></div>
      </>}
    </form>
  </div>;
}

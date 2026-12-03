'use client';
import { useEffect, useState } from 'react';
import { apiRequest } from '../modules/api';

const ROLE = { host: '소유자(host)', admin: '관리자', user: '사용자' };
const PROVIDER = { google: 'Google 계정', email: '이메일·비밀번호' };

export default function ProfileSettings({ session, profile, pseudo, onSaved }) {
  const [name, setName] = useState(profile.display_name || '');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);
  useEffect(() => { setName(profile.display_name || ''); }, [profile.display_name]);

  const email = session?.user?.email || '';
  const provider = session?.user?.app_metadata?.provider;
  const trimmed = name.trim();
  const changed = trimmed !== (profile.display_name || '');
  const valid = trimmed.length > 0 && trimmed.length <= 100;

  async function save(event) {
    event.preventDefault();
    if (pseudo || !changed || !valid || busy) return;
    setBusy(true); setMessage(null);
    try {
      const updated = await apiRequest(session, '/me', { method: 'PATCH', body: { display_name: trimmed } });
      onSaved?.({ ...profile, ...updated });
      setMessage({ tone: 'ok', text: '이름을 저장했습니다.' });
    } catch (error) {
      setMessage({ tone: 'error', text: error?.message || '저장하지 못했습니다. 잠시 후 다시 시도해 주세요.' });
    } finally { setBusy(false); }
  }

  return <section className="surface profile-settings">
    <div className="section-head"><div><h2>내 프로필</h2><p>업무 화면과 배정 목록에 표시되는 이름을 바꿀 수 있습니다. 역할·승인·소속은 관리자가 지정합니다.</p></div></div>
    {pseudo && <div className="alert info">가상 미리보기에서는 프로필을 바꿀 수 없습니다. 운영 화면으로 돌아가서 수정해 주세요.</div>}
    <form className="profile-form" onSubmit={save}>
      <label>표시 이름
        <input value={name} maxLength={100} disabled={pseudo || busy} onChange={event => { setName(event.target.value); setMessage(null); }} placeholder="예: 김인트윈" />
        {!valid && <small className="field-error">이름은 1~100자로 입력해 주세요.</small>}
      </label>
      <dl className="profile-facts">
        <div><dt>로그인 이메일</dt><dd>{email || '—'}</dd></div>
        <div><dt>로그인 방식</dt><dd>{PROVIDER[provider] || provider || '—'}</dd></div>
        <div><dt>역할</dt><dd>{ROLE[profile.role] || profile.role}{profile.role === 'user' ? ` · ${profile.user_kind === 'consultant' ? '컨설턴트' : '경영체'}` : ''}</dd></div>
        <div><dt>계정 상태</dt><dd>{profile.approved ? (profile.active ? '승인됨 · 사용 중' : '승인됨 · 중지') : '승인 대기'}</dd></div>
      </dl>
      <div className="profile-actions">
        {message && <span role="status" className={message.tone === 'error' ? 'profile-msg error' : 'profile-msg'}>{message.text}</span>}
        <button type="button" disabled={pseudo || busy || !changed} onClick={() => { setName(profile.display_name || ''); setMessage(null); }}>되돌리기</button>
        <button type="submit" className="primary" disabled={pseudo || busy || !changed || !valid}>{busy ? '저장 중…' : '저장'}</button>
      </div>
    </form>
  </section>;
}

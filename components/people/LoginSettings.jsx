'use client';
import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { apiRequest } from '../../modules/api';
import { USERNAME_RE } from '../../modules/team';

// 내 프로필 > 로그인: 아이디 바꾸기, 비밀번호 바꾸기, Google 계정 연결(같은 계정으로 Google 로그인).
export default function LoginSettings({ session, profile, pseudoMode, onProfile }) {
  const [username, setUsername] = useState(profile.username || '');
  const [identities, setIdentities] = useState(null);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(''), [msg, setMsg] = useState(''), [err, setErr] = useState('');
  useEffect(() => { setUsername(profile.username || ''); }, [profile.username]);
  useEffect(() => {
    if (pseudoMode || !supabase) return;
    supabase.auth.getUserIdentities?.().then(({ data }) => setIdentities(data?.identities || [])).catch(() => setIdentities([]));
  }, [pseudoMode, session?.user?.id]);
  const google = identities?.some(item => item.provider === 'google');
  const run = async (key, work, done) => { setBusy(key); setErr(''); setMsg(''); try { await work(); if (done) setMsg(done); } catch (problem) { setErr(problem.message || '처리하지 못했어요.'); } finally { setBusy(''); } };
  const saveUsername = event => { event.preventDefault(); const value = username.trim().toLowerCase();
    if (!USERNAME_RE.test(value)) { setErr('아이디는 영문 소문자·숫자·. _ - 로 3~30자예요.'); return; }
    run('username', async () => { await apiRequest(session, '/me/username', { method: 'POST', body: { username: value } }); onProfile?.({ ...profile, username: value }); if (!pseudoMode) await supabase?.auth.refreshSession(); }, `아이디를 ${value}(으)로 바꿨어요. 다음부터 이 아이디로 로그인하세요.`); };
  const savePassword = event => { event.preventDefault();
    if (password.length < 8) { setErr('새 비밀번호는 8자 이상이어야 해요.'); return; }
    run('password', async () => { const { error } = await supabase.auth.updateUser({ password }); if (error) throw new Error('비밀번호를 바꾸지 못했어요. 이전과 다른 비밀번호인지 확인해 주세요.'); setPassword(''); }, '비밀번호를 바꿨어요.'); };
  const linkGoogle = () => run('google', async () => {
    const { error } = await supabase.auth.linkIdentity({ provider: 'google', options: { redirectTo: `${window.location.origin}/settings/profile` } });
    if (error) throw new Error(/manual linking|disabled/i.test(error.message || '') ? 'Google 연결이 아직 켜져 있지 않아요. 관리자에게 알려 주세요.' : 'Google 연결을 시작하지 못했어요.');
  });
  return <section className="tile login-settings"><div className="tile-head"><h2>로그인</h2></div>
    <form className="login-row" onSubmit={saveUsername}>
      <label>아이디<input value={username} onChange={event => setUsername(event.target.value)} autoCapitalize="none" spellCheck={false} placeholder="예: leeinho" /></label>
      <button disabled={busy === 'username' || username.trim().toLowerCase() === (profile.username || '')}>{busy === 'username' ? '저장 중…' : '아이디 저장'}</button>
    </form>
    <p className="fine-print">로그인 화면에서 아이디나 이메일 어느 쪽으로도 들어올 수 있어요.{profile.username ? '' : ' 아이디를 정하면 아이디로도 로그인할 수 있어요.'}</p>
    {!pseudoMode && <form className="login-row" onSubmit={savePassword}>
      <label>새 비밀번호<input type="password" value={password} minLength={8} onChange={event => setPassword(event.target.value)} autoComplete="new-password" /></label>
      <button disabled={busy === 'password' || !password}>{busy === 'password' ? '바꾸는 중…' : '비밀번호 바꾸기'}</button>
    </form>}
    <div className="login-row"><div><b>Google 계정</b><p className="fine-print">{pseudoMode ? '가상 미리보기에서는 연결할 수 없어요.' : google ? '연결됨 · Google로 로그인해도 이 계정으로 들어와요.' : '연결하면 다음부터 “Google로 계속하기”로도 이 계정에 들어와요.'}</p></div>
      {!pseudoMode && !google && <button type="button" onClick={linkGoogle} disabled={busy === 'google' || identities === null}>Google 계정 연결</button>}</div>
    {err && <p className="alert error" role="alert">{err}</p>}
    {msg && <p className="alert info" role="status">{msg}</p>}
  </section>;
}

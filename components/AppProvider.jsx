'use client';
import DownloadPreviewHost from './preview/DownloadPreview';
import { Fragment, createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { SUPABASE_URL, SUPABASE_KEY } from '../lib/public-config';
import { supabase } from '../lib/supabase';
import { apiRequest } from '../modules/api';
import { pseudoRequest } from '../modules/pseudoApi';
import { usePseudoShare } from './shell/usePseudoShare';
import Footer from './shell/Footer';
import { loginEmail } from '../modules/team';
import { RejoinCard } from './people/AccountWithdraw';
import { formatDate } from '../modules/format';
import { PersonPanelProvider } from './people/PersonPanel';

const SIGNUP_DONE = '가입 신청이 접수됐어요. 관리자가 승인하면 이 이메일·비밀번호로 로그인할 수 있어요.';
const AppContext = createContext(null);
export const useApp = () => useContext(AppContext);
const PREVIEW_ALLOWED = process.env.NODE_ENV !== 'production' || process.env.NEXT_PUBLIC_OFFLINE_PREVIEW === 'true';
// 경영체는 로그인하지 않으므로 '기획실' 미리보기는 없앴다(QA 2026-12-11).
const PSEUDO_MODES = ['admin', 'user'];

export default function AppProvider({ children }) {
  const [session, setSession] = useState(null);
  const [profile, setProfile] = useState(null);
  const [capabilities, setCapabilities] = useState({ departureBase: false, audit: true });
  const [busy, setBusy] = useState(true);
  const [mode, setMode] = useState('login');
  const [message, setMessage] = useState('');
  const [signedUp, setSignedUp] = useState(false);
  // 방금 탈퇴한 경우 로그아웃 뒤 한 번 보여 줄 안내(보관 기한 등)
  const [farewell, setFarewell] = useState(null);
  const [form, setForm] = useState({ email: '', password: '', name: '' });
  const [pseudoTick, setPseudoTick] = useState(0);
  const [previewOnly, setPreviewOnlyState] = useState(false);
  const setPreviewOnly = useCallback(value => {
    setPreviewOnlyState(value);
    try { if (value) sessionStorage.setItem('apfs-preview-only', '1'); else sessionStorage.removeItem('apfs-preview-only'); } catch { /* storage may be blocked */ }
  }, []);
  useEffect(() => { try { if (PREVIEW_ALLOWED && sessionStorage.getItem('apfs-preview-only') === '1') setPreviewOnlyState(true); } catch { /* ignore */ } }, []);
  const requestSequence = useRef(0);
  const sessionRef = useRef(null);
  const googleAppEnabled = process.env.NEXT_PUBLIC_GOOGLE_AUTH_ENABLED === 'true';
  const [googleProvider, setGoogleProvider] = useState('checking');
  const googleEnabled = googleAppEnabled && googleProvider === 'enabled';
  useEffect(() => {
    if (!supabase) return;
    const controller = new AbortController();
    let alive = true;
    const timer = setTimeout(() => controller.abort(), 8000);
    fetch(SUPABASE_URL + '/auth/v1/settings', {
      headers: { apikey: SUPABASE_KEY }, signal: controller.signal, cache: 'no-store'
    }).then(async response => {
      if (!response.ok) throw new Error('settings unavailable');
      const settings = await response.json();
      if (alive) setGoogleProvider(settings.external?.google === true ? 'enabled' : 'disabled');
    }).catch(() => { if (alive) setGoogleProvider('unavailable'); }).finally(() => clearTimeout(timer));
    return () => { alive = false; controller.abort(); clearTimeout(timer); };
  }, []);

  async function loadProfile(nextSession) {
    const previousSession = sessionRef.current;
    const sameUser = !!previousSession?.user?.id && previousSession.user.id === nextSession?.user?.id;
    const sequence = ++requestSequence.current;
    sessionRef.current = nextSession;
    setSession(nextSession);
    if (!nextSession) { setProfile(null); setBusy(false); return; }
    if (!sameUser) setBusy(true);
    try {
      const response = await apiRequest(nextSession, '/me', { includeMeta: true });
      const data = response.data;
      if (sequence !== requestSequence.current) return;
      setProfile(data); setCapabilities({ audit: true, ...response.capabilities }); setMessage('');
    } catch (error) {
      if (sequence !== requestSequence.current) return;
      if (!sameUser) setProfile(null);
      setMessage(error.message);
    } finally { if (sequence === requestSequence.current) setBusy(false); }
  }
  useEffect(() => {
    if (!supabase) { setBusy(false); return; }
    let alive = true;
    supabase.auth.getSession().then(({ data, error }) => {
      if (!alive) return;
      if (error) { setMessage('로그인 상태를 확인하지 못했습니다. 다시 로그인해 주세요.'); setBusy(false); }
      else loadProfile(data.session);
    }).catch(() => { if (alive) { setMessage('인증 서버에 연결하지 못했습니다.'); setBusy(false); } });
    const { data: listener } = supabase.auth.onAuthStateChange((event, next) => {
      // Initial state is loaded by getSession. Same-user auth events only rotate the token;
      // refreshing the profile screen here would unmount Workspace and reset preview state.
      setTimeout(() => {
        if (!alive || event === 'INITIAL_SESSION') return;
        const sameUser = !!next?.user?.id && sessionRef.current?.user?.id === next.user.id;
        if (sameUser) { sessionRef.current = next; setSession(next); return; }
        loadProfile(next);
      }, 0);
    });
    return () => { alive = false; ++requestSequence.current; listener.subscription.unsubscribe(); };
  }, []);
  useEffect(() => {
    if (!session || !profile || profile.approved || !profile.active) return;
    const controller = new AbortController();
    const timer = setInterval(async () => {
      try {
        const data = await apiRequest(session, '/me', { signal: controller.signal });
        if (!controller.signal.aborted) setProfile(data);
      } catch (error) { if (error.name !== 'AbortError' && !controller.signal.aborted) setMessage(error.message); }
    }, 10000);
    return () => { clearInterval(timer); controller.abort(); };
  }, [session, profile?.approved, profile?.active]);

  async function googleSignIn() {
    if (!googleEnabled || !supabase) return;
    setBusy(true); setMessage('');
    try {
      const { error } = await supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: window.location.origin } });
      if (error) { setMessage('Google 로그인을 시작하지 못했습니다. 관리자에게 공급자 설정 확인을 요청해 주세요.'); setBusy(false); }
    } catch { setMessage('Google 인증 서버에 연결하지 못했습니다.'); setBusy(false); }
  }
  async function submit(event) {
    event.preventDefault(); if (!supabase) return;
    setBusy(true); setMessage('');
    try {
      const result = mode === 'login'
        ? await supabase.auth.signInWithPassword({ email: loginEmail(form.email), password: form.password })
        : await supabase.auth.signUp({ email: form.email.trim(), password: form.password, options: { data: { name: form.name.trim() }, emailRedirectTo: window.location.origin } });
      if (result.error) {
        const raw = String(result.error.message || '').toLowerCase();
        if (mode === 'login' && (raw.includes('email not confirmed') || result.error.code === 'email_not_confirmed')) setMessage(SIGNUP_DONE);
        else setMessage(mode === 'login' ? '로그인하지 못했습니다. 아이디(또는 이메일)·비밀번호 또는 계정 승인 상태를 확인해 주세요.' : '가입을 완료하지 못했습니다. 입력 형식을 확인해 주세요. 이미 가입한 이메일이면 로그인해 주세요.');
        return;
      }
      setForm(value => ({ ...value, password: '' }));
      if (mode === 'signup') { setSignedUp(true); setMessage(SIGNUP_DONE); }
      if (result.data.session) await loadProfile(result.data.session);
    } catch { setMessage('인증 서버에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.'); }
    finally { setBusy(false); }
  }
  const signOut = async () => { if (supabase) await supabase.auth.signOut(); sessionRef.current = null; setSession(null); setProfile(null); setMessage(''); };
  const pseudoStorageKey = profile?.id ? `apfs-pseudo-mode-${profile.id}` : (previewOnly ? 'apfs-pseudo-mode-preview' : null);
  const [pseudoChoice, setPseudoChoice] = useState({ key: null, value: null });
  const storedMode = useMemo(() => {
    if (!pseudoStorageKey) return null;
    try { const saved = sessionStorage.getItem(pseudoStorageKey); return PSEUDO_MODES.includes(saved) ? saved : (previewOnly ? 'admin' : null); }
    catch { return previewOnly ? 'admin' : null; }
  }, [pseudoStorageKey, previewOnly]);
  const pseudoMode = pseudoChoice.key === pseudoStorageKey ? pseudoChoice.value : storedMode;
  // 가상 화면 '보는 사람'(가상 프로필 id). 없으면 모드 기본 사람(관리자 = 가상 관리자, 사용자 = 가상 컨설턴트).
  const [asChoice, setAsChoice] = useState({ key: null, value: null });
  const storedAs = useMemo(() => { if (!pseudoStorageKey) return null; try { return sessionStorage.getItem(pseudoStorageKey + '-as') || null; } catch { return null; } }, [pseudoStorageKey]);
  const pseudoAs = pseudoMode ? (asChoice.key === pseudoStorageKey ? asChoice.value : storedAs) : null;
  const saveAs = useCallback(value => {
    setAsChoice({ key: pseudoStorageKey, value });
    try { if (value) sessionStorage.setItem(pseudoStorageKey + '-as', value); else sessionStorage.removeItem(pseudoStorageKey + '-as'); } catch { /* storage may be blocked */ }
  }, [pseudoStorageKey]);
  const setPseudoMode = useCallback(next => {
    setPseudoChoice({ key: pseudoStorageKey, value: next });
    saveAs(null);
    try { if (next) sessionStorage.setItem(pseudoStorageKey, next); else sessionStorage.removeItem(pseudoStorageKey); } catch { /* storage may be blocked */ }
    if (previewOnly && !next) setPreviewOnly(false);
  }, [pseudoStorageKey, previewOnly, saveAs]);
  // persona: { id, kind } (modules/teamScope.personaList). 관리자 → 'admin' 모드, 그 밖 → 'user' 모드로 그 사람 화면을 그린다.
  const setPseudoPersona = useCallback(persona => {
    if (!persona) { setPseudoMode(null); return; }
    const next = persona.kind === 'admin' ? 'admin' : 'user';
    setPseudoChoice({ key: pseudoStorageKey, value: next });
    try { sessionStorage.setItem(pseudoStorageKey, next); } catch { /* storage may be blocked */ }
    saveAs(persona.id);
    setPseudoTick(n => n + 1);
  }, [pseudoStorageKey, setPseudoMode, saveAs]);
  const pseudoSelf = useMemo(() => {
    if (!pseudoMode) return null;
    try { return pseudoRequest({ pseudoMode, pseudoAs }, '/me'); } catch { return null; }
  }, [pseudoMode, pseudoAs, pseudoTick]);
  const baseProfile = previewOnly ? { id: 'preview', role: 'host', user_kind: 'client', display_name: '미리보기', approved: true, active: true } : profile;
  const effectiveProfile = pseudoMode && pseudoSelf ? { ...baseProfile, ...pseudoSelf } : baseProfile;
  const serviceSession = useMemo(() => (pseudoMode ? { ...(session || { user: { id: 'preview-user', email: 'preview@local' } }), pseudoMode, pseudoAs } : session), [session, pseudoMode, pseudoAs, previewOnly]);
  const ready = previewOnly ? !!pseudoMode : !!(session && profile?.active && profile?.approved);
  const { share: pseudoShare, gen: pseudoGen } = usePseudoShare({ pseudoMode, previewOnly, session, profile, onRefresh: () => setPseudoTick(n => n + 1) }); // 가상 화면 공유 저장소
  const ctx = useMemo(() => ({
    pseudoShare,
    session: session || { user: { id: 'preview-user', email: 'preview@local' } }, serviceSession, profile: effectiveProfile, actualProfile: baseProfile, pseudoMode, setPseudoMode, pseudoAs, setPseudoPersona, liveSession: session,
    isHost: pseudoMode ? pseudoMode === 'admin' : baseProfile?.role === 'host', previewOnly,
    onProfile: next => { if (pseudoMode) setPseudoTick(n => n + 1); else setProfile(next); },
    refreshPseudoProfile: () => setPseudoTick(n => n + 1), pseudoTick,
    onSignOut: previewOnly ? (() => { setPseudoMode(null); }) : (() => signOut()), capabilities,
    // 내 프로필 > 회원 탈퇴 완료: 실제 계정은 로그아웃하고 안내를 띄운다. 가상 화면은 그 사람의 '다시 가입' 화면으로 바뀐다.
    onWithdrawn: async result => { if (pseudoMode) { setPseudoTick(n => n + 1); return; } await signOut(); setFarewell(result || {}); },
  }), [session, serviceSession, effectiveProfile, baseProfile, pseudoMode, setPseudoMode, pseudoAs, setPseudoPersona, pseudoTick, previewOnly, capabilities, pseudoShare]); // eslint-disable-line react-hooks/exhaustive-deps
  if (ready && !pseudoMode && !previewOnly && profile?.must_change_password) return <FirstPassword profile={profile} onDone={() => loadProfile(sessionRef.current)} onSignOut={signOut} />;
  // 가상 화면에서 고른 사람이 탈퇴했거나(다시 가입 화면), 다시 가입해 승인 대기면 실제와 같은 화면을 보여 준다.
  if (ready && pseudoMode && pseudoSelf?.withdrawn_at) return <AuthCard><RejoinCard session={serviceSession} profile={pseudoSelf} pseudoMode onRejoined={() => setPseudoTick(n => n + 1)} onLeavePseudo={() => setPseudoPersona({ id: 'p-owner', kind: 'admin' })} /></AuthCard>;
  if (ready && pseudoMode && pseudoSelf?.rejoined_at && !pseudoSelf.approved) return <AuthCard title="다시 가입 · 승인 대기 중"><p>{pseudoSelf.display_name}님이 이전 정보로 다시 가입했어요. 관리자가 ‘계정 및 권한’에서 승인하면 업무 화면을 쓸 수 있어요.</p><p className="alert info">가상 미리보기: 가상 소유자로 바꿔 ‘계정 및 권한’에서 승인해 볼 수 있어요.</p><button type="button" className="primary" onClick={() => setPseudoPersona({ id: 'p-owner', kind: 'admin' })}>가상 소유자로 보기</button></AuthCard>;
  if (ready) return <AppContext.Provider value={ctx}><PersonPanelProvider><Fragment key={pseudoMode ? 'g' + pseudoGen : 'live'}>{children}</Fragment><DownloadPreviewHost /></PersonPanelProvider></AppContext.Provider>;
  if (!supabase) return <AuthCard title="연결 설정이 필요합니다"><p>이 배포의 Supabase URL과 publishable key가 아직 설정되지 않았습니다. 관리자가 프로젝트 전용 공개 연결값을 설정해야 로그인할 수 있습니다.</p>{PREVIEW_ALLOWED && <button type="button" className="primary" onClick={() => setPreviewOnly(true)}>가상 화면 둘러보기</button>}</AuthCard>;
  if (busy) return <AuthCard title="연결 상태 확인 중"><p role="status">잠시 기다려 주세요.</p></AuthCard>;
  if (session && !profile) return <AuthCard title="계정 권한 확인이 필요합니다"><p role="alert">{message || '프로필을 확인하지 못했습니다. 관리자에게 계정 설정 확인을 요청해 주세요.'}</p><button onClick={() => loadProfile(session)}>다시 확인</button><button onClick={signOut}>로그아웃</button></AuthCard>;
  if (!session && farewell) return <AuthCard title="탈퇴가 완료됐어요"><p>그동안 이용해 주셔서 감사합니다. 로그인이 멈췄고, 정보는 {formatDate(farewell.retain_until, '5년 뒤')}까지 보관한 뒤 지워요.</p><p className="muted">다시 이용하려면 같은 이메일·Google·아이디로 로그인한 뒤 ‘이전 정보로 다시 가입하기’를 누르면 돼요.</p><button type="button" className="primary" onClick={() => setFarewell(null)}>확인</button></AuthCard>;
  if (session && profile?.withdrawn_at) return <AuthCard><RejoinCard session={session} profile={profile} onRejoined={() => loadProfile(sessionRef.current)} onSignOut={signOut} /></AuthCard>;
  if (session && profile && !profile.active) return <AuthCard title="사용 중지된 계정입니다"><p>관리자에게 계정 활성화를 요청해 주세요.</p><button onClick={signOut}>로그아웃</button></AuthCard>;
  if (session && profile && !profile.approved) return <AuthCard title={profile.rejoined_at ? '다시 가입 · 승인 대기 중' : '가입 승인 대기 중입니다'}>{profile.rejoined_at && <p>이전 정보로 다시 가입했어요. 관리자에게 알림이 갔어요.</p>}<p>관리자가 계정을 승인하고 업무 역할과 배정 범위를 지정하면 업무 화면을 이용할 수 있습니다.</p>{message && <p role="status">{message}</p>}<button onClick={() => loadProfile(session)}>승인 상태 새로고침</button><button onClick={signOut}>로그아웃</button></AuthCard>;
  return <div className="auth-screen"><main className="auth-main"><section className="auth-card"><img className="auth-logo" src="/brand/intween-logo.png" alt="인트윈(INTWEEN)" width="56" height="56"/><span className="eyebrow">농업정책보험금융원 × 인트윈</span><h1>투자 전 지원사업 운영관리</h1><p className="muted">사업 운영 현황과 컨설팅 기록을 한곳에서 관리합니다.</p>
    <div className="auth-tabs"><button className={mode === 'login' ? 'active' : ''} onClick={() => { setMode('login'); setMessage(''); }}>로그인</button><button className={mode === 'signup' ? 'active' : ''} onClick={() => { setMode('signup'); setMessage(''); }}>계정 만들기</button></div>
    <form onSubmit={submit} className="auth-form">{mode === 'signup' && <label>업무 표시명 (실명 대신 별칭)<input required maxLength={60} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} autoComplete="off" /></label>}{mode === 'login' ? <label>아이디 또는 이메일<input required value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} autoComplete="username" autoCapitalize="none" spellCheck={false} /></label> : <label>로그인 이메일<input type="email" required value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} autoComplete="email" /></label>}<label>비밀번호<input type="password" required minLength={8} value={form.password} onChange={e => setForm({ ...form, password: e.target.value })} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} /></label><button className="primary full" disabled={busy}>{mode === 'login' ? '로그인' : '가입 신청'}</button></form>
    <div className="auth-divider"><span>또는</span></div><button type="button" className="google-button" onClick={googleSignIn} disabled={!googleEnabled || busy}><strong>G</strong> {googleEnabled ? 'Google로 계속하기' : 'Google 로그인 · 준비 대기'}</button>
    {!googleEnabled && <p className="fine-print">Google 로그인은 준비 중이에요. 이메일로 로그인해 주세요.</p>}
    {PREVIEW_ALLOWED && <button type="button" className="ghost-button full" onClick={() => setPreviewOnly(true)}>로그인 없이 가상 화면 둘러보기</button>}
    {message && <p className={'form-message' + (signedUp && message === SIGNUP_DONE ? ' success' : '')} role="status">{message}</p>}{mode === 'signup' && <p className="fine-print">예전에 탈퇴했다면 새로 가입하지 말고 같은 이메일·Google·아이디로 <b>로그인</b>하세요. 이전 정보로 바로 다시 시작할 수 있어요(탈퇴 후 5년 보관).</p>}<p className="fine-print">로그인 이메일은 인증에만 사용합니다. 업무 화면에는 개인 연락처·주소·개인이메일을 표시하지 않습니다. 신규 계정은 관리자 승인 전 자료에 접근할 수 없습니다.</p></section></main><Footer /></div>;
}
// 처음 받은 비밀번호로 들어온 계정은 새 비밀번호를 정해야 업무 화면으로 넘어간다.
function FirstPassword({ profile, onDone, onSignOut }) {
  const [next, setNext] = useState(''), [again, setAgain] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
  async function submit(event) {
    event.preventDefault(); setError('');
    if (next.length < 8) { setError('새 비밀번호는 8자 이상이어야 해요.'); return; }
    if (next !== again) { setError('두 칸의 비밀번호가 서로 달라요.'); return; }
    setBusy(true);
    try {
      const { error: authError } = await supabase.auth.updateUser({ password: next });
      if (authError) { setError(/same|different/i.test(authError.message || '') ? '처음 받은 비밀번호와 다른 비밀번호로 정해 주세요.' : '비밀번호를 바꾸지 못했어요. 잠시 후 다시 시도해 주세요.'); return; }
      const { error: rpcError } = await supabase.rpc('mark_password_changed');
      if (rpcError) { setError('비밀번호는 바뀌었지만 상태 저장에 실패했어요. 새로고침해 주세요.'); return; }
      setNext(''); setAgain(''); await onDone();
    } catch { setError('인증 서버에 연결하지 못했어요.'); } finally { setBusy(false); }
  }
  return <AuthCard title="새 비밀번호 정하기">
    <p className="muted">{profile.display_name}님, 처음 받은 비밀번호로 로그인하셨어요. 본인만 아는 새 비밀번호로 바꿔 주세요.{profile.username ? <> 아이디는 <b>{profile.username}</b>이고, 들어간 뒤 내 프로필에서 바꿀 수 있어요.</> : null}</p>
    <form className="auth-form" onSubmit={submit}>
      <label>새 비밀번호 (8자 이상)<input type="password" required minLength={8} value={next} onChange={e => setNext(e.target.value)} autoComplete="new-password" /></label>
      <label>새 비밀번호 확인<input type="password" required minLength={8} value={again} onChange={e => setAgain(e.target.value)} autoComplete="new-password" /></label>
      {error && <p className="form-message" role="alert">{error}</p>}
      <button className="primary full" disabled={busy}>{busy ? '바꾸는 중…' : '비밀번호 바꾸고 시작하기'}</button>
    </form>
    <button type="button" className="ghost-button full" onClick={onSignOut}>로그아웃</button>
  </AuthCard>;
}
function AuthCard({ title, children }) { return <div className="auth-screen"><main className="auth-main"><section className="auth-card"><img className="auth-logo" src="/brand/intween-logo.png" alt="인트윈(INTWEEN)" width="56" height="56"/>{title && <h1>{title}</h1>}{children}</section></main><Footer /></div>; }

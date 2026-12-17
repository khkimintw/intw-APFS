'use client';
import { useMemo } from 'react';
import Link from 'next/link';
import { useApp } from '../AppProvider';
import MemberShell from '../shell/MemberShell';
import AvatarEditor from './AvatarEditor';
import ProfileForm from './ProfileForm';
import LoginSettings from './LoginSettings';
import { WithdrawTile } from './AccountWithdraw';
import usePeople from './usePeople';
import { roleChip } from '../../modules/people';

const PROVIDER = { google: 'Google 계정', email: '이메일·비밀번호' };
// 내 프로필 수정: 이름·직함·소속·연락처·소개·전문분야·지역·사진. 역할·승인·소속 경영체는 관리자가 정한다.
export default function MyProfile() {
  const { serviceSession, session, profile, pseudoMode, onProfile, onWithdrawn } = useApp();
  const { people, error, reload } = usePeople(serviceSession);
  // 사람 목록을 못 읽어도 내 정보는 고칠 수 있게 로그인 정보로 대신한다.
  const me = useMemo(() => (people || []).find(p => p.id === profile.id) || (people && error ? { ...profile, email: session?.user?.email, expertise: profile.expertise || [], masked: [] } : null), [people, profile, error, session]);
  const departments = useMemo(() => [...new Set((people || []).map(p => p.department).filter(Boolean))], [people]);
  const provider = session?.user?.app_metadata?.provider;
  // 로그인 이메일은 한 값으로 통일: 실제 로그인은 인증 계정, 가상 미리보기는 가상 프로필의 값.
  const loginEmail = pseudoMode ? me?.email : (session?.user?.email || me?.email);
  const after = async patch => { await reload(); onProfile?.({ ...profile, ...patch }); };
  return <MemberShell active="profile" title="내 프로필" crumbs={<><span>설정</span><span> / </span><span>내 프로필</span></>}>
    <div className="profile-layout">
      <section className="tile profile-main">
        {!me ? <p className="empty" role="status">불러오는 중…</p> : <>
          {error && <p className="alert error" role="alert">{error}</p>}
          <div className="tile-head"><div><h2>내 정보</h2><p className="sub">구성원 목록과 배정 화면에 보이는 정보예요. 역할·승인·소속 경영체는 관리자가 지정해요.</p></div></div>
          {pseudoMode && <p className="alert info">가상 미리보기라서 이 브라우저에만 저장돼요.</p>}
          <AvatarEditor person={me} session={serviceSession} isSelf onChanged={after} />
          <ProfileForm person={{ ...me, email: loginEmail }} session={serviceSession} isSelf departments={departments} onSaved={after} />
        </>}
      </section>
      <div className="profile-side"><section className="tile"><div className="tile-head"><h2>계정</h2></div>
        <dl className="kv-list">{profile.username && <div className="kv"><dt>아이디</dt><dd>{profile.username}</dd></div>}<div className="kv"><dt>로그인 이메일</dt><dd>{String(loginEmail || '').endsWith('@id.apfs.local') ? '없음 (아이디로 로그인)' : (loginEmail || '—')}</dd></div><div className="kv"><dt>로그인 방식</dt><dd>{pseudoMode ? '가상 미리보기' : PROVIDER[provider] || provider || '—'}</dd></div><div className="kv"><dt>역할</dt><dd>{roleChip(profile)}{profile.can_manage_people ? ' · 구성원 정보 관리' : ''}</dd></div><div className="kv"><dt>계정 상태</dt><dd>{profile.approved ? (profile.active ? '승인됨 · 사용 중' : '승인됨 · 중지') : '승인 대기'}</dd></div></dl>
        </section>
        <LoginSettings session={serviceSession} profile={profile} pseudoMode={pseudoMode} onProfile={onProfile} />
        <WithdrawTile session={serviceSession} profile={profile} pseudoMode={pseudoMode} onWithdrawn={onWithdrawn} /></div>
    </div>
  </MemberShell>;
}

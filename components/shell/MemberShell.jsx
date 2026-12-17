'use client';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useApp } from '../AppProvider';
import Icon from '../Icons';
import Avatar from '../Avatar';
import Footer from './Footer';
import Feedback from './Feedback';
import CommandPalette from './CommandPalette';
import PseudoSwitch from './PseudoSwitch';
import PseudoStrip from './PseudoStrip';
import NotificationBell from '../NotificationBell';
import OutreachAlert, { OUTREACH_OPEN } from '../OutreachAlert';
import { MEMBER_NAV, navVisible, isHeadProfile, meRole } from './nav';
import QuickSwitch from './QuickSwitch';
import { canManagePeople, canSeeAdminSite, isAdminRole } from '../../modules/people';
import { MeButton, usePersonPanel } from '../people/PersonPanel';
import { personClick } from '../people/PersonName';

// 구성원 화면의 공통 틀: 왼쪽 사이드바 + 상단 헤더 + 하단 푸터.
// active: 현재 메뉴 id, onNavigate(id): 같은 화면 안에서 메뉴를 바꾸는 방법(없으면 주소 이동), badges: { 메뉴id: 문구 }
export default function MemberShell({ active, onNavigate, badges = {}, title, crumbs, notifyKey = 0, children, wide = false, onRefresh }) {
  const { session, serviceSession, profile, actualProfile, pseudoMode, setPseudoMode, onSignOut } = useApp();
  const panel = usePersonPanel();
  const router = useRouter();
  const [drawer, setDrawer] = useState(false), [palette, setPalette] = useState(false);
  const admin = isAdminRole(profile), head = isHeadProfile(profile), canConsultant = profile.role === 'user' && profile.user_kind === 'consultant';
  const go = id => {
    setDrawer(false);
    const item = MEMBER_NAV.flatMap(([, list]) => list).find(entry => entry[0] === id);
    if (item?.[4]) { router.push(item[4]); return; }
    if (onNavigate) onNavigate(id); else router.push('/?s=' + id);
  };
  useEffect(() => {
    const onKey = event => { if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); setPalette(open => !open); } };
    window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey);
  }, []);
  useEffect(() => { if (!drawer) return undefined; const esc = event => { if (event.key === 'Escape') setDrawer(false); }; window.addEventListener('keydown', esc); return () => window.removeEventListener('keydown', esc); }, [drawer]);
  const adminHref = admin ? '/admin' : '/admin/people';
  const labelFor = (id, label) => (!admin && id === 'overview' ? '내 업무' : !admin && id === 'companies' ? (canConsultant ? '내 경영체' : '내 배정 기업') : label);
  const paletteItems = useMemo(() => [
    ...MEMBER_NAV.flatMap(([, list]) => list).filter(([, , , audience]) => navVisible(audience, admin, head)).map(([id, icon, label, , href]) => ({ label: labelFor(id, label), icon, href: href, run: href ? undefined : () => go(id) })),
    { label: '내 프로필', icon: 'user', href: '/settings/profile' },
    ...(canSeeAdminSite(profile) ? [{ label: '관리자 페이지', icon: 'shield', href: adminHref }] : []),
  ], [admin, profile.id, pseudoMode]); // eslint-disable-line react-hooks/exhaustive-deps
  // 구성원(컨설턴트)은 제목 없이 내 업무 · 내 일정 · 내 경영체 · 보고 현황 순서로만 보인다.
  const visible = MEMBER_NAV.map(([group, list]) => [admin ? group : '', list.filter(([, , , audience]) => navVisible(audience, admin, head))]).filter(([, list]) => list.length);

  return <div className={`shell${pseudoMode ? ' is-pseudo' : ''}${wide ? ' shell-wide' : ''}`}>
    <a className="skip-link" href="#main-content">본문으로 이동</a>
    <aside className={`side${drawer ? ' open' : ''}`} aria-label="주 메뉴">
      <Link className="side-brand" href="/" onClick={() => { setDrawer(false); onNavigate?.('overview'); }}>
        <img src="/brand/intween-logo.png" alt="인트윈(INTWEEN)" width="36" height="36" />
        <span><strong>투자 전 지원사업</strong><small>운영관리 · 농금원 × 인트윈</small></span>
      </Link>
      <nav className="side-scroll">
        {visible.map(([group, list]) => <div className="side-group" key={group || list[0][0]}>
          {group && <h2>{group}</h2>}
          {list.map(([id, icon, label, , href]) => {
            const current = active === id || (id === 'companies' && active === 'detail');
            const body = <><Icon name={icon} size={19} /><span className="side-label">{labelFor(id, label)}</span>{badges[id] && <em className={`side-badge${id === 'import' ? ' urgent' : ''}`} title={id === 'import' ? '이번 주 엑셀을 아직 안 올렸어요' : undefined}>{badges[id]}</em>}</>;
            return href
              ? <Link key={id} href={href} className={`side-link${current ? ' on' : ''}`} aria-current={current ? 'page' : undefined} onClick={() => setDrawer(false)}>{body}</Link>
              : <button type="button" key={id} className={`side-link${current ? ' on' : ''}`} aria-current={current ? 'page' : undefined} onClick={() => go(id)}>{body}</button>;
          })}
        </div>)}
        {(pseudoMode || actualProfile.role !== 'user') && <PseudoSwitch pseudoMode={pseudoMode} setPseudoMode={setPseudoMode} onChange={() => go('overview')} />}
      </nav>
      <Link className="side-me" href="/settings/profile" onClick={event => { setDrawer(false); if (profile.id !== 'preview') personClick(panel, 'profile', profile.id)(event); }} title="내 정보 보기·고치기">
        <Avatar person={profile} session={serviceSession} size={34} />
        <span><b>{profile.display_name || '업무 계정'}{pseudoMode && <span className="pseudo-tag"> · 가상</span>}</b><small>{meRole(profile)}</small></span>
      </Link>
    </aside>
    {drawer && <button type="button" className="scrim" aria-label="메뉴 닫기" onClick={() => setDrawer(false)} />}
    <div className="col">
      <header className="util">
        <div className="util-bar">
          <button type="button" className="icon-plain only-narrow" aria-label="메뉴 열기" aria-expanded={drawer} onClick={() => setDrawer(true)}><Icon name="menu" size={22} /></button>
          <span className="util-site">농업정책보험금융원 투자 전 지원사업</span>
          <div className="util-links">
            <button type="button" className="util-link" onClick={() => setPalette(true)} aria-label="검색 (Ctrl+K)"><Icon name="search" size={16} /><span className="hide-narrow">검색</span><kbd className="hide-narrow">Ctrl K</kbd></button>
            {admin && <OutreachAlert session={serviceSession} onOpen={(eventId, step) => {
              const query = '/?s=outreach' + (eventId ? '&e=' + encodeURIComponent(eventId) : '') + (step ? '&st=' + encodeURIComponent(step) : '');
              if (onNavigate) window.dispatchEvent(new CustomEvent(OUTREACH_OPEN, { detail: { eventId, step } })); else router.push(query);
            }} />}
            <NotificationBell session={pseudoMode ? serviceSession : session} disabled={!!pseudoMode && !admin} refreshKey={notifyKey} />
            <QuickSwitch />
            <MeButton profile={profile}><Icon name="user" size={16} /><span className="hide-narrow me-name">{profile.display_name || '업무 계정'} 님<em>{meRole(profile)}</em>{pseudoMode && <span className="pseudo-tag">가상</span>}</span></MeButton>
            {canSeeAdminSite(profile) && <Link className="util-link strong" href={adminHref}><Icon name="shield" size={16} /><span className="hide-narrow">관리자 페이지</span><Icon name="chevron" size={13} className="hide-narrow" /></Link>}
            <button type="button" className="util-link" onClick={onSignOut}><Icon name="logout" size={16} /><span className="hide-narrow">로그아웃</span></button>
          </div>
        </div>
        <PseudoStrip />
      </header>
      <main className="main" id="main-content">
        {(title || crumbs) && <div className="page-head"><div>{crumbs && <nav className="crumbs" aria-label="현재 위치">{crumbs}</nav>}{title && <h1>{title}</h1>}</div>{onRefresh && <button type="button" className="text-button" onClick={onRefresh}>새로고침</button>}</div>}
        {children}
      </main>
      <Footer />
    </div>
    <CommandPalette open={palette} onClose={() => setPalette(false)} items={paletteItems} session={serviceSession} canFindPeople={canManagePeople(profile)} />
    <Feedback session={serviceSession} />
  </div>;
}

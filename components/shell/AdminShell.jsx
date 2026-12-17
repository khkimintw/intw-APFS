'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useApp } from '../AppProvider';
import Icon from '../Icons';
import Footer from './Footer';
import PseudoSwitch from './PseudoSwitch';
import Feedback from './Feedback';
import { ADMIN_NAV, meRole } from './nav';
import QuickSwitch from './QuickSwitch';
import { canManagePeople, canSeeAdminSite, isAdminRole } from '../../modules/people';

// 관리자 사이트의 공통 틀. 구성원 화면과 다른 상단바·사이드바를 쓴다.
// 권한이 없으면 존재하지 않는 화면처럼 보여 준다(404).
function NotFound() {
  return <div className="nf"><h1>404</h1><p>찾을 수 없는 페이지예요.</p><Link className="primary" href="/">처음 화면으로</Link></div>;
}
export default function AdminShell({ title, subtitle, children, need = 'admin', actions }) {
  const { serviceSession, profile, pseudoMode, setPseudoMode, onSignOut } = useApp();
  const path = usePathname();
  const router = useRouter();
  const [drawer, setDrawer] = useState(false);
  useEffect(() => setDrawer(false), [path]);
  const allowed = need === 'people' ? canManagePeople(profile) : isAdminRole(profile);
  if (!canSeeAdminSite(profile) || !allowed) return <><NotFound /><Footer /></>;
  const admin = isAdminRole(profile);
  const items = ADMIN_NAV.map(([group, list]) => [group, list.filter(([id]) => admin || id === 'home' || id === 'people')]).filter(([, list]) => list.length);
  return <div className={`shell admin-shell${pseudoMode ? ' is-pseudo' : ''}`}>
    <a className="skip-link" href="#main-content">본문으로 이동</a>
    <aside className={`side${drawer ? ' open' : ''}`} aria-label="관리자 메뉴">
      <Link className="side-brand" href="/admin"><img src="/brand/intween-logo.png" alt="인트윈(INTWEEN)" width="36" height="36" /><span><strong>관리자 페이지</strong><small>투자 전 지원사업 운영관리</small></span></Link>
      <nav className="side-scroll">
        {items.map(([group, list]) => <div className="side-group" key={group || 'top'}>{group && <h2>{group}</h2>}
          {list.map(([id, icon, label, href]) => { const on = href === '/admin' ? path === '/admin' : path.startsWith(href);
            return <Link key={id} href={href} className={`side-link${on ? ' on' : ''}`} aria-current={on ? 'page' : undefined}><Icon name={icon} size={19} /><span className="side-label">{label}</span></Link>; })}
        </div>)}
        {pseudoMode && <PseudoSwitch pseudoMode={pseudoMode} setPseudoMode={setPseudoMode} onChange={mode => router.push(mode === 'admin' ? '/admin' : '/')} />}
      </nav>
      <Link className="side-me back" href="/"><Icon name="chevron" size={16} className="flip" /><span><b>업무 화면으로</b><small>구성원 화면 돌아가기</small></span></Link>
    </aside>
    {drawer && <button type="button" className="scrim" aria-label="메뉴 닫기" onClick={() => setDrawer(false)} />}
    <div className="col">
      <header className="util admin-util"><div className="util-bar">
        <button type="button" className="icon-plain only-narrow" aria-label="메뉴 열기" aria-expanded={drawer} onClick={() => setDrawer(true)}><Icon name="menu" size={22} /></button>
        <span className="util-site"><Icon name="shield" size={15} /> 관리자 페이지 · {admin ? (profile.role === 'host' ? '소유자' : '관리자') : '구성원 관리자'}</span>
        <div className="util-links">
          <Link className="util-link" href="/"><Icon name="home" size={16} /><span className="hide-narrow">업무 화면</span></Link>
          <QuickSwitch />
          <Link className="util-link" href="/settings/profile" title="내 프로필"><Icon name="user" size={16} /><span className="hide-narrow me-name">{profile.display_name || '업무 계정'} 님<em>{meRole(profile)}</em>{pseudoMode && <span className="pseudo-tag">가상</span>}</span></Link>
          <button type="button" className="util-link" onClick={onSignOut}><Icon name="logout" size={16} /><span className="hide-narrow">로그아웃</span></button>
        </div></div>
        {pseudoMode && <div className="pseudo-strip" role="status"><b>가상 미리보기</b><span>이 브라우저에만 저장되는 연습 화면이에요. 메일 발송 테스트만 허용된 테스트 주소로 실제 발송돼요.</span></div>}
      </header>
      <main className="main" id="main-content">
        <div className="page-head"><div><h1>{title}</h1>{subtitle && <p className="sub">{subtitle}</p>}</div>{actions}</div>
        {children}
      </main>
      <Footer />
    </div>
    <Feedback session={serviceSession} />
  </div>;
}

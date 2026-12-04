import './globals.css';
import './theme.css';
import AppProvider from '../components/AppProvider';
export const metadata = { title: '투자 전 지원사업 운영관리 | 농금원 × 인트윈', description: '농업정책보험금융원 투자 전 지원사업 — 경영체 배정·컨설팅·IR·보고를 한곳에서 관리하는 운영 시스템 (운영: 인트윈)', icons: { icon: '/brand/intween-logo.png', apple: '/brand/intween-logo.png' }, robots: { index: false, follow: false } };
export const viewport = { width: 'device-width', initialScale: 1 };
export default function RootLayout({ children }) { return <html lang="ko"><body><AppProvider>{children}</AppProvider></body></html>; }

import Link from 'next/link';
import Footer from '../components/shell/Footer';
export const metadata = { title: '찾을 수 없는 페이지 | 인트윈' };
export default function NotFound() {
  return <div className="auth-screen"><main className="auth-main"><div className="nf"><h1>404</h1><p>찾을 수 없는 페이지예요.</p><Link className="primary" href="/">처음 화면으로</Link></div></main><Footer /></div>;
}

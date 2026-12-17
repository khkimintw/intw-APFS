'use client';
// 컨설턴트 명단은 '컨설턴트 관리' 안의 한 탭으로 옮겼다. 예전 주소로 오면 그 탭으로 보낸다.
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
export default function Page() {
  const router = useRouter();
  useEffect(() => { router.replace('/?s=team&tab=roster'); }, [router]);
  return null;
}

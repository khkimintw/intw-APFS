'use client';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useApp } from '../AppProvider';
import { canManagePeople } from '../../modules/people';

// 예전 /people 주소: 사람 관리 권한이 있으면 사람 관리로, 아니면 내 업무로 보낸다.
export default function PeopleRedirect({ id }) {
  const { profile } = useApp();
  const router = useRouter();
  useEffect(() => { router.replace(canManagePeople(profile) ? '/admin/people' + (id ? '/' + id : '') : '/'); }, [profile, id, router]);
  return <p className="empty" role="status">이동 중…</p>;
}

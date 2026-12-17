'use client';
import Link from 'next/link';
import Avatar from '../Avatar';
import Icon from '../Icons';
import { maskPhone, roleChip } from '../../modules/people';
import { usePersonClick } from './PersonName';

export function PrivacyLock({ children = '비공개' }) {
  return <span className="lock" title="공개 범위 설정 때문에 보이지 않아요."><Icon name="lock" size={13} /> {children}</span>;
}
export default function PersonCard({ person, session, compact = false }) {
  const masked = person.masked || [];
  const open = usePersonClick('profile', person.id); // 누르면 상세 사이드바, Ctrl/⌘ 클릭은 상세 페이지
  return <Link className={`person-card${compact ? ' compact' : ''}`} href={'/admin/people/' + person.id} onClick={open}>
    <Avatar person={person} session={session} size={compact ? 40 : 56} />
    <div className="pc-body">
      <div className="pc-name"><b>{person.display_name}</b><span className={`role-chip chip-${person.role === 'user' ? person.user_kind : person.role}`}>{roleChip(person)}</span></div>
      <p>{[person.title, person.department].filter(Boolean).join(' · ') || '직함·소속 미입력'}</p>
      {!compact && <p className="pc-meta">{masked.includes('phone') ? <PrivacyLock>연락처 비공개</PrivacyLock> : person.phone ? <span>{person.phone}</span> : <span className="muted">연락처 없음</span>}{person.region && !masked.includes('region') && <span>{person.region}</span>}</p>}
      {!compact && person.expertise?.length > 0 && <p className="tags">{person.expertise.slice(0, 3).map(item => <span className="tag soft" key={item}>{item}</span>)}{person.expertise.length > 3 && <span className="tag soft">+{person.expertise.length - 3}</span>}</p>}
    </div>
  </Link>;
}
export { maskPhone };

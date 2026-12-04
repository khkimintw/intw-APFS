'use client';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { useApp } from '../AppProvider';
import MemberShell from '../shell/MemberShell';
import Avatar from '../Avatar';
import Icon from '../Icons';
import AvatarEditor from './AvatarEditor';
import ProfileForm from './ProfileForm';
import { PrivacyLock } from './PersonCard';
import usePeople from './usePeople';
import { apiRequest } from '../../modules/api';
import { canEditPerson, isAdminRole, roleChip } from '../../modules/people';

const when = value => new Date(value).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
const TABLE = { companies: '경영체', consultation_sessions: '회차', company_document_links: '자료 링크', ir_events: 'IR 일정', profiles: '프로필', 'storage.objects': '자료 파일', privacy_settings: '공개 범위' };
const ACTION = { INSERT: '추가', UPDATE: '수정', DELETE: '삭제' };

export default function PersonProfileView({ id }) {
  const { serviceSession, profile, onProfile } = useApp();
  const { people, error, reload } = usePeople(serviceSession);
  const [editing, setEditing] = useState(false), [companies, setCompanies] = useState([]), [activity, setActivity] = useState(null);
  const person = useMemo(() => (people || []).find(item => item.id === id), [people, id]);
  const admin = isAdminRole(profile), isSelf = profile.id === id;
  useEffect(() => { if (!person) return; apiRequest(serviceSession, '/companies').then(list => setCompanies(list || [])).catch(() => setCompanies([])); }, [serviceSession, person?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!admin || !person) { setActivity(null); return; }
    apiRequest(serviceSession, `/activity?actor=${encodeURIComponent(id)}&limit=8`).then(data => setActivity(data?.rows?.slice(0, 8) || [])).catch(() => setActivity([]));
  }, [serviceSession, admin, id, !!person]); // eslint-disable-line react-hooks/exhaustive-deps
  const departments = useMemo(() => [...new Set((people || []).map(p => p.department).filter(Boolean))], [people]);
  const assigned = person && person.role === 'user' && person.user_kind === 'consultant' ? companies.filter(company => company.assigned_consultant_id === person.id) : [];
  const crumbs = <><Link href="/people">사람</Link><span> / </span><span>{person?.display_name || '프로필'}</span></>;
  if (!people) return <MemberShell active="people" crumbs={crumbs} title="프로필"><p className="empty" role="status">불러오는 중…</p></MemberShell>;
  if (!person) return <MemberShell active="people" crumbs={crumbs} title="프로필"><section className="tile"><p className="empty">{error || '이 사람을 찾을 수 없거나 볼 수 있는 권한이 없어요.'}</p><Link className="ghost-button" href="/people">사람 목록으로</Link></section></MemberShell>;
  const masked = person.masked || [], canEdit = canEditPerson(profile, person);
  const afterSave = async (patch) => { await reload(); if (isSelf) onProfile?.({ ...profile, ...patch }); };
  const row = (label, content) => <div className="kv"><dt>{label}</dt><dd>{content}</dd></div>;
  return <MemberShell active="people" crumbs={crumbs} title="프로필">
    <div className="profile-layout">
      <section className="tile profile-main">
        <div className="profile-hero">
          <Avatar person={person} session={serviceSession} size={104} />
          <div className="ph-text"><h2>{person.display_name}</h2><p>{[person.title, person.department].filter(Boolean).join(' · ') || '직함·소속 미입력'}</p>
            <p className="chips"><span className={`role-chip chip-${person.role === 'user' ? person.user_kind : person.role}`}>{roleChip(person)}</span>{person.can_manage_people && <span className="role-chip chip-mgr" title="다른 구성원의 프로필 정보를 고칠 수 있어요.">구성원 정보 관리</span>}{isSelf && <span className="role-chip">나</span>}</p></div>
          {canEdit && <button type="button" className={editing ? 'ghost-button' : 'primary'} onClick={() => setEditing(!editing)}>{editing ? '편집 닫기' : (isSelf ? '내 정보 수정' : '정보 수정')}</button>}
        </div>
        {editing && canEdit
          ? <><div className="edit-avatar"><AvatarEditor person={person} session={serviceSession} isSelf={isSelf} onChanged={afterSave} size={64} /></div><ProfileForm person={person} session={serviceSession} isSelf={isSelf} departments={departments} onSaved={afterSave} /></>
          : <dl className="kv-list">
            {row('소개', masked.includes('bio') ? <PrivacyLock /> : person.bio || <span className="muted">아직 소개가 없어요.</span>)}
            {row('전문분야', masked.includes('expertise') ? <PrivacyLock /> : person.expertise?.length ? <span className="tags">{person.expertise.map(item => <span className="tag soft" key={item}>{item}</span>)}</span> : <span className="muted">—</span>)}
            {row('연락처', masked.includes('phone') ? <PrivacyLock /> : person.phone || <span className="muted">—</span>)}
            {row('이메일', masked.includes('email') ? <PrivacyLock /> : person.email || <span className="muted">—</span>)}
            {row('지역', masked.includes('region') ? <PrivacyLock /> : person.region || <span className="muted">—</span>)}
          </dl>}
        {masked.length > 0 && !editing && <p className="hint"><Icon name="lock" size={13} /> 자물쇠가 있는 칸은 개인정보 공개 범위 설정에 따라 보이지 않아요.</p>}
      </section>
      <div className="profile-side">
        {person.role === 'user' && person.user_kind === 'consultant' && <section className="tile">
          <div className="tile-head"><h2>담당 경영체 <span className="count">{assigned.length}</span></h2></div>
          {assigned.length ? <ul className="link-list">{assigned.map(company => <li key={company.id}><Link href={'/?c=' + company.id}><span>{company.business_name}</span><small>{company.status}</small><Icon name="chevron" size={15} /></Link></li>)}</ul> : <p className="empty small">볼 수 있는 담당 경영체가 없어요.</p>}
        </section>}
        {admin && <section className="tile">
          <div className="tile-head"><h2>최근 활동</h2>{isAdminRole(profile) && <Link className="text-button" href="/admin/activity">전체 보기</Link>}</div>
          {activity === null ? <p className="empty small">불러오는 중…</p> : activity.length ? <ul className="log-list">{activity.map(entry => <li key={entry.id}><b>{TABLE[entry.table_name] || entry.table_name} {ACTION[entry.action]}</b><time>{when(entry.created_at)}</time></li>)}</ul> : <p className="empty small">기록된 활동이 없어요.</p>}
        </section>}
      </div>
    </div>
  </MemberShell>;
}

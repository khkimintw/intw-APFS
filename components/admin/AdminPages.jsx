'use client';
import TemplateManager from './TemplateManager';
import FileManager from './FileManager';
import PseudoAdmin from './PseudoAdmin';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { PersonName } from '../people/PersonName';
import { useRouter } from 'next/navigation';
import { useApp } from '../AppProvider';
import AdminShell from '../shell/AdminShell';
import Avatar, { useAvatarUrls } from '../Avatar';
import Icon from '../Icons';
import ActivityLog from '../ActivityLog';
import { DeliveryHistory } from '../OperationsDashboard';
import usePeople from '../people/usePeople';
import { apiRequest } from '../../modules/api';
import { PRIVACY_FIELDS, PRIVACY_LEVELS, DEFAULT_PRIVACY, FIELD_LABELS, canEditRoles, canGrantPeopleManager, roleChip, isAdminRole } from '../../modules/people';
import { formatDateTime } from '../../modules/format';
import { FEEDBACK_KINDS, KIND_LABEL, FEEDBACK_STATUS, claudeLabel, claudeTone, claudeUserText, claudeBusy } from '../../modules/feedback';
import AccessMatrix from './AccessMatrix';
import { PersonLink } from '../people/PersonPanel';
import KpiSettingsCard from './KpiSettingsCard';
import RateTable from '../settlement/RateTable';
import { ClaudeReadinessNote } from './ApiKeysPage';
import { accountState } from '../../modules/accountWithdraw';
import { formatDate } from '../../modules/format';

const when = value => formatDateTime(value, '—');
function useLoad(loader, deps) {
  const [data, setData] = useState(null), [error, setError] = useState('');
  const load = useCallback(async () => { try { setData(await loader()); setError(''); } catch (problem) { setError(problem.message || '불러오지 못했어요.'); setData(current => current ?? null); } }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);
  return { data, error, reload: load, setData };
}

/* ───────── 관리 홈 ───────── */
export function AdminHome() {
  const { serviceSession, profile } = useApp();
  const admin = isAdminRole(profile);
  const accounts = useLoad(() => admin ? apiRequest(serviceSession, '/profiles') : Promise.resolve([]), [serviceSession, admin]);
  const feedback = useLoad(() => admin ? apiRequest(serviceSession, '/feedback') : Promise.resolve([]), [serviceSession, admin]);
  const activity = useLoad(() => admin ? apiRequest(serviceSession, '/activity?limit=5') : Promise.resolve({ rows: [] }), [serviceSession, admin]);
  const pending = (accounts.data || []).filter(p => !p.approved && !p.withdrawn_at).length, fresh = (feedback.data || []).filter(f => f.status === 'new').length;
  const links = [
    ['/admin/accounts', 'shield', '계정 및 권한', '승인·역할·구성원 관리 권한', admin], ['/admin/people', 'users', '사람 관리', '프로필 정보 고치기', true],
    ['/admin/privacy', 'lock', '개인정보 공개 범위', '연락처 등 누가 볼 수 있는지', admin], ['/admin/consultants', 'users', '컨설턴트 명단', '배정 대상 등록·계정 연결', admin], ['/admin/activity', 'history', '활동 기록', '변경 내역 보기·되돌리기', admin],
    ['/admin/kpi', 'check', 'KPI 목표·보정', '대시보드 목표·수기 보정', admin], ['/admin/rates', 'database', '단가 설정', '외부용·내부용 × 수도권·지방', admin], ['/admin/templates', 'file', '양식 관리', '관리일지 기준 파일·청구내역·검토의견서 양식', admin], ['/admin/files', 'database', '자료·산출물 관리', '올라온 파일·AI 보고서·검토의견서 → Drive 링크', admin], ['/admin/delivery', 'mail', '발송 이력', '경영체 안내 메일 기록', admin], ['/admin/data', 'database', '데이터 관리', '엑셀 업로드 이력과 취소', admin], ['/admin/feedback', 'chat', '받은 의견', '사용자가 남긴 의견', admin],
    ['/admin/keys', 'lock', '연동 키 (API Key)', 'Claude·GitHub·OpenAI 키 넣기', admin], ['/admin/pseudo', 'board', '가상 화면 관리', '더미 데이터 지우기·다시 넣기·백업', admin],
  ].filter(item => item[4]);
  return <AdminShell title="관리 홈" subtitle="계정, 구성원 정보, 기록을 한곳에서 관리해요." need="people">
    {admin && <div className="stat-row">
      <Link className="stat" href="/admin/accounts"><span>승인 대기 계정</span><strong>{accounts.data ? pending : '–'}</strong><small>{pending ? '확인이 필요해요' : '모두 처리했어요'}</small></Link>
      <Link className="stat" href="/admin/accounts"><span>로그인 계정</span><strong>{accounts.data ? accounts.data.length - pending : '–'}</strong><small>승인 대기 {accounts.data ? pending : '–'}건 · 승인·활성 상태 확인</small></Link>
      <Link className="stat" href="/admin/feedback"><span>새 의견</span><strong>{feedback.data ? fresh : '–'}</strong><small>읽지 않은 의견</small></Link>
    </div>}
    <div className="grid-2">
      <section className="tile"><div className="tile-head"><h2>바로가기</h2></div>
        <ul className="link-list icons">{links.map(([href, icon, label, hint]) => <li key={href}><Link href={href}><Icon name={icon} size={20} /><span>{label}<small>{hint}</small></span><Icon name="chevron" size={15} /></Link></li>)}</ul></section>
      {admin && <section className="tile"><div className="tile-head"><h2>최근 활동</h2><Link className="text-button" href="/admin/activity">전체 보기</Link></div>
        {activity.data?.rows?.length ? <ul className="log-list">{activity.data.rows.map(entry => <li key={entry.id}><b>{entry.table_name} {entry.action === 'INSERT' ? '추가' : entry.action === 'DELETE' ? '삭제' : '수정'}</b><time>{when(entry.created_at)}</time></li>)}</ul> : <p className="empty small">{activity.data ? '아직 기록이 없어요.' : '불러오는 중…'}</p>}</section>}
    </div>
  </AdminShell>;
}

/* ───────── 계정 및 권한 ───────── */
export function AccountsPage() {
  const { serviceSession, profile, isHost, actualProfile } = useApp();
  const accounts = useLoad(() => apiRequest(serviceSession, '/profiles'), [serviceSession]);
  const companies = useLoad(() => apiRequest(serviceSession, '/companies'), [serviceSession]);
  const roster = useLoad(() => apiRequest(serviceSession, '/consultants').catch(() => []), [serviceSession]);
  const rosterByEmail = useMemo(() => new Map((roster.data || []).filter(row => row.email).map(row => [row.email.toLowerCase(), row])), [roster.data]);
  const [busy, setBusy] = useState(false), [note, setNote] = useState(null), [q, setQ] = useState(''), [filter, setFilter] = useState('all');
  const [approving, setApproving] = useState(null), [approveKind, setApproveKind] = useState('consultant');
  const [tab, setTab] = useState('list');
  useEffect(() => { try { const params = new URLSearchParams(window.location.search); if (params.get('tab') === 'access') setTab('access'); if (['pending', 'withdrawn'].includes(params.get('filter'))) setFilter(params.get('filter')); } catch { /* ignore */ } }, []);
  useAvatarUrls(serviceSession, accounts.data || []);
  const viewer = { ...profile, role: isHost ? 'host' : profile.role };
  async function update(person, patch) {
    if (busy) return;
    const name = person.display_name || '이 계정';
    const roleName = value => ({ host: '소유자', admin: '관리자', user: '사용자' })[value] || value;
    const risky = 'role' in patch ? `${name}의 역할을 ${roleName(person.role)} → ${roleName(patch.role)}(으)로 바꿀까요?`
      : patch.approved === false ? `${name}의 승인을 취소할까요? 바로 업무 화면에 접근할 수 없게 됩니다.`
      : patch.active === false ? `${name} 계정을 중지할까요? 로그인해도 업무를 할 수 없게 됩니다.`
      : patch.can_manage_people === true ? `${name}에게 구성원 정보 관리 권한을 줄까요? 다른 사람의 프로필 정보(역할 제외)를 고칠 수 있게 돼요.`
      : patch.can_manage_people === false ? `${name}의 구성원 정보 관리 권한을 뺄까요?` : '';
    if (patch.approved === true && !('user_kind' in patch)) { setApproveKind(person.user_kind === 'client' && person.approved ? 'client' : 'consultant'); setApproving(person); return; }
    if (risky && !window.confirm(risky)) return;
    setBusy(true); setNote(null);
    try { await apiRequest(serviceSession, '/profiles/' + person.id, { method: 'PATCH', body: patch }); await accounts.reload(); setNote({ tone: 'ok', text: '저장했습니다.' }); }
    catch (problem) { setNote({ tone: 'error', text: problem.message }); }
    finally { setBusy(false); }
  }
  const matches = p => filter === 'all' ? true : filter === 'withdrawn' ? !!p.withdrawn_at || !!p.purged_at : p.withdrawn_at ? false
    : filter === 'pending' ? !p.approved : filter === 'admin' ? isAdminRole(p) : p.can_manage_people;
  const list = (accounts.data || []).filter(p => matches(p) && (!q.trim() || [p.display_name, p.email].some(v => String(v || '').toLowerCase().includes(q.trim().toLowerCase()))));
  const pending = (accounts.data || []).filter(p => !p.approved && !p.withdrawn_at && !p.purged_at).length;
  const withdrawn = (accounts.data || []).filter(p => p.withdrawn_at || p.purged_at).length;
  async function restore(person) {
    if (busy) return;
    if (!window.confirm(`${person.display_name || '이 계정'}을(를) 복구할까요?\n보관 중인 이전 정보 그대로 바로 로그인해서 쓸 수 있게 돼요.`)) return;
    setBusy(true); setNote(null);
    try { await apiRequest(serviceSession, '/profiles/' + person.id + '/restore', { method: 'POST' }); await accounts.reload(); setNote({ tone: 'ok', text: '복구했습니다. 이제 로그인할 수 있어요.' }); }
    catch (problem) { setNote({ tone: 'error', text: problem.message }); }
    finally { setBusy(false); }
  }
  const tabs = <div className="tabs" role="tablist" aria-label="계정 화면">{[['list', '계정 목록'], ['access', '권한 한눈에']].map(([value, label]) => <button type="button" role="tab" key={value} aria-selected={tab === value} onClick={() => setTab(value)}>{label}</button>)}</div>;
  if (tab === 'access') return <AdminShell title="계정 및 권한" subtitle="모든 계정의 역할·팀·보는 범위를 한 표에서 보고, 여러 계정을 골라 한 번에 바꿔요.">
    {tabs}
    {accounts.error && <p className="alert error" role="alert">{accounts.error}</p>}
    <AccessMatrix accounts={accounts.data || []} roster={roster.data || []} onChanged={accounts.reload} />
  </AdminShell>;
  return <AdminShell title="계정 및 권한" subtitle="승인과 활성 상태를 확인한 뒤 역할·유형·업무 범위를 정하세요. 로그인 이메일은 누가 어떤 계정인지 확인하는 용도로만 표시해요.">
    {tabs}
    <section className="tile">
      <div className="filter-row">
        <label className="search-box"><Icon name="search" size={16} /><input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="이름이나 이메일로 찾기" aria-label="계정 검색" /></label>
        <div className="tabs" role="tablist">{[['all', '전체'], ['pending', `승인 대기 ${pending}`], ['admin', '관리자'], ['mgr', '구성원 관리'], ['withdrawn', `탈퇴 ${withdrawn}`]].map(([value, label]) => <button type="button" role="tab" key={value} aria-selected={filter === value} onClick={() => setFilter(value)}>{label}</button>)}</div>
      </div>
      <p className="alert info">소유자(host) 권한과 “구성원 정보 관리” 권한은 소유자만 줄 수 있어요. 본인과 소유자 계정의 권한 보호는 서버에서도 검사해요.</p>
      {accounts.error && <p className="alert error" role="alert">{accounts.error}</p>}{note && <p className={`alert ${note.tone === 'ok' ? 'ok' : 'error'}`} role="status">{note.text}</p>}
      <div className="table-wrap"><table className="data-table"><caption className="sr-only">업무 계정별 승인·역할·배정 범위</caption>
        <thead><tr><th scope="col">계정</th><th scope="col">역할·유형</th><th scope="col">소속 경영체</th><th scope="col">구성원 관리</th><th scope="col">승인·활성</th></tr></thead>
        <tbody>{list.map((person, index) => { const protectedAccount = !canEditRoles(viewer, person); return <tr key={person.id}>
          <td><div className="who"><Avatar person={person} session={serviceSession} size={34} /><div><b><PersonLink type="profile" id={person.id}>{person.display_name || `업무 계정 ${index + 1}`}</PersonLink>{person.id === actualProfile.id && <em className="me-tag">나</em>}</b>{person.email && <small className="account-email">{person.email}</small>}<small>{person.user_kind === 'consultant' ? '컨설턴트' : '경영체'} · {accountState(person).label}</small></div></div></td>
          <td><div className="stack"><select aria-label={`${person.display_name} 역할`} value={person.role} disabled={protectedAccount || busy} onChange={e => update(person, { role: e.target.value })}>{isHost && <option value="host">소유자(host)</option>}<option value="admin">관리자</option><option value="user">사용자</option>{!isHost && person.role === 'host' && <option value="host">소유자(host)</option>}</select>
            <select aria-label={`${person.display_name} 유형`} value={person.user_kind || 'client'} disabled={protectedAccount || busy} onChange={e => update(person, { user_kind: e.target.value })}><option value="consultant">컨설턴트</option><option value="client">경영체</option></select></div></td>
          <td><select aria-label={`${person.display_name} 경영체`} value={person.company_id || ''} disabled={protectedAccount || busy} onChange={e => update(person, { company_id: e.target.value || null })}><option value="">미배정</option>{(companies.data || []).map(company => <option key={company.id} value={company.id}>{company.business_name}</option>)}</select></td>
          <td>{isAdminRole(person) ? <span className="muted">관리자 권한 포함</span> : <button className={`toggle ${person.can_manage_people ? 'on' : ''}`} disabled={!canGrantPeopleManager(viewer) || busy} aria-pressed={!!person.can_manage_people} onClick={() => update(person, { can_manage_people: !person.can_manage_people })} title={canGrantPeopleManager(viewer) ? '' : '소유자만 바꿀 수 있어요.'}>{person.can_manage_people ? '권한 있음' : '없음'}</button>}</td>
          <td>{(person.withdrawn_at || person.purged_at) ? <div className="stack withdrawn-cell">
            <span className={`pill ${person.purged_at ? '' : 'red'}`}>{person.purged_at ? '탈퇴 · 정보 삭제됨' : '탈퇴'}</span>
            {person.withdrawn_at && <small>탈퇴 {formatDate(person.withdrawn_at)} · 보관 {formatDate(person.retain_until)}까지</small>}
            {person.withdraw_reason && <small className="muted">사유: {person.withdraw_reason}</small>}
            {!person.purged_at && <button type="button" className="toggle" disabled={busy || protectedAccount} onClick={() => restore(person)}>복구</button>}
          </div> : <div className="stack row">{person.rejoined_at && !person.approved && <span className="badge amber" title={`${formatDate(person.rejoined_at)}에 이전 정보로 다시 가입`}>다시 가입</span>}<button className={`toggle ${person.approved ? 'on' : ''}`} disabled={protectedAccount || busy} onClick={() => update(person, { approved: !person.approved })}>{person.approved ? '승인됨' : '승인 대기'}</button>{person.email_unconfirmed && <span className="badge amber" title="이메일 확인 메일이 도착하지 않아도 승인하면 로그인할 수 있어요.">이메일 미확인</span>}<button className={`toggle ${person.active ? 'on' : ''}`} disabled={protectedAccount || busy} onClick={() => update(person, { active: !person.active })}>{person.active ? '활성' : '중지'}</button>{!person.approved && rosterByEmail.get(String(person.email || '').toLowerCase()) && !rosterByEmail.get(String(person.email || '').toLowerCase()).profile_id && <button type="button" className="toggle" disabled={busy || protectedAccount} title="컨설턴트 명단에 같은 이메일이 있어요. 승인하면 명단과 자동으로 연결돼요." onClick={() => update(person, { user_kind: 'consultant', approved: true })}>컨설턴트로 승인 ({rosterByEmail.get(String(person.email || '').toLowerCase()).name})</button>}</div>}</td>
        </tr>; })}</tbody></table>
        {accounts.data && !list.length && <p className="empty">조건에 맞는 계정이 없어요.</p>}</div>
    </section>
    {approving && <div className="modal-back" role="presentation" onClick={() => setApproving(null)} onKeyDown={e => { if (e.key === 'Escape') setApproving(null); }}><div className="modal" role="dialog" aria-modal="true" aria-label="계정 승인" onClick={e => e.stopPropagation()}>
      <h2>{approving.display_name || '이 계정'} 승인</h2>
      <p>{approving.email}</p>
      <label className="field">유형<select value={approveKind} onChange={e => setApproveKind(e.target.value)} autoFocus><option value="consultant">컨설턴트 (로그인해서 업무)</option><option value="client">경영체 (로그인하지 않는 기록용)</option></select></label>
      {approving.email_unconfirmed && <p className="muted">승인하면 이메일 확인도 함께 처리돼요.</p>}
      <div className="modal-actions"><button type="button" onClick={() => setApproving(null)}>취소</button><button type="button" className="primary" disabled={busy} onClick={async () => { const target = approving; setApproving(null); await update(target, { approved: true, user_kind: approveKind }); }}>승인</button></div>
    </div></div>}
  </AdminShell>;
}

/* ───────── 사람 관리 ───────── */
export function AdminPeoplePage() {
  const { serviceSession } = useApp();
  const { people, error } = usePeople(serviceSession);
  const [q, setQ] = useState('');
  useAvatarUrls(serviceSession, people || []);
  const list = (people || []).filter(p => !q.trim() || [p.display_name, p.title, p.department, p.region].some(v => String(v || '').toLowerCase().includes(q.trim().toLowerCase())));
  return <AdminShell title="사람 관리" subtitle="구성원의 직함·소속·연락처 같은 프로필 정보를 고쳐요. 역할과 승인은 ‘계정 및 권한’에서 바꿔요." need="people">
    <section className="tile">
      <div className="filter-row"><label className="search-box"><Icon name="search" size={16} /><input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="이름, 직함, 소속으로 찾기" aria-label="구성원 검색" /></label><Link className="ghost-button" href="/admin/people/board">부서별 보드에서 옮기기</Link></div>
      {error && <p className="alert error" role="alert">{error}</p>}
      <div className="table-wrap"><table className="data-table"><thead><tr><th scope="col">이름</th><th scope="col">직함</th><th scope="col">소속</th><th scope="col">연락처</th><th scope="col">지역</th><th scope="col"><span className="sr-only">수정</span></th></tr></thead>
        <tbody>{list.map(person => <tr key={person.id}><td><div className="who"><Avatar person={person} session={serviceSession} size={34} /><div><b><PersonLink type="profile" id={person.id}>{person.display_name}</PersonLink></b><small>{roleChip(person)}{person.can_manage_people ? ' · 구성원 관리' : ''}</small></div></div></td>
          <td>{person.title || '—'}</td><td>{person.department || '—'}</td><td>{(person.masked || []).includes('phone') ? <span className="lock"><Icon name="lock" size={13} /> 비공개</span> : person.phone || '—'}</td><td>{(person.masked || []).includes('region') ? <span className="lock"><Icon name="lock" size={13} /> 비공개</span> : person.region || '—'}</td>
          <td><Link className="ghost-button small" href={'/admin/people/' + person.id}>보기·수정</Link></td></tr>)}</tbody></table>
        {people && !list.length && <p className="empty">조건에 맞는 구성원이 없어요.</p>}</div>
    </section>
  </AdminShell>;
}

/* ───────── 개인정보 공개 범위 ───────── */
export function PrivacyPage() {
  const { serviceSession } = useApp();
  const settings = useLoad(() => apiRequest(serviceSession, '/privacy-settings'), [serviceSession]);
  const [draft, setDraft] = useState(null), [busy, setBusy] = useState(false), [note, setNote] = useState(null);
  useEffect(() => { if (settings.data) setDraft({ ...DEFAULT_PRIVACY, ...settings.data }); }, [settings.data]);
  const changed = draft && PRIVACY_FIELDS.filter(field => draft[field] !== ({ ...DEFAULT_PRIVACY, ...settings.data })[field]);
  async function save() {
    if (!changed?.length || busy) return;
    if (!window.confirm(`${changed.map(f => FIELD_LABELS[f]).join(', ')}의 공개 범위를 바꿀까요? 바로 모든 구성원 화면에 적용돼요.`)) return;
    setBusy(true); setNote(null);
    try { await apiRequest(serviceSession, '/privacy-settings', { method: 'PATCH', body: Object.fromEntries(changed.map(f => [f, draft[f]])) }); await settings.reload(); setNote({ tone: 'ok', text: '공개 범위를 저장했어요.' }); }
    catch (problem) { setNote({ tone: 'error', text: problem.message }); }
    finally { setBusy(false); }
  }
  return <AdminShell title="개인정보 공개 범위" subtitle="구성원 화면에서 각 정보를 누가 볼 수 있는지 정해요. 본인과 관리자는 항상 볼 수 있어요.">
    <section className="tile">
      {settings.error && <p className="alert error" role="alert">{settings.error}</p>}{note && <p className={`alert ${note.tone === 'ok' ? 'ok' : 'error'}`} role="status">{note.text}</p>}
      {draft && <div className="table-wrap"><table className="data-table matrix"><caption className="sr-only">정보별 공개 범위</caption><thead><tr><th scope="col">정보</th>{PRIVACY_LEVELS.map(([value, label]) => <th scope="col" key={value}>{label}</th>)}</tr></thead>
        <tbody>{PRIVACY_FIELDS.map(field => <tr key={field}><th scope="row">{FIELD_LABELS[field]}</th>{PRIVACY_LEVELS.map(([value, label]) => <td key={value}><label className="radio-cell"><input type="radio" name={'privacy-' + field} checked={draft[field] === value} onChange={() => { setDraft({ ...draft, [field]: value }); setNote(null); }} aria-label={`${FIELD_LABELS[field]} — ${label}`} /><span aria-hidden="true" /></label></td>)}</tr>)}</tbody></table></div>}
      <div className="form-actions"><span className="hint">“관리자·구성원 관리자”는 소유자·관리자와 구성원 정보 관리 권한이 있는 사람이에요.</span><button type="button" className="ghost-button" disabled={!changed?.length || busy} onClick={() => setDraft({ ...DEFAULT_PRIVACY, ...settings.data })}>되돌리기</button><button type="button" className="primary" disabled={!changed?.length || busy} onClick={save}>{busy ? '저장 중…' : '저장'}</button></div>
    </section>
  </AdminShell>;
}

/* ───────── 활동 기록 ───────── */
export function ActivityPage() {
  const { serviceSession, isHost } = useApp();
  const accounts = useLoad(() => apiRequest(serviceSession, '/profiles'), [serviceSession]);
  const companies = useLoad(() => apiRequest(serviceSession, '/companies'), [serviceSession]);
  return <AdminShell title="활동 기록" subtitle="사용자들의 변경·삭제 내역을 보고 필요하면 되돌려요.">
    <ActivityLog session={serviceSession} people={accounts.data || []} companies={companies.data || []} host={isHost} />
  </AdminShell>;
}

/* ───────── 발송 이력 ───────── */
export function DeliveryPage() {
  const { serviceSession } = useApp();
  const router = useRouter();
  const mails = useLoad(() => apiRequest(serviceSession, '/delivery-history'), [serviceSession]);
  const companies = useLoad(() => apiRequest(serviceSession, '/companies'), [serviceSession]);
  return <AdminShell title="발송 이력" subtitle="경영체에 보낸 안내 메일의 처리 결과를 확인해요.">
    <ReplyToCard session={serviceSession} />
    <DeliveryHistory messages={mails.data || []} companies={companies.data || []} error={mails.error} onRefresh={mails.reload} onOpen={company => router.push('/?c=' + company.id + '&t=history')} />
  </AdminShell>;
}

// 사이트 전체 설정: 회신 주소, 안내 메일 알림 시각(기본 오전 10시)·전날 알림. '기본값으로 되돌리기'로 한 번에 초기화.
function ReplyToCard({ session }) {
  const setting = useLoad(() => apiRequest(session, '/settings/site'), [session]);
  const [form, setForm] = useState(null), [busy, setBusy] = useState(false), [note, setNote] = useState(null);
  const current = setting.data || null, defaults = current?.defaults || { reply_to: 'sasurae@intw.co.kr', notify_time: '10:00', notify_day_before: 'on' };
  const shown = { reply_to: '', notify_time: '10:00', notify_day_before: 'on', ...(current || {}), ...(form || {}) };
  const changed = !!current && ['reply_to', 'notify_time', 'notify_day_before'].some(key => shown[key] !== current[key]);
  const isDefault = !!current && ['reply_to', 'notify_time', 'notify_day_before'].every(key => current[key] === defaults[key]);
  const set = (key, value) => setForm(prev => ({ ...(prev || {}), [key]: value }));
  async function save(event) {
    event.preventDefault(); setBusy(true); setNote(null);
    try { await apiRequest(session, '/settings/site', { method: 'PUT', body: { reply_to: shown.reply_to, notify_time: shown.notify_time, notify_day_before: shown.notify_day_before } }); setForm(null); await setting.reload(); setNote({ tone: 'ok', text: `저장했어요. 회신은 ${shown.reply_to}, 알림은 보낼 날${shown.notify_day_before === 'on' ? ' 전날·당일' : ' 당일'} ${shown.notify_time}에 떠요.` }); }
    catch (problem) { setNote({ tone: 'error', text: problem.message }); } finally { setBusy(false); }
  }
  async function reset() {
    if (!window.confirm(`전체 설정을 기본값으로 되돌릴까요?\n· 회신 받을 이메일: ${defaults.reply_to}\n· 안내 메일 알림: 보낼 날 전날·당일 ${defaults.notify_time}`)) return;
    setBusy(true); setNote(null);
    try { await apiRequest(session, '/settings/site/reset', { method: 'POST', body: {} }); setForm(null); await setting.reload(); setNote({ tone: 'ok', text: '전체 설정을 기본값으로 되돌렸어요.' }); }
    catch (problem) { setNote({ tone: 'error', text: problem.message }); } finally { setBusy(false); }
  }
  return <form className="tile reply-to-card" onSubmit={save}>
    <div className="tile-head"><div><h2>메일·알림 설정</h2><p className="sub">사이트 전체에 적용돼요. 바꾸면 다음 메일·알림부터 바로 반영돼요.</p></div>
      <button type="button" className="ghost-button" disabled={busy || !current || isDefault} onClick={reset} title={isDefault ? '지금이 기본값이에요' : ''}>전체 기본값으로 되돌리기</button></div>
    <label className="site-setting">회신 받을 이메일<small>경영체 안내·AC/VC 모집·확정·컨설턴트 안내 메일에서 '답장'을 누르면 이 주소로 와요. (기본 {defaults.reply_to})</small>
      <input type="email" required value={shown.reply_to} onChange={event => set('reply_to', event.target.value)} placeholder={defaults.reply_to} /></label>
    <div className="site-setting-row">
      <label className="site-setting">안내 메일 알림 시각<small>AC/VC 1·2·3·4차 모집, 경영체 안내를 보낼 날 이 시각에 관리자·인트윈 전원에게 알림이 가요. (기본 {defaults.notify_time})</small>
        <input type="time" required step="60" value={shown.notify_time} onChange={event => set('notify_time', event.target.value)} /></label>
      <label className="site-setting check"><input type="checkbox" checked={shown.notify_day_before === 'on'} onChange={event => set('notify_day_before', event.target.checked ? 'on' : 'off')} />전날 같은 시각에도 미리 알림</label>
    </div>
    <div className="reply-to-row"><span className="fine-print">알림은 관리자 중 누구든 사이트를 열어 두면 그 시각에 만들어져 모두에게 가요. 아무도 안 열었다면 다음에 열 때 바로 떠요.</span>
      <button className="primary" disabled={busy || !changed || !shown.reply_to}>{busy ? '저장 중…' : '저장'}</button></div>
    {setting.error && <p className="alert error">{setting.error}</p>}{note && <p className={`alert ${note.tone === 'ok' ? 'ok' : 'error'}`} role="status">{note.text}</p>}
    <p className="fine-print">AC/VC 안내 메일은 '안내 메일 &gt; 행사 정보'에서 회차별 회신 주소를 따로 적으면 그 회차만 그 주소를 써요.</p>
  </form>;
}

/* ───────── KPI 목표·수기 보정 ───────── */
export function KpiPage() {
  const { serviceSession } = useApp();
  return <AdminShell title="KPI 목표·보정" subtitle="대시보드 맨 위 카드(기업진단·맞춤형 컨설팅·사업설명회)의 목표와 수기 보정을 정해요. 자동 집계는 그대로 두고 그 위에 더하거나 바꿔요."
    actions={<Link className="ghost-button" href="/">대시보드 보기</Link>}>
    <KpiSettingsCard session={serviceSession} />
  </AdminShell>;
}

/* ───────── 단가 설정 ───────── */
export function RatesPage() {
  const { serviceSession } = useApp();
  return <AdminShell title="단가 설정" subtitle="회차 종류별 외부용(농금원 청구)·내부용(인트윈 내부) 단가를 수도권·지방으로 나눠 정해요. 보고·정산 화면이 이 표로 금액을 계산해요."
    actions={<Link className="ghost-button" href="/?s=settlement">보고·정산 보기</Link>}>
    <RateTable session={serviceSession} />
  </AdminShell>;
}

export function FilesPage() {
  const { serviceSession, profile } = useApp();
  return <AdminShell title="자료·산출물 관리" subtitle="올라온 자료·사수래 AI 보고서·검토의견서를 한곳에서 보고, 내려받아 인트윈 Google Drive에 올린 뒤 링크로 바꿔 저장소를 가볍게 해요.">
    <FileManager session={serviceSession} profile={profile} />
  </AdminShell>;
}

export function TemplatesPage() {
  const { serviceSession } = useApp();
  return <AdminShell title="양식 관리" subtitle="관리일지(기준 파일)·세부 청구내역·검토의견서 PPT 양식을 바꾸고 버전을 관리해요. 내려받기 화면은 여기서 '사용 중'인 양식을 씁니다."
    actions={<Link className="ghost-button" href="/?s=reports">보고 현황 보기</Link>}>
    <TemplateManager session={serviceSession} />
  </AdminShell>;
}

/* ───────── 가상 화면 관리 ───────── */
export function PseudoPage() {
  return <AdminShell title="가상 화면 관리" subtitle="연습용 가상 화면 데이터를 비우거나(실데이터 테스트 준비) 더미(예시) 버전으로 되돌려요. 바꾸기 전 상태는 자동으로 백업돼요.">
    <PseudoAdmin />
  </AdminShell>;
}

/* ───────── 데이터 관리 ───────── */
export function DataPage() {
  const { serviceSession } = useApp();
  const history = useLoad(() => apiRequest(serviceSession, '/companies/import-history'), [serviceSession]);
  const [note, setNote] = useState(null), [busy, setBusy] = useState(false);
  async function undo(item) {
    if (!window.confirm(`${item.source_filename || '이 업로드'}에서 추가된 ${item.inserted_count}개 경영체를 되돌릴까요? 수정했거나 회차가 연결된 데이터는 안전을 위해 취소되지 않습니다.`)) return;
    setBusy(true); setNote(null);
    try { await apiRequest(serviceSession, '/companies/import-undo', { method: 'POST', body: { batch_id: item.id } }); await history.reload(); setNote({ tone: 'ok', text: '업로드를 취소했어요.' }); }
    catch (problem) { setNote({ tone: 'error', text: problem.message }); }
    finally { setBusy(false); }
  }
  return <AdminShell title="데이터 관리" subtitle="주간 엑셀 업로드 이력을 보고, 잘못 올린 파일은 취소해요." actions={<Link className="primary" href="/?s=import">엑셀 올리러 가기</Link>}>
    <section className="tile">
      {history.error && <p className="alert error" role="alert">{history.error}</p>}{note && <p className={`alert ${note.tone === 'ok' ? 'ok' : 'error'}`} role="status">{note.text}</p>}
      <div className="table-wrap"><table className="data-table"><caption className="sr-only">엑셀 업로드 이력과 취소</caption><thead><tr><th scope="col">파일</th><th scope="col">올린 사람·시각</th><th scope="col">결과</th><th scope="col">작업</th></tr></thead>
        <tbody>{(history.data || []).map(item => <tr key={item.id}><td>{item.source_filename || '파일명 없음'}</td><td><b><PersonName type="profile" id={item.actor_id} name={item.uploaded_by} /></b><small><time dateTime={item.created_at}>{when(item.created_at)}</time></small></td><td>받음 {item.received_count ?? '—'} · 등록 {item.inserted_count} · 중복 {item.duplicate_count} · 오류 {item.invalid_count}</td>
          <td>{item.undone_at ? <span className="pill">취소됨</span> : item.inserted_count > 0 ? <button type="button" className="ghost-button danger small" disabled={busy} onClick={() => undo(item)}>업로드 취소</button> : <span className="muted">등록 없음</span>}</td></tr>)}</tbody></table>
        {history.data && !history.data.length && <p className="empty">업로드 이력이 없어요.</p>}</div>
    </section>
  </AdminShell>;
}

/* ───────── 받은 의견 ───────── */
const CLAUDE_FILTERS = [['all', 'Claude 전체'], ['busy', '대기·분석 중'], ['proposed', '수정안 준비'], ['pr_open', 'PR 열림'], ['applied', '반영됨'], ['failed', '실패'], ['no_key', '키 없음·한도']];
const claudeMatch = (row, value) => value === 'all' || (value === 'busy' ? claudeBusy(row.claude_status) : value === 'no_key' ? ['no_key', 'limited'].includes(row.claude_status) : row.claude_status === value);
export function FeedbackPage() {
  const { serviceSession } = useApp();
  const feedback = useLoad(() => apiRequest(serviceSession, '/feedback'), [serviceSession]);
  const { people } = usePeople(serviceSession);
  const names = useMemo(() => Object.fromEntries((people || []).map(p => [p.id, p.display_name])), [people]);
  const [filter, setFilter] = useState('all'), [urgentOnly, setUrgentOnly] = useState(false), [claude, setClaude] = useState('all'), [kind, setKind] = useState('all');
  const [zoom, setZoom] = useState(''), [problem, setProblem] = useState(''), [working, setWorking] = useState('');
  async function act(item, run) {
    setWorking(item.id); setProblem('');
    try { await run(); await feedback.reload(); } catch (error) { setProblem(error.message || '처리하지 못했어요. 다시 시도해 주세요.'); } finally { setWorking(''); }
  }
  const mark = (item, status) => act(item, () => apiRequest(serviceSession, '/feedback/' + item.id, { method: 'PATCH', body: { status } }));
  const applied = item => act(item, () => apiRequest(serviceSession, '/feedback/' + item.id, { method: 'PATCH', body: { claude_status: 'applied' } }));
  const retry = item => act(item, () => apiRequest(serviceSession, '/feedback/' + item.id + '/claude', { method: 'POST' }));
  const all = feedback.data || [];
  const rows = all.filter(item => (filter === 'all' || item.status === filter) && (!urgentOnly || item.urgent) && (kind === 'all' || item.kind === kind) && (!item.urgent ? claude === 'all' : claudeMatch(item, claude)));
  const busyCount = all.filter(item => item.urgent && claudeBusy(item.claude_status)).length;
  useEffect(() => { if (!busyCount) return undefined; const timer = setInterval(feedback.reload, 8000); return () => clearInterval(timer); }, [busyCount]); // eslint-disable-line react-hooks/exhaustive-deps
  const urgentCount = all.filter(item => item.urgent && item.status !== 'done').length;
  return <AdminShell title="받은 의견" subtitle="‘의견 보내기’로 들어온 의견이에요. 긴급 의견은 Claude가 수정안을 만들고, 관리자가 검토한 뒤 반영해요.">
    <section className="tile">
      <ClaudeReadinessNote session={serviceSession} />
      <div className="tabs" role="tablist">{[['all', '전체'], ['new', '새 의견'], ['read', '확인함'], ['done', '처리 완료']].map(([value, label]) => <button type="button" role="tab" key={value} aria-selected={filter === value} onClick={() => setFilter(value)}>{label}</button>)}</div>
      <div className="fb-filters">
        <label className={`fb-urgent-filter${urgentOnly ? ' on' : ''}`}><input type="checkbox" checked={urgentOnly} onChange={event => setUrgentOnly(event.target.checked)} /> 긴급만 {urgentCount > 0 && <span className="pill red">{urgentCount}</span>}</label>
        <select value={claude} onChange={event => setClaude(event.target.value)} aria-label="Claude 처리 상태">{CLAUDE_FILTERS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
        <select value={kind} onChange={event => setKind(event.target.value)} aria-label="의견 종류"><option value="all">종류 전체</option>{FEEDBACK_KINDS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
        <span className="spacer" /><small className="muted">{rows.length}건</small>
      </div>
      {feedback.error && <p className="alert error" role="alert">{feedback.error}</p>}
      {problem && <p className="alert error" role="alert">{problem}</p>}
      <ul className="feedback-list">{rows.map(item => <li key={item.id} className={item.urgent ? 'fb-urgent-row' : ''}>
        <div className="fl-head">{item.urgent && <span className="pill red">긴급</span>}<span className={`role-chip chip-${item.kind}`}>{KIND_LABEL[item.kind] || item.kind}</span><b><PersonName type="profile" id={item.user_id} name={item.sender_name || names[item.user_id]} fallback="구성원" /></b><time>{when(item.created_at)}</time><span className={`pill ${item.status === 'done' ? 'green' : item.status === 'new' ? 'amber' : ''}`}>{FEEDBACK_STATUS[item.status]}</span>{item.urgent && <span className={`pill ${claudeTone(item.claude_status)}`} title="Claude 처리 상태">Claude · {claudeLabel(item.claude_status)}</span>}</div>
        <div className="fb-body">
          <p>{item.message}</p>
          {item.screenshot_url && <button type="button" className="fb-thumb-img" onClick={() => setZoom(item.screenshot_url)} aria-label="캡처 크게 보기"><img src={item.screenshot_url} alt="사용자가 보낸 화면 캡처" /></button>}
        </div>
        {item.urgent && <div className="fb-claude-box">
          {item.claude_summary ? <p className="fb-summary">{item.claude_summary}</p> : <p className="muted">{claudeUserText(item)}</p>}
          {item.claude_error && <p className="err-text">{item.claude_error}</p>}
          {item.pr_url && <a className="text-button" href={item.pr_url} target="_blank" rel="noopener noreferrer"><Icon name="external" size={13} /> PR 열기(검토·병합)</a>}
          {item.claude_patch && <details className="fb-patch"><summary>수정안(diff) 보기</summary><pre>{item.claude_patch}</pre></details>}
          {item.claude_updated_at && <small className="muted">Claude 기록 {when(item.claude_updated_at)}{item.claude_attempts > 1 ? ` · ${item.claude_attempts}번째 시도` : ''}</small>}
        </div>}
        <div className="fl-foot">{item.page && <small>{item.page}</small>}<span className="spacer" />
          {item.urgent && !claudeBusy(item.claude_status) && item.claude_status !== 'applied' && <button type="button" className="text-button" disabled={working === item.id} onClick={() => retry(item)}>Claude에게 다시 맡기기</button>}
          {item.urgent && ['proposed', 'pr_open'].includes(item.claude_status) && <button type="button" className="text-button" disabled={working === item.id} onClick={() => applied(item)}>반영됨으로 표시</button>}
          {item.status !== 'read' && item.status !== 'done' && <button type="button" className="text-button" disabled={working === item.id} onClick={() => mark(item, 'read')}>확인함으로</button>}
          {item.status !== 'done' && <button type="button" className="text-button" disabled={working === item.id} onClick={() => mark(item, 'done')}>처리 완료</button>}
          {item.status === 'done' && <button type="button" className="text-button" disabled={working === item.id} onClick={() => mark(item, 'new')}>다시 열기</button>}</div></li>)}</ul>
      {feedback.data && !rows.length && <p className="empty">{all.length ? '조건에 맞는 의견이 없어요.' : '받은 의견이 없어요.'}</p>}
    </section>
    {zoom && <div className="fb-zoom" role="dialog" aria-label="캡처 크게 보기" onClick={() => setZoom('')}><img src={zoom} alt="화면 캡처" /><button type="button" className="icon-plain" aria-label="닫기"><Icon name="close" size={18} /></button></div>}
  </AdminShell>;
}

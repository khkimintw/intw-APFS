'use client';
// 사람 상세 사이드바. 어느 화면에서든 <PersonLink type id>이름</PersonLink> 또는 usePersonPanel().openPerson({type,id})로 연다.
// type: 'profile'(로그인 계정) | 'consultant'(컨설턴트 명단) | 'contact'(AC/VC 심사역, 관리자만).
// 고치기 권한은 서버가 내려 준 permissions(칸 목록)를 따른다. 가상 화면에서도 같은 API(가상 처리)로 동작한다.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../AppProvider';
import AvailabilityMini from '../availability/AvailabilityMini';
import { apiRequest } from '../../modules/api';
import { initials, roleChip, ROLE_LABEL } from '../../modules/people';
import { PANEL_LABELS, canEditAny } from '../../modules/personPanel';
import { canOpenPerson } from '../../modules/personLink';
import { formatDate, formatDateTime } from '../../modules/format';
import Link from 'next/link';
import { AttendeeCompare, ReportedNote } from '../outreach/AttendeeNote';
import './personPanel.css';

const PanelContext = createContext(null);
export const usePersonPanel = () => useContext(PanelContext);

export function PersonPanelProvider({ children }) {
  const [target, setTarget] = useState(null);
  const [tick, setTick] = useState(0);
  const viewer = useApp()?.profile;
  const companyOpener = useRef(null);
  const opener = useRef(null);
  const openPerson = useCallback(next => {
    if (!next?.id || !['profile', 'consultant', 'contact'].includes(next.type)) return;
    opener.current = typeof document !== 'undefined' ? document.activeElement : null;
    setTarget({ type: next.type, id: next.id });
  }, []);
  const closePerson = useCallback(() => {
    setTarget(null);
    const el = opener.current; opener.current = null;
    if (el && typeof el.focus === 'function') setTimeout(() => el.focus(), 0);
  }, []);
  const ctx = useMemo(() => ({
    openPerson, closePerson, personTick: tick,
    // 이름을 눌러 열 수 있는지(심사역은 관리자만). 못 열면 PersonLink가 글자로만 보인다.
    canOpen: (type, id) => canOpenPerson(type, id, viewer),
    // 기업 상세를 여는 방법은 업무 화면(Workspace)이 등록한다. 없으면 경영체 이름은 글자로만 보인다.
    setCompanyOpener: fn => { companyOpener.current = fn; },
    openCompany: id => companyOpener.current?.(id),
    hasCompanyOpener: () => !!companyOpener.current,
  }), [openPerson, closePerson, tick, viewer]);
  return <PanelContext.Provider value={ctx}>
    {children}
    {target && <PersonDrawer key={target.type + ':' + target.id} target={target} onClose={closePerson} onSaved={() => setTick(n => n + 1)} onOpen={openPerson} />}
  </PanelContext.Provider>;
}

/** 이름을 누르면 사람 상세가 열린다. 버튼이라 키보드(Enter·Space)로도 연다. 사이드바가 없는 곳에서는 글자만 보인다. */
export function PersonLink({ type = 'profile', id, children, className = '', title }) {
  const panel = usePersonPanel();
  if (!panel || !id || panel.canOpen?.(type, id) === false) return <>{children}</>;
  // 버튼·링크 안에도 들어가므로 <button> 대신 role=button 인 span(버튼 안 버튼 금지 규칙 회피). Enter·Space로도 열린다.
  const open = event => { event.stopPropagation(); event.preventDefault(); panel.openPerson({ type, id }); };
  return <span role="button" tabIndex={0} className={'person-link ' + className} title={title || '상세 보기'}
    onClick={open} onPointerDown={event => event.stopPropagation()}
    onKeyDown={event => { event.stopPropagation(); if (event.key === 'Enter' || event.key === ' ') open(event); }} draggable={false}>{children}</span>;
}

/** 위 막대의 '내 이름': 누르면 내 상세 사이드바가 열린다(로그인 없는 미리보기는 내 프로필 화면으로). */
export function MeButton({ profile, className = 'util-link', children }) {
  const panel = usePersonPanel();
  if (!panel || !profile?.id || profile.id === 'preview') return <Link className={className} href="/settings/profile" title="내 프로필">{children}</Link>;
  return <button type="button" className={className + ' me-button'} title="내 정보 보기·고치기" onClick={() => panel.openPerson({ type: 'profile', id: profile.id })}>{children}</button>;
}

const list = value => (Array.isArray(value) ? value : String(value || '').split(/[,\n，、]/)).map(item => String(item).trim()).filter(Boolean);
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const FIELD_KIND = { bio: 'area', memo: 'area', note: 'area', expertise: 'tags', region_tags: 'tags', capacity: 'number', last_year: 'number', tier: 'number',
  active: 'bool', approved: 'bool', recent_participant: 'bool', is_head: 'bool', can_manage_people: 'bool' };
const STATUS_LABEL = { applied: '참여 희망', confirmed: '확정', declined: '불참' };
const KIND_SHORT = { diagnosis: '진단', custom: '맞춤' };

function initialDraft(data) {
  const p = data.profile || {}, c = data.consultant || {}, k = data.contact || {}, a = data.account || {};
  return {
    profile: { display_name: p.display_name || '', title: p.title || '', department: p.department || '', phone: p.phone || '', bio: p.bio || '', expertise: (p.expertise || []).join(', '), region: p.region || '' },
    consultant: { name: c.name || '', phone: c.phone || '', email: c.email || '', region: (c.region || []).join(', '), expertise: (c.expertise || []).join(', '), capacity: c.capacity ?? '', memo: c.memo || '', team: c.team || '', active: c.active !== false, is_head: !!c.is_head, head_id: c.head_id || '' },
    contact: { org: k.org || '', name: k.name || '', title: k.title || '', email: k.email || '', phone: k.phone || '', recent_participant: !!k.recent_participant, last_year: k.last_year ?? '', tier: k.tier ?? '', note: k.note || '', active: k.active !== false },
    account: { role: a.role || 'user', user_kind: a.user_kind || 'client', approved: !!a.approved, active: !!a.active, can_manage_people: !!a.can_manage_people },
  };
}
// 바뀐 칸만 서버 형식으로 보낸다.
function changes(data, draft) {
  const base = initialDraft(data), out = {};
  for (const section of ['profile', 'consultant', 'contact', 'account']) {
    const allowed = data.permissions?.[section] || [];
    const patch = {};
    for (const key of allowed) {
      if (!(key in draft[section]) || same(draft[section][key], base[section][key])) continue;
      let value = draft[section][key];
      if (section === 'consultant' && (key === 'region' || key === 'expertise')) value = list(value);
      else if (section === 'profile' && key === 'expertise') value = list(value);
      else if (key === 'capacity' || key === 'last_year' || key === 'tier') value = value === '' ? null : Number(value);
      else if (key === 'head_id') value = value || null;
      patch[key] = value;
    }
    if (Object.keys(patch).length) out[section] = patch;
  }
  return out;
}

function PersonDrawer({ target, onClose, onSaved, onOpen }) {
  const app = useApp();
  const panel = usePersonPanel();
  const session = app.serviceSession;
  const [data, setData] = useState(null), [error, setError] = useState(''), [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(null), [busy, setBusy] = useState(false), [note, setNote] = useState(''), [heads, setHeads] = useState([]);
  const ref = useRef(null);
  const load = useCallback(async () => {
    setError('');
    try { const next = await apiRequest(session, `/person-panel/${target.type}/${encodeURIComponent(target.id)}`); setData(next); setDraft(initialDraft(next)); }
    catch (problem) { setError(problem.message || '정보를 불러오지 못했어요.'); }
  }, [session, target.type, target.id]);
  useEffect(() => { load(); }, [load]);
  // 처음 열 때 사이드바로 초점을 옮기고, Esc로 닫고, Tab은 사이드바 안에서만 돈다.
  useEffect(() => { ref.current?.focus(); }, []);
  useEffect(() => {
    function onKey(event) {
      if (event.key === 'Escape') { event.preventDefault(); if (editing && !busy) { setEditing(false); setDraft(data ? initialDraft(data) : null); } else onClose(); return; }
      if (event.key !== 'Tab' || !ref.current) return;
      const items = [...ref.current.querySelectorAll('button,[href],input,select,textarea,[tabindex]:not([tabindex="-1"])')].filter(el => !el.disabled && el.offsetParent !== null);
      if (!items.length) return;
      const first = items[0], last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose, editing, busy, data]);
  useEffect(() => {
    if (!editing || !(data?.permissions?.consultant || []).includes('head_id')) return;
    apiRequest(session, '/consultants').then(rows => setHeads((rows || []).filter(row => row.is_head && row.id !== data.consultant?.id))).catch(() => setHeads([]));
  }, [editing, data, session]);

  async function save(event) {
    event.preventDefault();
    const body = changes(data, draft);
    if (!Object.keys(body).length) { setEditing(false); return; }
    if (body.account && (body.account.active === false || body.account.approved === false) && !window.confirm(`${data.name}님의 로그인을 막을까요? (승인 해제·비활성)`)) return;
    setBusy(true); setError(''); setNote('');
    try {
      const next = await apiRequest(session, `/person-panel/${target.type}/${encodeURIComponent(target.id)}`, { method: 'PATCH', body });
      setData(next); setDraft(initialDraft(next)); setEditing(false); setNote('저장했어요.'); onSaved();
      if (next.self) { if (app.pseudoMode) app.refreshPseudoProfile(); else apiRequest(app.liveSession, '/me').then(me => app.onProfile(me)).catch(() => {}); }
    } catch (problem) { setError(problem.message || '저장하지 못했어요. 입력을 확인해 주세요.'); }
    finally { setBusy(false); }
  }
  // 응답 화면에서 받은 본인 정보 수정 요청 반영/무시(안내 메일 화면과 같은 API)
  async function resolveReported(row, action) {
    if (action === 'apply' && !window.confirm(`${data.name}님 명단 정보를 받은 정보로 고칠까요? (활동 기록에 남아요)`)) return;
    setBusy(true); setError(''); setNote('');
    try { await apiRequest(session, `/outreach/${row.event_id}/reported`, { method: 'POST', body: { contact_id: target.id, action } }); await load(); setNote(action === 'apply' ? '받은 정보로 고쳤어요.' : '수정 요청을 지웠어요.'); onSaved(); if (typeof window !== 'undefined') window.dispatchEvent(new Event('apfs-outreach-changed')); }
    catch (problem) { setError(problem.message || '처리하지 못했어요.'); }
    finally { setBusy(false); }
  }
  const perms = data?.permissions || {};
  const editable = canEditAny(perms);
  const p = data?.profile, c = data?.consultant, k = data?.contact;
  const masked = new Set(p?.masked || []);
  const sub = data ? (k ? [k.org, k.title].filter(Boolean).join(' · ') : [p ? roleChip(p) : '컨설턴트', p?.title, p?.department || c?.team, data.head ? `${data.head.name} 팀` : c?.is_head ? '헤드 컨설턴트' : ''].filter(Boolean).join(' · ')) : '';
  const shown = (field, value, row = p) => (row === p && masked.has(field) ? <span className="pp-masked">공개 범위로 가려짐</span> : value || <span className="pp-masked">—</span>);
  const companyLink = company => panel?.hasCompanyOpener() ? <button type="button" className="person-link" onClick={() => { panel.openCompany(company.id); onClose(); }}>{company.business_name}</button> : company.business_name;
  const set = (section, key, value) => setDraft(old => ({ ...old, [section]: { ...old[section], [key]: value } }));

  return <>
    <div className="pp-backdrop" onClick={() => !busy && onClose()} aria-hidden="true" />
    <aside className="pp-drawer" role="dialog" aria-modal="true" aria-labelledby="pp-title" ref={ref} tabIndex={-1}>
      <header className="pp-head">
        <span className="pp-avatar" aria-hidden="true">{initials(data?.name)}</span>
        <div><h2 id="pp-title">{data?.name || (error ? '사람 정보' : '불러오는 중…')}{data?.self && <em className="me-tag">나</em>}</h2>{sub && <small>{sub}</small>}</div>
        <button type="button" className="icon-button" aria-label="닫기" onClick={onClose} disabled={busy}>×</button>
      </header>
      {error && !editing && <div className="pp-body"><p className="pp-error" role="alert">{error}</p></div>}
      {data && !editing && <div className="pp-body">
        {note && <p className="pp-ok" role="status">{note}</p>}
        {k ? <section className="pp-section"><h3>연락처</h3><dl className="pp-dl">
          <dt>이메일</dt><dd>{k.email}</dd><dt>연락처</dt><dd>{k.phone || '—'}</dd><dt>안내 차수</dt><dd>{k.tier ? `${k.tier}차` : '—'}</dd>
          <dt>최근 참여</dt><dd>{k.recent_participant ? `예${k.last_year ? ` (${k.last_year})` : ''}` : '아니오'}</dd><dt>사용</dt><dd>{k.active ? '사용' : '쉼'}</dd>
          {k.note && <><dt>메모</dt><dd>{k.note}</dd></>}</dl></section>
          : <section className="pp-section"><h3>연락처·소개</h3><dl className="pp-dl">
            {p && <><dt>연락처</dt><dd>{shown('phone', p.phone)}</dd><dt>이메일</dt><dd>{shown('email', p.email)}</dd></>}
            {c && (!p || c.phone !== p.phone) && <><dt>{p ? '명단 연락처' : '연락처'}</dt><dd>{c.phone || '—'}</dd></>}
            {c && (!p || c.email !== p.email) && <><dt>{p ? '명단 이메일' : '이메일'}</dt><dd>{c.email || '—'}</dd></>}
            <dt>지역</dt><dd>{c?.region?.length ? c.region.join(', ') : shown('region', p?.region)}</dd>
            <dt>전문분야</dt><dd>{(c?.expertise?.length ? c.expertise : p?.expertise || []).length ? <span className="pp-tags">{(c?.expertise?.length ? c.expertise : p.expertise).map(tag => <span key={tag}>{tag}</span>)}</span> : shown('expertise', '')}</dd>
            {c && <><dt>정원</dt><dd>{c.capacity ?? '—'}곳</dd></>}
            {p?.bio && <><dt>소개</dt><dd>{p.bio}</dd></>}
            {c?.memo && <><dt>메모</dt><dd>{c.memo}</dd></>}
          </dl></section>}
        {c && <section className="pp-section"><h3>팀</h3><dl className="pp-dl">
          <dt>소속</dt><dd>{c.is_head ? '헤드 컨설턴트' : data.head ? <PersonLinkInline onOpen={onOpen} id={data.head.id}>{data.head.name} 팀</PersonLinkInline> : c.team || '팀 미정'}</dd>
          {!c.active && <><dt>상태</dt><dd>비활성</dd></>}</dl>
          {data.members?.length > 0 && <ul className="pp-list">{data.members.map(m => <li key={m.id}><PersonLinkInline onOpen={onOpen} id={m.id}>{m.name}</PersonLinkInline>{!m.active && <small>비활성</small>}</li>)}</ul>}
        </section>}
        {c?.id && c.source !== 'company' && <AvailabilityMini consultantId={c.id} />}
        {c && <section className="pp-section"><h3>담당 경영체 {data.companies.length}곳</h3>
          {data.companies.length ? <ul className="pp-list">{data.companies.slice(0, 12).map(company => <li key={company.id}>{companyLink(company)}<small>{company.kinds.map(kind => KIND_SHORT[kind]).join('·')}{company.status ? ` · ${company.status}` : ''}</small></li>)}</ul> : <p className="pp-masked">담당 경영체가 없어요.</p>}
          {data.companies.length > 12 && <p className="pp-meta">외 {data.companies.length - 12}곳</p>}</section>}
        {data.company && <section className="pp-section"><h3>소속 경영체</h3><p>{companyLink(data.company)}</p></section>}
        {c && data.sessions?.length > 0 && <section className="pp-section"><h3>최근 상담 일정</h3><ul className="pp-list">{data.sessions.map(s => <li key={s.id}><span>{s.business_name} · {s.kind === 'diagnosis' ? '기업진단' : `${s.round_number || ''}차 컨설팅`}</span><small>{formatDate(s.scheduled_on)} · {s.report_status || '미제출'}</small></li>)}</ul></section>}
        {k && data.participation.some(row => row.attendee) && <section className="pp-section"><h3><span className="ob-red-dot" aria-hidden="true" /> 실참여자 다름</h3>
          {data.participation.filter(row => row.attendee).map((row, i) => <div key={i}><p className="pp-meta">{row.round_number ? `${row.round_number}회차` : '회차 미정'} · {row.answer === 'proxy' ? '대리 참석' : '참석 가능'} · 확정 메일은 실제 참석자에게(받은 분 참조)</p><AttendeeCompare contact={k} attendee={row.attendee} /></div>)}</section>}
        {k && data.participation.some(row => row.reported_info) && <section className="pp-section"><h3>정보 수정 요청</h3>
          {data.participation.filter(row => row.reported_info).map((row, i) => <div key={i}><p className="pp-meta">{row.round_number ? `${row.round_number}회차` : ''} 응답 화면에서 받은 정보</p>
            <ReportedNote participant={row} busy={busy} onApply={row.event_id ? () => resolveReported(row, 'apply') : null} onDismiss={row.event_id ? () => resolveReported(row, 'dismiss') : null} /></div>)}</section>}
        {k && <section className="pp-section"><h3>IR 참여 이력</h3>{data.participation.length ? <ul className="pp-list">{data.participation.map((row, i) => <li key={i}><span>{row.round_number ? `${row.round_number}회차` : '회차 미정'}{row.attendee && <> <span className="ob-red-dot" aria-hidden="true" title="실참여자 다름" /></>}</span><small>{STATUS_LABEL[row.status] || row.status}{row.attendee ? ` · 실제 참석: ${row.attendee.name}` : ''} · {formatDate(row.responded_at || row.updated_at)}</small></li>)}</ul> : <p className="pp-masked">아직 회신 기록이 없어요.</p>}
          {data.messages.length > 0 && <><h3 style={{ marginTop: 10 }}>보낸 안내 메일</h3><ul className="pp-list">{data.messages.map((m, i) => <li key={i}><span>{m.round_number ? `${m.round_number}회차 · ` : ''}{m.step}</span><small>{m.status === 'sent' ? '보냄' : m.status === 'failed' ? '실패' : '보내는 중'} · {formatDateTime(m.sent_at)}</small></li>)}</ul></>}</section>}
        {data.account && <section className="pp-section"><h3>계정 (관리자만 보임)</h3><dl className="pp-dl">
          <dt>역할</dt><dd>{ROLE_LABEL[data.account.role] || data.account.role} · {data.account.user_kind === 'consultant' ? '컨설턴트' : '경영체·운영'}</dd>
          <dt>상태</dt><dd>{data.account.withdrawn_at ? `탈퇴 (${formatDate(data.account.withdrawn_at)})` : !data.account.approved ? '승인 대기' : data.account.active ? '사용 중' : '사용 중지'}</dd>
          {data.account.username && <><dt>아이디</dt><dd>{data.account.username}</dd></>}
          {data.account.can_manage_people && <><dt>권한</dt><dd>구성원 정보 관리</dd></>}</dl></section>}
        {data.self && <p className="pp-meta"><Link href="/settings/profile" onClick={onClose}>내 프로필 화면(사진·로그인 설정·탈퇴) 열기 ›</Link></p>}
        <p className="pp-meta">{data.last_edit ? <>마지막 수정: <b><PersonLink type="profile" id={data.last_edit.actor_id}>{data.last_edit.actor_name}</PersonLink></b> · {formatDateTime(data.last_edit.created_at)}{data.last_edit.changed_keys?.length ? ` (${data.last_edit.changed_keys.slice(0, 4).map(key => PANEL_LABELS[key] || key).join(', ')})` : ''}</> : '수정 기록 없음'}</p>
      </div>}
      {data && editing && draft && <form className="pp-body pp-edit" id="pp-form" onSubmit={save} noValidate>
        {error && <p className="pp-error" role="alert">{error}</p>}
        <Section title="프로필" fields={perms.profile} section="profile" draft={draft} set={set} />
        <Section title={data.type === 'consultant' || !p ? '컨설턴트 정보' : '컨설턴트 명단'} fields={(perms.consultant || []).filter(key => key !== 'head_id')} section="consultant" draft={draft} set={set} />
        {(perms.consultant || []).includes('head_id') && !draft.consultant.is_head && <fieldset><legend>소속 팀</legend><label>소속 팀장<select value={draft.consultant.head_id} onChange={e => set('consultant', 'head_id', e.target.value)}>
          <option value="">팀 없음</option>{heads.map(h => <option key={h.id} value={h.id}>{h.name} 팀</option>)}{draft.consultant.head_id && !heads.some(h => h.id === draft.consultant.head_id) && data.head && <option value={data.head.id}>{data.head.name} 팀</option>}</select></label></fieldset>}
        <Section title="AC/VC 심사역" fields={perms.contact} section="contact" draft={draft} set={set} />
        {(perms.account || []).length > 0 && <fieldset><legend>계정 (관리자)</legend>
          <label>역할<select value={draft.account.role} onChange={e => set('account', 'role', e.target.value)}>{(perms.account.includes('can_manage_people') || data.account?.role === 'host') && <option value="host">소유자</option>}<option value="admin">관리자</option><option value="user">사용자</option></select></label>
          <label>유형<select value={draft.account.user_kind} onChange={e => set('account', 'user_kind', e.target.value)}><option value="consultant">컨설턴트</option><option value="client">경영체·운영</option></select></label>
          <label className="pp-check"><input type="checkbox" checked={draft.account.approved} onChange={e => set('account', 'approved', e.target.checked)} />승인</label>
          <label className="pp-check"><input type="checkbox" checked={draft.account.active} onChange={e => set('account', 'active', e.target.checked)} />사용(활성)</label>
          {perms.account.includes('can_manage_people') && <label className="pp-check"><input type="checkbox" checked={draft.account.can_manage_people} onChange={e => set('account', 'can_manage_people', e.target.checked)} />구성원 정보 관리 권한 (소유자만 줄 수 있음)</label>}
        </fieldset>}
        <p className="pp-meta">바꾼 내용은 활동 기록에 남아 관리자가 볼 수 있어요.</p>
      </form>}
      {data && <footer className="pp-actions">
        {editing ? <><button type="button" disabled={busy} onClick={() => { setEditing(false); setDraft(initialDraft(data)); setError(''); }}>취소</button><button type="submit" form="pp-form" className="primary" disabled={busy}>{busy ? '저장 중…' : '저장'}</button></>
          : editable ? <button type="button" className="primary" onClick={() => { setEditing(true); setNote(''); setError(''); }}>수정</button> : <span className="pp-meta">읽기 전용이에요. 본인·팀장·관리자만 고칠 수 있어요.</span>}
      </footer>}
    </aside>
  </>;
}
function PersonLinkInline({ id, onOpen, children }) {
  return <button type="button" className="person-link" onClick={() => onOpen({ type: 'consultant', id })}>{children}</button>;
}
function Section({ title, fields = [], section, draft, set }) {
  if (!fields.length) return null;
  return <fieldset><legend>{title}</legend>{fields.map(key => {
    const value = draft[section][key], kind = FIELD_KIND[key];
    const label = PANEL_LABELS[key] + (key === 'region' && section === 'consultant' || kind === 'tags' ? ' (쉼표로 나눠 쓰기)' : '');
    if (kind === 'bool') return <label key={key} className="pp-check"><input type="checkbox" checked={!!value} onChange={e => set(section, key, e.target.checked)} />{PANEL_LABELS[key]}</label>;
    if (kind === 'area') return <label key={key}>{label}<textarea rows={3} maxLength={key === 'note' ? 1000 : key === 'memo' ? 500 : 600} value={value} onChange={e => set(section, key, e.target.value)} /></label>;
    return <label key={key}>{label}<input type={kind === 'number' ? 'number' : key === 'email' ? 'email' : key === 'phone' ? 'tel' : 'text'} value={value ?? ''} required={key === 'name' || key === 'display_name' || (section === 'contact' && key === 'email')}
      onChange={e => set(section, key, e.target.value)} maxLength={key === 'email' ? 240 : 100} /></label>;
  })}</fieldset>;
}

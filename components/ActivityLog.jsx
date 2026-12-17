'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiRequest } from '../modules/api';
import { companyDocumentCategoryLabel } from '../modules/companyDocuments';
import { formatDateTime } from '../modules/format';
import { PersonName } from './people/PersonName';

const TABLE = {
  companies: '경영체', consultants: '컨설턴트 명단', company_admin_private: '경영체 연락처·메모', consultation_sessions: '진단·컨설팅 회차',
  company_document_links: '자료 링크', ir_events: 'IR 일정', profiles: '계정·프로필', privacy_settings: '공개 범위', 'storage.objects': '자료 파일',
  settlement_periods: '정산 마감일', settlement_submissions: '정산 제출', company_assignments: '경영체 배정', kpi_settings: 'KPI 목표·보정', investor_contacts: 'AC/VC 심사역',
};
const FIELD = {
  business_name: '기업명', status: '단계', head_id: '소속 팀장', is_head: '팀장', kind: '배정 종류', consultant_id: '담당 컨설턴트', assigned_consultant_id: '담당 계정', profile_id: '연결 계정', team: '팀', email: '이메일', capacity: '정원', memo: '메모', report_status: '보고 상태', cooperation_level: '협조도',
  ir_round: 'IR 회차', ir_direct: 'IR 직행', assign_excluded_at: '미배정에서 뺌', assign_excluded_reason: '뺀 이유', assign_excluded_by: '뺀 사람', ir_confirmed: 'IR 확정', ir_scheduled_at: 'IR 일시', ir_material_due_at: '자료 마감', ir_rehearsal_at: '리허설',
  business_summary: '사업 요약', theme: '테마', intake_date: '접수일', presentation_date: '발표일정', business_registration_number: '사업자번호', founded_year: '설립연도',
  category: '자료 구분', title: '제목·직함', url: '링크', note: '메모', needs_review: '분류 확인 필요', basis: '분류 근거',
  kind: '구분', round_number: '회차', scheduled_on: '일정', scheduled_time: '시간', remote: '비대면', appointment_confirmed: '일정 확정', report_note: '보고 메모', report_file_name: '보고서 파일',
  role: '역할', user_kind: '유형', approved: '승인', active: '활성', display_name: '이름', company_id: '소속 경영체', department: '소속 부서', phone: '연락처', bio: '소개', expertise: '전문분야', region: '지역', avatar_path: '프로필 사진', can_manage_people: '구성원 정보 관리', level: '공개 범위',
  representative_name: '대표자', representative_phone: '대표 연락처', representative_email: '대표 이메일', contact_name: '담당자', contact_phone: '담당자 연락처', contact_email: '담당자 이메일',
  due_on: '정산 마감일', quarter: '분기', year: '연도', submitted_at: '제출 시각', confirmed_at: '확인 시각',
  year_target: '연간 목표', monthly_target: '월 목표', pacing: '월 목표 방식', adjust_mode: '수기 보정', adjust_value: '보정 숫자', adjust_note: '보정 메모', count_unnumbered_ir: '번호 없는 IR 세기',
  withdrawn_at: '탈퇴일', withdraw_reason: '탈퇴 사유', retain_until: '정보 보관 기한', rejoined_at: '다시 가입일', purged_at: '정보 삭제일',
  address: '주소', notes: '특이사항', intween_notes: '인트윈 확인사항', label: '이름', starts_at: '시작', ends_at: '종료', location: '장소', name: '파일 위치',
};
const ROLE = { host: '소유자', admin: '관리자', user: '사용자' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function when(value) {
  return formatDateTime(value);
}
function fileName(path) { const last = String(path || '').split('/').pop() || ''; return last.includes('__') ? last.slice(last.indexOf('__') + 2) : last; }
function isTrash(path) { return String(path || '').split('/')[1] === 'trash'; }

function verb(entry) {
  if (entry.table_name === 'storage.objects') {
    if (entry.action === 'INSERT') return isTrash(entry.new_row?.name) ? null : '올림';
    if (entry.action === 'DELETE') return '영구 삭제';
    if (isTrash(entry.new_row?.name)) return '빼기(휴지통)';
    if (isTrash(entry.old_row?.name)) return '복원';
    return '이동';
  }
  return { INSERT: '추가', UPDATE: '수정', DELETE: '삭제' }[entry.action];
}
function rowTitle(entry, names) {
  const row = entry.new_row || entry.old_row || {};
  switch (entry.table_name) {
    case 'companies': return row.business_name;
    case 'company_document_links': return row.title;
    case 'ir_events': return row.label || row.title || (row.round_number ? `${row.round_number}회차` : '');
    case 'investor_contacts': return [row.org, row.name].filter(Boolean).join(' · ');
    case 'consultation_sessions': return [row.kind, row.round_number && row.round_number + '회차', row.scheduled_on].filter(Boolean).join(' · ');
    case 'profiles': return row.display_name || row.email;
    case 'consultants': return row.name;
    case 'company_assignments': return [names.company(row.company_id), names.person(row.consultant_id), row.kind === 'diagnosis' ? '진단' : row.kind === 'custom' ? '맞춤' : ''].filter(Boolean).join(' · ');
    case 'storage.objects': return fileName(row.name);
    case 'settlement_periods': return row.year && `${row.year}년 ${row.quarter}분기`;
    case 'settlement_submissions': return row.status && `정산 ${row.status}`;
    case 'kpi_settings': return ({ diagnosis: '기업진단', consulting: '맞춤형 컨설팅', ir: '사업설명회 (IR)' })[row.kpi] || row.kpi;
    default: return names.company(entry.company_id);
  }
}
// 제목이 사람(계정·명단)이면 이름을 눌러 상세를 연다. 지운 행(DELETE)은 열어도 없으니 글자로 둔다.
function RowTitle({ entry, names }) {
  const text = rowTitle(entry, names);
  const row = entry.new_row || entry.old_row || {};
  if (!text || entry.action === 'DELETE' || !row.id) return text || '—';
  if (entry.table_name === 'profiles') return <PersonName type="profile" id={row.id} name={text} />;
  if (entry.table_name === 'consultants') return <PersonName type="consultant" id={row.id} name={text} />;
  if (entry.table_name === 'company_assignments' && row.consultant_id && names.person(row.consultant_id)) {
    const company = names.company(row.company_id), kind = row.kind === 'diagnosis' ? '진단' : row.kind === 'custom' ? '맞춤' : '';
    return <>{company && company + ' · '}<PersonName type="consultant" id={row.consultant_id} name={names.person(row.consultant_id)} />{kind && ' · ' + kind}</>;
  }
  return text;
}
function show(key, value, names) {
  if (value === null || value === undefined || value === '') return '비어 있음';
  if (typeof value === 'boolean') return value ? '예' : '아니오';
  if (key === 'category') return companyDocumentCategoryLabel(value);
  if (key === 'role') return ROLE[value] || value;
  if (key === 'user_kind') return value === 'consultant' ? '컨설턴트' : '경영체';
  if (key === 'name') return isTrash(value) ? '휴지통' : companyDocumentCategoryLabel(String(value).split('/')[1]);
  if (typeof value === 'string' && UUID.test(value)) return names.person(value) || names.company(value) || '연결 항목';
  const text = typeof value === 'object' ? JSON.stringify(value) : String(value);
  return text.length > 60 ? text.slice(0, 60) + '…' : text;
}
function changes(entry, names) {
  if (entry.action !== 'UPDATE') return [];
  return (entry.changed_keys || []).map(key => ({ key, label: (entry.table_name === 'consultants' && key === 'name' ? '이름' : FIELD[key]) || key, from: show(key, entry.old_row?.[key], names), to: show(key, entry.new_row?.[key], names) }));
}

export default function ActivityLog({ session, people = [], companies = [], host }) {
  const [rows, setRows] = useState([]);
  const [extra, setExtra] = useState({ people: [], companies: [] });
  const [loading, setLoading] = useState(true);
  const [more, setMore] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const [message, setMessage] = useState(null);
  const [actor, setActor] = useState('');
  const [onlyDeletes, setOnlyDeletes] = useState(false);
  // 팀장 변경 내역: 팀장 계정이 한 구성원 추가·계정 발급·지역·전문분야·배정 변경만(관리자만 본다)
  const [onlyHeads, setOnlyHeads] = useState(false);
  useEffect(() => { try { if (new URLSearchParams(window.location.search).get('heads') === '1') setOnlyHeads(true); } catch { /* ignore */ } }, []);
  const [heads, setHeads] = useState([]);
  const [open, setOpen] = useState({});

  const names = useMemo(() => {
    const person = new Map([...people, ...extra.people].map(p => [p.id, p]));
    const company = new Map([...companies, ...extra.companies].map(c => [c.id, c.business_name]));
    return { person: id => person.get(id)?.display_name || person.get(id)?.email, email: id => person.get(id)?.email, company: id => company.get(id) };
  }, [people, companies, extra]);

  const load = useCallback(async (before) => {
    setLoading(true);
    try {
      const query = new URLSearchParams({ limit: '150' });
      if (before) query.set('before', before);
      if (actor) query.set('actor', actor);
      if (onlyDeletes) query.set('kind', 'DELETE');
      if (onlyHeads) query.set('heads', '1');
      const data = await apiRequest(session, '/activity?' + query);
      setRows(current => before ? [...current, ...data.rows] : data.rows);
      setExtra(current => before ? { people: [...current.people, ...data.people], companies: [...current.companies, ...data.companies] } : { people: data.people, companies: data.companies });
      setMore(data.rows.length === 150); setHeads(data.heads || []);
    } catch (error) { setMessage({ tone: 'error', text: error.message || '활동 기록을 불러오지 못했습니다.' }); }
    finally { setLoading(false); }
  }, [session, actor, onlyDeletes, onlyHeads]);
  useEffect(() => { load(); }, [load]);

  // 같은 요청(트랜잭션)에서 생긴 변경은 하나의 동작으로 묶는다. 파일 기록은 따로 되돌린다.
  const groups = useMemo(() => {
    const out = [];
    for (const entry of rows) {
      if (entry.table_name === 'storage.objects' && !verb(entry)) continue;
      const key = entry.table_name === 'storage.objects' ? 'f' + entry.id : 't' + entry.tx_id;
      const last = out[out.length - 1];
      if (last && last.key === key) last.items.push(entry); else out.push({ key, items: [entry] });
    }
    return out;
  }, [rows]);

  async function revert(group) {
    const head = group.items[0];
    const title = rowTitle(head, names) || TABLE[head.table_name];
    const text = `이 동작을 되돌릴까요?\n\n${names.person(head.actor_id) || '시스템'} · ${when(head.created_at)}\n${TABLE[head.table_name]} ${verb(head)} · ${title}${group.items.length > 1 ? ` 외 ${group.items.length - 1}건` : ''}\n\n같은 동작에서 함께 바뀐 내용도 모두 원래대로 돌아가며, 되돌린 내용은 새 기록으로 남습니다.`;
    if (!window.confirm(text)) return;
    setBusyId(head.id); setMessage(null);
    try {
      const result = await apiRequest(session, `/activity/${head.id}/revert`, { method: 'POST' });
      setMessage({ tone: 'ok', text: `되돌렸습니다. (${result?.reverted ?? 0}건)` });
      await load();
    } catch (error) { setMessage({ tone: 'error', text: error.message || '되돌리지 못했습니다.' }); }
    finally { setBusyId(null); }
  }

  const actors = useMemo(() => {
    const map = new Map(people.map(p => [p.id, p]));
    return [...map.values()].sort((a, b) => String(a.display_name || '').localeCompare(String(b.display_name || ''), 'ko'));
  }, [people]);

  return <section className="surface activity-log">
    <div className="section-head"><div><h2>활동 기록</h2><p>누가 언제 무엇을 바꿨는지 확인하고, 실수로 바꾸거나 뺀 내용은 동작 단위로 되돌립니다. 되돌린 내용도 새 기록으로 남습니다.</p></div>
      <div className="activity-tools">
        <select aria-label="사람으로 거르기" value={actor} onChange={e => setActor(e.target.value)}><option value="">모든 사람</option>{actors.map(p => <option key={p.id} value={p.id}>{p.display_name || p.email || '업무 계정'}</option>)}</select>
        <label className="activity-check"><input type="checkbox" checked={onlyDeletes} onChange={e => setOnlyDeletes(e.target.checked)} />삭제만</label>
        <label className="activity-check" title="팀장이 자기 팀 컨설턴트를 추가·수정하거나 배정을 바꾼 기록"><input type="checkbox" checked={onlyHeads} onChange={e => setOnlyHeads(e.target.checked)} />팀장 변경 내역{onlyHeads && heads.length ? ` (${heads.map(h => h.name).join('·')})` : ''}</label>
        <button type="button" onClick={() => load()} disabled={loading}>새로고침</button>
      </div>
    </div>
    {message && <div className={`alert ${message.tone === 'error' ? 'error' : 'info'}`} role="status">{message.text}</div>}
    {!loading && !groups.length && <div className="empty-state">아직 기록된 활동이 없습니다. 이 기능을 켠 2026년 12월 3일 이후의 변경부터 남습니다.</div>}
    <ol className="activity-list">
      {groups.map(group => {
        const head = group.items[0];
        const reverted = group.items.every(item => item.reverted_at);
        const isRevert = !!head.revert_of;
        const detail = group.items.flatMap(item => changes(item, names).map(change => ({ ...change, id: item.id + change.key })));
        const expanded = open[group.key];
        const canRevert = !reverted && !(head.table_name === 'storage.objects' && head.action === 'DELETE') && !(group.items.some(i => i.table_name === 'profiles') && !host);
        return <li key={group.key} className={`activity-item${reverted ? ' is-reverted' : ''}${head.action === 'DELETE' || verb(head) === '빼기(휴지통)' ? ' is-delete' : ''}`}>
          <div className="activity-when"><b>{when(head.created_at)}</b><small><PersonName type="profile" id={head.actor_id} name={names.person(head.actor_id)} fallback="시스템" /></small>{names.email(head.actor_id) && <small className="activity-email">{names.email(head.actor_id)}</small>}</div>
          <div className="activity-body">
            <div className="activity-title">
              <span className={`activity-verb v-${head.action.toLowerCase()}`}>{TABLE[head.table_name]} {verb(head)}</span>
              <b><RowTitle entry={head} names={names} /></b>
              {head.company_id && head.table_name !== 'companies' && <small>{names.company(head.company_id) || ''}</small>}
              {group.items.length > 1 && <small>외 {group.items.length - 1}건</small>}
              {isRevert && <span className="activity-tag">되돌리기로 생긴 기록</span>}
            </div>
            {detail.length > 0 && <ul className="activity-changes">{(expanded ? detail : detail.slice(0, 3)).map(change => <li key={change.id}><span>{change.label}</span> <s>{change.from}</s> → <b>{change.to}</b></li>)}</ul>}
            {group.items.length > 1 && <button type="button" className="text-button" onClick={() => setOpen(o => ({ ...o, [group.key]: !o[group.key] }))}>{expanded ? '접기' : `자세히 (${group.items.length}건)`}</button>}
            {expanded && group.items.length > 1 && <ul className="activity-sub">{group.items.map(item => <li key={item.id}>{TABLE[item.table_name]} {verb(item)} · {rowTitle(item, names) ? <RowTitle entry={item} names={names} /> : names.company(item.company_id) || '—'}</li>)}</ul>}
          </div>
          <div className="activity-action">
            {reverted ? <span className="activity-done">되돌림 완료<small><PersonName type="profile" id={head.reverted_by} name={names.person(head.reverted_by)} fallback="" /> {head.reverted_at && when(head.reverted_at)}</small></span>
              : canRevert ? <button type="button" disabled={busyId !== null} onClick={() => revert(group)}>{busyId === head.id ? '되돌리는 중…' : '되돌리기'}</button>
              : <span className="activity-done muted">되돌릴 수 없음</span>}
          </div>
        </li>;
      })}
    </ol>
    {loading && <div className="empty-state">불러오는 중…</div>}
    {more && !loading && <button type="button" className="activity-more" onClick={() => load(rows[rows.length - 1]?.id)}>이전 기록 더 보기</button>}
  </section>;
}

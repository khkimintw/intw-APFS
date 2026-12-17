import { pseudoViewer, logActivity } from './pseudoPeople.js';
import { headRowOf, scopeAssignments, canEditFit } from './teamScope.js';
import { consultantPayload } from './consultants.js';
import { pseudoNotifyAssignment } from './pseudoAvailability.js';
// Pseudo(가상 미리보기)의 컨설턴트 팀 API. 서버 /team 과 같은 모양을 localStorage에서 흉내 낸다. 계정 발급은 실제로 만들지 않는다.
const uid = k => `p-${k}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
function ensure(d) {
  if (!Array.isArray(d.teamAssignments)) {
    d.teamAssignments = (d.companies || []).filter(c => c.consultant_id).map(c => ({ id: uid('ca'), company_id: c.id, consultant_id: c.consultant_id, kind: 'diagnosis', created_at: new Date().toISOString() }));
  }
  return d.teamAssignments;
}
function syncPrimary(d, companyId) {
  const rows = d.teamAssignments.filter(row => row.company_id === companyId).sort((a, b) => (b.kind === 'custom') - (a.kind === 'custom'));
  const company = d.companies.find(c => c.id === companyId); if (!company) return;
  const con = (d.consultants || []).find(item => item.id === rows[0]?.consultant_id);
  company.consultant_id = con?.id || null; company.assigned_consultant_id = con?.profile_id || null;
}
export function handlePseudoTeam(d, session, path, method, body) {
  if (!path.startsWith('/team')) return null;
  const admin = session.pseudoMode === 'admin';
  const head = admin ? null : headRowOf(d.consultants || [], pseudoViewer(d, session));
  if (!admin && !head) throw Error('팀 화면은 관리자와 팀장만 볼 수 있어요.');
  // 팀장은 자기 팀(본인 + 소속)만. 다른 팀 사람·배정·경영체는 응답에 넣지 않는다(서버 /team 과 같음).
  const scope = admin ? null : new Set((d.consultants || []).filter(c => c.active !== false && (c.id === head.id || c.head_id === head.id)).map(c => c.id));
  const inScope = id => !scope || scope.has(id);
  const list = ensure(d);
  const [, , what, id] = path.split('/');
  if (path === '/team' && method === 'GET') {
    const assignments = scopeAssignments(list, scope);
    const ids = new Set(assignments.map(row => row.company_id));
    const companies = (d.companies || []).filter(c => !c.archived_at && (admin || ids.has(c.id))).map(c => ({ id: c.id, business_name: c.business_name, status: c.status, ir_round: c.ir_round, program_year: c.program_year, theme: c.theme, ir_direct: c.ir_direct, self_consultant: c.self_consultant, phone_consult_done_at: c.phone_consult_done_at, source_payload: c.source_payload, diagnosis_consultant: admin ? c.diagnosis_consultant : null }));
    const live = new Set(companies.map(c => c.id));
    const sessions = (d.sessions || []).filter(row => live.has(row.company_id)).map(({ report_note, ...row }) => row); // eslint-disable-line no-unused-vars
    return { out: { consultants: (d.consultants || []).filter(c => inScope(c.id)).map(c => ({ ...c, account: c.profile_id ? { id: c.profile_id } : null })), assignments: assignments.filter(row => live.has(row.company_id)), companies, sessions, admin, head_id: head?.id || null }, changed: true };
  }
  const visibleCompany = companyId => admin || list.some(row => row.company_id === companyId && inScope(row.consultant_id));
  const guard = (companyId, consultantId) => { if (!inScope(consultantId) || (companyId && !visibleCompany(companyId))) throw Error('이 배정을 바꿀 권한이 없습니다.'); };
  if (what === 'assignments' && method === 'POST') {
    guard(body.company_id, body.consultant_id);
    const kind = body?.kind === 'diagnosis' ? 'diagnosis' : 'custom';
    let row = list.find(r => r.company_id === body.company_id && r.consultant_id === body.consultant_id && r.kind === kind);
    if (!row) { row = { id: uid('ca'), company_id: body.company_id, consultant_id: body.consultant_id, kind, created_at: new Date().toISOString() }; list.push(row); logActivity(d, session, { table_name: 'company_assignments', row_id: row.id, company_id: row.company_id, action: 'INSERT', old_row: null, new_row: { ...row } }); }
    pseudoNotifyAssignment(d, row, pseudoViewer(d, session)?.id); syncPrimary(d, row.company_id); return { out: row, changed: true };
  }
  if (what === 'assignments' && id && method === 'PATCH') {
    const row = list.find(r => r.id === id); if (!row) throw Error('배정을 찾을 수 없습니다.');
    guard(row.company_id, row.consultant_id); guard(row.company_id, body.consultant_id);
    const kind = body?.kind || row.kind;
    d.teamAssignments = list.filter(r => r.id !== id && !(r.company_id === row.company_id && r.consultant_id === body.consultant_id && r.kind === kind));
    const next = { ...row, consultant_id: body.consultant_id, kind }; d.teamAssignments.push(next);
    logActivity(d, session, { table_name: 'company_assignments', row_id: row.id, company_id: row.company_id, action: 'UPDATE', old_row: { ...row }, new_row: { ...next }, changed_keys: ['consultant_id'] }); pseudoNotifyAssignment(d, next, pseudoViewer(d, session)?.id); syncPrimary(d, row.company_id); return { out: next, changed: true };
  }
  if (what === 'assignments' && id && method === 'DELETE') { const row = list.find(r => r.id === id); if (row) guard(row.company_id, row.consultant_id); d.teamAssignments = list.filter(r => r.id !== id); if (row) { syncPrimary(d, row.company_id); logActivity(d, session, { table_name: 'company_assignments', row_id: row.id, company_id: row.company_id, action: 'DELETE', old_row: { ...row }, new_row: null }); } return { out: { ok: true }, changed: true }; }
  if (what === 'consultants' && id && path.split('/')[4] === 'fit' && method === 'PATCH') {
    const row = (d.consultants || []).find(c => c.id === id); if (!row) throw Error('명단에 없는 컨설턴트입니다.');
    if (!canEditFit({ admin, headId: head?.id }, row)) throw Error('이 컨설턴트의 지역·전문분야를 바꿀 권한이 없습니다.');
    const keys = Object.keys(body || {});
    if (!keys.length || keys.some(key => !['region', 'expertise', 'capacity'].includes(key))) throw Error('지역·전문분야·정원만 바꿀 수 있어요.');
    let payload; try { payload = consultantPayload(body, { pseudo: true }); } catch (error) { throw Error(error.message); }
    const before = { ...row }; Object.assign(row, payload);
    logActivity(d, session, { table_name: 'consultants', row_id: row.id, action: 'UPDATE', old_row: before, new_row: { ...row }, changed_keys: Object.keys(payload).sort() });
    return { out: { id: row.id, region: row.region, expertise: row.expertise, capacity: row.capacity }, changed: true };
  }
  if (what === 'consultants' && id && method === 'PATCH') {
    if (!admin) throw Error('헤드 지정·소속 바꾸기는 관리자만 할 수 있어요.');
    const row = (d.consultants || []).find(c => c.id === id); if (!row) throw Error('명단에 없는 컨설턴트입니다.');
    if ('is_head' in body) row.is_head = body.is_head === true;
    if ('head_id' in body) row.head_id = body.head_id && body.head_id !== id ? body.head_id : null;
    return { out: row, changed: true };
  }
  if (what === 'members' && method === 'POST') {
    const name = String(body?.name || '').trim(); if (!name) throw Error('이름을 확인해 주세요.');
    const solo = body?.source === 'company';
    if (!admin && (solo || (body?.head_id && body.head_id !== head.id))) throw Error('팀장은 자기 팀 구성원만 추가할 수 있어요.');
    if (solo && !body?.company_id) throw Error('지정한 경영체를 골라 주세요.');
    const row = { id: uid('consultant'), name, phone: body?.phone || null, team: solo ? '경영체 지정' : null, source: solo ? 'company' : 'team', head_id: solo ? null : (admin ? body?.head_id || null : head.id), is_head: false, active: true, region: [], expertise: [], profile_id: null };
    d.consultants = [...(d.consultants || []), row];
    logActivity(d, session, { table_name: 'consultants', row_id: row.id, action: 'INSERT', old_row: null, new_row: { ...row } });
    if (solo) for (const kind of body?.kinds?.length ? body.kinds : ['custom']) d.teamAssignments.push({ id: uid('ca'), company_id: body.company_id, consultant_id: row.id, kind, created_at: new Date().toISOString() });
    if (solo) syncPrimary(d, body.company_id);
    return { out: { name, username: body?.username || '', consultant_id: row.id, simulated: true }, changed: true };
  }
  if (what === 'accounts' && method === 'POST') return { out: { done: [], failed: (body?.items || []).map(item => ({ ...item, message: '가상 미리보기에서는 실제 계정을 만들지 않아요.' })) }, changed: false };
  throw Error('지원하지 않는 가상 요청입니다.');
}

// 가상 경영체 목록에 진단·맞춤 배정 이름을 붙인다(실서버 /companies 와 같은 모양). 팀 배정을 만든 적이 없으면 그대로 둔다.
export function withPseudoAssignments(d, companies) {
  if (!Array.isArray(d.teamAssignments)) return companies;
  const byId = new Map((d.consultants || []).map(c => [c.id, c]));
  return companies.map(company => {
    const out = { diagnosis: [], custom: [] };
    for (const row of d.teamAssignments) if (row.company_id === company.id) { const con = byId.get(row.consultant_id); out[row.kind]?.push({ id: row.consultant_id, name: con?.name || '다른 컨설턴트', company: con?.source === 'company' }); }
    return { ...company, assignments: out };
  });
}

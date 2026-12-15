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
  if (session.pseudoMode !== 'admin') throw Error('가상 관리자로 전환하면 팀 화면을 볼 수 있어요.');
  const list = ensure(d);
  const [, , what, id] = path.split('/');
  if (path === '/team' && method === 'GET') return { out: { consultants: (d.consultants || []).map(c => ({ ...c, account: c.profile_id ? { id: c.profile_id } : null })), assignments: list, companies: d.companies, admin: true, head_id: null }, changed: true };
  if (what === 'assignments' && method === 'POST') {
    const kind = body?.kind === 'diagnosis' ? 'diagnosis' : 'custom';
    let row = list.find(r => r.company_id === body.company_id && r.consultant_id === body.consultant_id && r.kind === kind);
    if (!row) { row = { id: uid('ca'), company_id: body.company_id, consultant_id: body.consultant_id, kind, created_at: new Date().toISOString() }; list.push(row); }
    syncPrimary(d, row.company_id); return { out: row, changed: true };
  }
  if (what === 'assignments' && id && method === 'PATCH') {
    const row = list.find(r => r.id === id); if (!row) throw Error('배정을 찾을 수 없습니다.');
    const kind = body?.kind || row.kind;
    d.teamAssignments = list.filter(r => r.id !== id && !(r.company_id === row.company_id && r.consultant_id === body.consultant_id && r.kind === kind));
    const next = { ...row, consultant_id: body.consultant_id, kind }; d.teamAssignments.push(next); syncPrimary(d, row.company_id); return { out: next, changed: true };
  }
  if (what === 'assignments' && id && method === 'DELETE') { const row = list.find(r => r.id === id); d.teamAssignments = list.filter(r => r.id !== id); if (row) syncPrimary(d, row.company_id); return { out: { ok: true }, changed: true }; }
  if (what === 'consultants' && id && method === 'PATCH') {
    const row = (d.consultants || []).find(c => c.id === id); if (!row) throw Error('명단에 없는 컨설턴트입니다.');
    if ('is_head' in body) row.is_head = body.is_head === true;
    if ('head_id' in body) row.head_id = body.head_id && body.head_id !== id ? body.head_id : null;
    return { out: row, changed: true };
  }
  if (what === 'members' && method === 'POST') {
    const name = String(body?.name || '').trim(); if (!name) throw Error('이름을 확인해 주세요.');
    const solo = body?.source === 'company';
    if (solo && !body?.company_id) throw Error('지정한 경영체를 골라 주세요.');
    const row = { id: uid('consultant'), name, phone: body?.phone || null, team: solo ? '경영체 지정' : null, source: solo ? 'company' : 'team', head_id: solo ? null : body?.head_id || null, is_head: false, active: true, region: [], expertise: [], profile_id: null };
    d.consultants = [...(d.consultants || []), row];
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

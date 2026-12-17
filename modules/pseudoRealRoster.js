// 관리자 전용: 실제 명단 구조(팀·팀장·컨설턴트 이름, 경영체 이름·배정·회차 일정/상태)를 가상 화면에 복사한다.
// 가상 데이터(관리자 공유 가상 저장소)에만 쓰고 실제 업무 표에는 아무것도 쓰지 않는다. 사람이 가상 화면에서 만든 기록은 남긴다. 연락처·이메일·주소·메모 같은 개인 칸은 가져오지 않는다.
// 모든 id는 가상 id(p-…)로 바꿔 실제 서버 요청에 섞여 나가지 않게 한다(modules/idGuard).
import { makePseudoSeed } from './pseudoSeed.js';
import { seedIdSet } from './pseudoSync.js';
import { LEGACY_DEMO_IDS } from './pseudoLegacyDemo.js';
export const PSEUDO_KEY = 'apfs-pseudo-v1';
const KEEP_PROFILES = ['p-owner', 'p-admin', 'p-planner', 'p-hr'];

/** base: 지금 가상 데이터, team: 실제 /team 응답(관리자). 새 가상 데이터를 돌려준다. */
export function buildRealRosterData(base, team, now = new Date().toISOString()) {
  if (!team || !Array.isArray(team.consultants)) throw Error('실제 명단을 읽지 못했어요.');
  const cid = id => (id ? 'p-rc-' + id : null), pid = id => (id ? 'p-rp-' + id : null), coid = id => 'p-rco-' + id;
  const consultants = team.consultants.map(row => ({
    id: cid(row.id), name: String(row.name || '이름 없음').slice(0, 60), team: row.team || null, is_head: !!row.is_head, head_id: cid(row.head_id), source: row.source || 'team',
    active: row.active !== false, region: Array.isArray(row.region) ? row.region : [], expertise: Array.isArray(row.expertise) ? row.expertise : [], capacity: row.capacity || 10,
    email: null, phone: null, memo: null, profile_id: pid(row.profile_id), created_at: now,
  }));
  const headName = new Map(consultants.filter(row => row.is_head).map(row => [row.id, row.name]));
  const profiles = [
    ...(base.profiles || []).filter(profile => KEEP_PROFILES.includes(profile.id)),
    ...consultants.filter(row => row.profile_id).map(row => ({ id: row.profile_id, role: 'user', user_kind: 'consultant', display_name: row.name, approved: true, active: true, company_id: null, can_manage_people: false,
      title: row.is_head ? '팀장' : '컨설턴트', department: row.is_head ? `${row.name} 팀` : headName.get(row.head_id) ? `${headName.get(row.head_id)} 팀` : row.team, phone: null, email: null, bio: null, expertise: row.expertise, region: null, avatar_path: null, created_at: now })),
  ];
  const companies = (team.companies || []).map(row => ({
    id: coid(row.id), business_name: String(row.business_name || '').slice(0, 200), status: row.status || '배정 대기', ir_round: row.ir_round || null, program_year: row.program_year || null,
    theme: row.theme || null, ir_direct: !!row.ir_direct, self_consultant: row.self_consultant === true, phone_consult_done_at: row.phone_consult_done_at || null,
    diagnosis_consultant: row.diagnosis_consultant === '없음' ? '없음' : null, source_payload: {}, consultant_id: null, assigned_consultant_id: null, created_at: now,
  }));
  const companyIds = new Set(companies.map(row => row.id));
  const teamAssignments = (team.assignments || []).map(row => ({ id: 'p-rca-' + row.id, company_id: coid(row.company_id), consultant_id: cid(row.consultant_id), kind: row.kind, created_at: row.created_at || now }))
    .filter(row => companyIds.has(row.company_id));
  // 예전 화면용 대표 담당(맞춤 우선)
  const byCon = new Map(consultants.map(row => [row.id, row]));
  for (const company of companies) {
    const rows = teamAssignments.filter(row => row.company_id === company.id).sort((a, b) => (b.kind === 'custom') - (a.kind === 'custom'));
    const con = byCon.get(rows[0]?.consultant_id);
    company.consultant_id = con?.id || null; company.assigned_consultant_id = con?.profile_id || null;
  }
  const sessions = (team.sessions || []).filter(row => companyIds.has(coid(row.company_id))).map(row => ({
    id: 'p-rs-' + row.id, company_id: coid(row.company_id), kind: row.kind, round_number: row.round_number, scheduled_on: row.scheduled_on || null, scheduled_time: row.scheduled_time || null,
    remote: !!row.remote, appointment_confirmed: !!row.appointment_confirmed, report_status: row.report_status || '미제출', report_note: '', created_at: now,
  }));
  // 예시 기록은 실제 명단으로 바꾸지만, 사람이 가상 화면에서 직접 만든 기록(예시·실제 명단에서 온 id가 아닌 것)은 지우지 않고 남긴다.
  const seedIds = seedIdSet(makePseudoSeed());
  for (const [name, list] of Object.entries(LEGACY_DEMO_IDS)) for (const id of list) seedIds.add(name + ':' + id); // 예전 예시 기록도 사람이 만든 것이 아님
  const userMade = (name, row) => row && row.id != null && !seedIds.has(name + ':' + row.id) && !/^p-r(c|p|co|ca|s)-/.test(String(row.id)) && !KEEP_PROFILES.includes(row.id);
  const keep = (name, list) => [...list, ...(base[name] || []).filter(row => userMade(name, row) && !list.some(item => item.id === row.id))];
  const keptCompanies = keep('companies', companies), companySet = new Set(keptCompanies.map(row => row.id));
  const linked = name => (base[name] || []).filter(row => userMade(name, row) && (!row.company_id || companySet.has(row.company_id)));
  return {
    ...base, consultants: keep('consultants', consultants), profiles: keep('profiles', profiles), companies: keptCompanies, teamAssignments: keep('teamAssignments', teamAssignments).filter(row => companySet.has(row.company_id)), sessions: keep('sessions', sessions).filter(row => companySet.has(row.company_id)),
    reportVersions: linked('reportVersions'), emails: linked('emails'), aiRuns: linked('aiRuns'), consultantNotices: linked('consultantNotices'), callLogs: linked('callLogs'), contactReveals: linked('contactReveals'), batches: linked('batches'), activity: linked('activity'), notifications: linked('notifications'),
    realRoster: { at: now, consultants: consultants.length, companies: companies.length, sessions: sessions.length },
  };
}

const REAL_ID = /^p-r(c|p|co|ca|s)-/;
/** 가상 데이터에 실제 명단에서 복사해 온 행이 있는지 */
export function hasRealRoster(data) {
  if (!data) return false;
  return !!data.realRoster || ['consultants', 'profiles', 'companies', 'teamAssignments', 'sessions'].some(name => (data[name] || []).some(row => REAL_ID.test(String(row?.id || ''))));
}
/** 실제 명단에서 온 행(p-rc-/p-rp-/p-rco-/p-rca-/p-rs-)과 거기 딸린 기록을 걷어내고, 빠진 가상 예시 사람·팀은 되살린다. 사람이 가상 화면에서 만든 기록은 남긴다. */
export function stripRealRoster(base) {
  const seed = makePseudoSeed();
  const real = row => REAL_ID.test(String(row?.id || ''));
  const out = { ...base };
  for (const [name, list] of Object.entries(base)) if (Array.isArray(list)) out[name] = list.filter(row => !(row && typeof row === 'object' && real(row)));
  const gone = new Set((base.companies || []).filter(real).map(row => row.id));
  const goneCon = new Set((base.consultants || []).filter(real).map(row => row.id));
  const goneProfile = new Set((base.profiles || []).filter(real).map(row => row.id));
  for (const [name, list] of Object.entries(out)) if (Array.isArray(list) && !['companies', 'consultants', 'profiles'].includes(name)) out[name] = list.filter(row => !(row && typeof row === 'object' && (gone.has(row.company_id) || goneCon.has(row.consultant_id))));
  for (const name of ['consultants', 'profiles']) {
    const have = new Set((out[name] || []).map(row => row.id));
    out[name] = [...(out[name] || []), ...(seed[name] || []).filter(row => !have.has(row.id))];
  }
  out.consultants = out.consultants.map(row => goneCon.has(row.head_id) ? { ...row, head_id: null } : row);
  out.companies = (out.companies || []).map(row => goneCon.has(row.consultant_id) || goneProfile.has(row.assigned_consultant_id) ? { ...row, consultant_id: null, assigned_consultant_id: null } : row);
  delete out.realRoster;
  return out;
}

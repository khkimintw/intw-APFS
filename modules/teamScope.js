// 팀 경계와 '보는 사람' 규칙. 서버 API · 가상 화면 · 테스트가 같은 규칙을 쓴다.
// 원칙: 관리자(host·admin)만 모든 팀을 본다. 팀장은 자기 팀(본인 + head_id가 본인인 구성원)만,
// 일반 컨설턴트는 본인만 본다. 다른 팀 사람은 이름·id·담당 경영체 어디에도 드러나지 않는다.
import { REPORT_DUE_DAYS, addDays } from './consultantSchedule.js';
import { phoneConsultState, isSelfConsultant } from './phoneConsult.js';

export const isStaffAdmin = profile => ['host', 'admin'].includes(profile?.role);
const live = consultant => consultant && consultant.active !== false;

/** 이 계정이 볼 수 있는 명단 행 id 집합(DB의 private.my_consultant_scope 와 같은 규칙). 관리자는 null(제한 없음). */
export function consultantScope(consultants = [], profile) {
  if (isStaffAdmin(profile)) return null;
  const mine = consultants.filter(row => live(row) && row.profile_id && row.profile_id === profile?.id);
  const scope = new Set(mine.map(row => row.id));
  for (const me of mine) if (me.is_head) for (const row of consultants) if (live(row) && row.head_id === me.id) scope.add(row.id);
  return scope;
}
/** 팀 기준 행: 팀장은 본인, 구성원은 팀장. 팀이 없으면 null. */
export const teamRoot = consultant => (consultant ? (consultant.is_head ? consultant.id : consultant.head_id || null) : null);
/** 이 계정이 팀장인 명단 행(없으면 null) */
export const headRowOf = (consultants = [], profile) => consultants.find(row => live(row) && row.is_head && row.profile_id && row.profile_id === profile?.id) || null;

/** 경영체를 볼 수 있는지: 관리자 전체, 컨설턴트는 범위 안 배정이 있을 때, 경영체 계정은 자기 경영체. */
export function canSeeCompany(profile, company, { scope, assignments = [] } = {}) {
  if (!company) return false;
  if (isStaffAdmin(profile)) return true;
  if (profile?.user_kind === 'consultant') {
    if (!scope) return true;
    return assignments.some(row => row.company_id === company.id && scope.has(row.consultant_id));
  }
  return !!profile?.company_id && profile.company_id === company.id;
}

/** 배정 목록에서 범위 밖(다른 팀) 컨설턴트 줄을 뺀다. scope가 null이면 그대로. */
export function scopeAssignments(assignments = [], scope) {
  return scope ? assignments.filter(row => scope.has(row.consultant_id)) : assignments;
}
/** 경영체에 붙은 { diagnosis:[{id,name}], custom:[...] } 에서 범위 밖 사람을 뺀다. */
// 대표 담당 칸(consultant_id·assigned_consultant_id)도 범위 밖이면 비운다(본인 계정 id는 그대로).
export function scrubCompanyAssignments(company, scope, selfId = null) {
  if (!scope || !company) return company;
  const out = { ...company };
  if (company.assignments) out.assignments = { diagnosis: (company.assignments.diagnosis || []).filter(item => scope.has(item.id)), custom: (company.assignments.custom || []).filter(item => scope.has(item.id)) };
  if (company.consultant_id && !scope.has(company.consultant_id)) {
    out.consultant_id = null;
    if (out.assigned_consultant_id && out.assigned_consultant_id !== selfId) out.assigned_consultant_id = null;
  }
  return out;
}

/**
 * 사람 목록(디렉터리)에서 이 계정이 볼 수 있는 사람인지.
 * - 관리자·구성원 관리 권한자·내부 운영 계정(경영체에 묶이지 않은 비컨설턴트): 모두
 * - 컨설턴트: 본인, 내부 운영 계정, 같은 범위(팀장은 팀 전체)의 컨설턴트, 볼 수 있는 경영체의 경영체 계정
 * - 경영체 계정: 본인, 내부 운영 계정, 자기 경영체에 배정된 컨설턴트
 */
export function canSeePerson(viewer, target, { consultants = [], scope, visibleCompanyIds = new Set(), assignments = [] } = {}) {
  if (!viewer || !target) return false;
  if (viewer.id === target.id || isStaffAdmin(viewer) || viewer.can_manage_people) return true;
  const viewerLimited = viewer.user_kind === 'consultant' || !!viewer.company_id;
  if (!viewerLimited) return true;
  if (isStaffAdmin(target)) return true;
  const linked = consultants.filter(row => row.profile_id === target.id);
  if (target.user_kind === 'consultant' || linked.length) {
    if (viewer.user_kind === 'consultant') return !!scope && linked.some(row => scope.has(row.id));
    const mine = new Set(assignments.filter(row => row.company_id === viewer.company_id).map(row => row.consultant_id));
    return linked.some(row => mine.has(row.id));
  }
  if (target.company_id) return visibleCompanyIds.has(target.company_id);
  return true; // 내부 운영 계정(기획실·인사팀 등)
}

/* ───────── 팀장용 '컨설턴트 관리' 현황 ───────── */
const pastOrToday = (session, today) => session.scheduled_on && session.scheduled_on <= today;
const STAGE_ORDER = ['배정 대기', '진단 대기', '컨설팅 진행', '보고서 검토', '완료', '포기'];

/** 경영체 1곳의 진행 상태: 다음·지난 회차, 보고 상태, 밀린 보고, 유선상담 */
export function companyProgress(company, sessions = [], today) {
  const own = sessions.filter(item => item.company_id === company.id);
  const upcoming = own.filter(item => item.scheduled_on && item.scheduled_on > today).sort((a, b) => a.scheduled_on.localeCompare(b.scheduled_on));
  const past = own.filter(item => pastOrToday(item, today)).sort((a, b) => b.scheduled_on.localeCompare(a.scheduled_on));
  const overdue = company.status === '완료' || company.status === '포기' ? [] : past.filter(item => item.report_status !== '제출 완료' && addDays(item.scheduled_on, REPORT_DUE_DAYS) < today);
  const phone = phoneConsultState(company);
  return {
    stage: company.status || '배정 대기',
    next: upcoming[0] || null,
    last: past[0] || null,
    report: past[0] ? past[0].report_status || '미제출' : null,
    overdue: overdue.length,
    unscheduled: !upcoming.length && !['완료', '포기'].includes(company.status),
    phoneDone: phone.done,
  };
}

/**
 * 팀 현황. members: 팀 구성원(팀장 포함) 명단 행, assignments: 배정 줄, companies, sessions.
 * 경영체에서 컨설턴트를 구한 곳(self_consultant)·숨긴 경영체(archived_at)는 뺀다.
 */
export function teamSummary({ members = [], assignments = [], companies = [], sessions = [], today, month }) {
  const monthKey = month || String(today).slice(0, 7);
  const byId = new Map(companies.filter(company => !isSelfConsultant(company) && !company.archived_at).map(company => [company.id, company]));
  const memberIds = new Set(members.map(member => member.id));
  const rows = members.map(member => {
    const mine = assignments.filter(row => row.consultant_id === member.id && byId.has(row.company_id));
    const grouped = new Map();
    for (const row of mine) {
      if (!grouped.has(row.company_id)) grouped.set(row.company_id, { company: byId.get(row.company_id), kinds: [] });
      grouped.get(row.company_id).kinds.push(row.kind);
    }
    const list = [...grouped.values()].map(item => ({ ...item, kinds: [...new Set(item.kinds)].sort(), ...companyProgress(item.company, sessions, today) }))
      .sort((a, b) => (b.overdue - a.overdue) || (STAGE_ORDER.indexOf(a.stage) - STAGE_ORDER.indexOf(b.stage)) || String(a.company.business_name).localeCompare(String(b.company.business_name), 'ko'));
    const ids = new Set(list.map(item => item.company.id));
    const monthSessions = sessions.filter(item => ids.has(item.company_id) && String(item.scheduled_on || '').startsWith(monthKey)).length;
    return {
      consultant: member, isHead: !!member.is_head, companies: list,
      counts: { companies: list.length, diagnosis: list.filter(item => item.kinds.includes('diagnosis')).length, custom: list.filter(item => item.kinds.includes('custom')).length,
        monthSessions, overdue: list.reduce((sum, item) => sum + item.overdue, 0), phonePending: list.filter(item => !item.phoneDone && item.stage !== '포기').length,
        upcoming: list.filter(item => item.next).length },
    };
  });
  const teamCompanyIds = new Set(assignments.filter(row => memberIds.has(row.consultant_id) && byId.has(row.company_id)).map(row => row.company_id));
  return {
    members: rows,
    totals: {
      members: members.length,
      companies: teamCompanyIds.size,
      monthSessions: sessions.filter(item => teamCompanyIds.has(item.company_id) && String(item.scheduled_on || '').startsWith(monthKey)).length,
      overdue: [...teamCompanyIds].reduce((sum, id) => sum + companyProgress(byId.get(id), sessions, today).overdue, 0),
    },
  };
}

/** 팀장 화면에 보여 줄 팀 목록. 관리자는 모든 팀, 팀장은 자기 팀 하나, 그 밖에는 빈 목록. */
export function teamsForViewer(consultants = [], profile) {
  const active = consultants.filter(row => live(row) && row.source !== 'company');
  const heads = active.filter(row => row.is_head).sort((a, b) => String(a.name).localeCompare(String(b.name), 'ko'));
  const team = head => ({ head, members: [head, ...active.filter(row => row.head_id === head.id && row.id !== head.id).sort((a, b) => String(a.name).localeCompare(String(b.name), 'ko'))] });
  if (isStaffAdmin(profile)) return heads.map(team);
  const mine = headRowOf(consultants, profile);
  return mine ? [team(mine)] : [];
}

/* ───────── 가상 화면 '보는 사람' ───────── */
/** 가상 프로필·명단으로 고를 수 있는 사람 목록: 관리자 / 팀장 / 컨설턴트 / 경영체 계정 */
export function personaList(profiles = [], consultants = []) {
  const usable = profiles.filter(profile => profile.approved !== false && profile.active !== false);
  const link = profile => consultants.find(row => row.profile_id === profile.id && live(row)) || null;
  const out = [];
  for (const profile of usable) {
    const row = link(profile);
    const kind = isStaffAdmin(profile) ? 'admin' : row?.is_head ? 'head' : profile.user_kind === 'consultant' ? 'consultant' : profile.company_id ? 'client' : 'staff';
    const head = row && !row.is_head && row.head_id ? consultants.find(item => item.id === row.head_id) : null;
    out.push({ id: profile.id, kind, name: profile.display_name, team: row ? (row.is_head ? `${row.name} 팀` : head ? `${head.name} 팀` : '팀 미정') : null, consultantId: row?.id || null });
  }
  const order = { admin: 0, head: 1, consultant: 2, client: 3, staff: 4 };
  return out.sort((a, b) => order[a.kind] - order[b.kind] || String(a.team || '').localeCompare(String(b.team || ''), 'ko') || String(a.name).localeCompare(String(b.name), 'ko'));
}
export const PERSONA_LABEL = { admin: '관리자', head: '팀장', consultant: '컨설턴트', client: '경영체 계정', staff: '운영 구성원' };
/** 사람 → 가상 화면 모드('admin' | 'user') */
export const personaMode = persona => (persona?.kind === 'admin' ? 'admin' : 'user');

/** 지역·전문분야·정원을 고칠 수 있는지: 관리자는 누구나, 팀장은 자기 팀(본인 포함)만 (DB update_team_consultant_fit 과 같음). */
export function canEditFit({ admin = false, headId = null } = {}, consultant) {
  if (!consultant) return false;
  if (admin) return true;
  return !!headId && (consultant.id === headId || consultant.head_id === headId);
}

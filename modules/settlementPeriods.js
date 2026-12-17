// 분기 정산 마감일과 정산 대상 컨설턴트. 서버·가상 미리보기·화면이 같은 계산을 쓴다.
import { claimPrice } from './settlementClaim.js';

export const REMIND_DAYS = 14; // 마감 며칠 전부터 컨설턴트에게 알릴지
const pad = n => String(n).padStart(2, '0');
const isDay = value => /^\d{4}-\d{2}-\d{2}$/.test(value || '');

export const quarterKey = (year, quarter) => `${year}-Q${quarter}`;
export const quarterLabel = (year, quarter) => `${year}년 ${quarter}분기`;
export function quarterOfDay(day) {
  if (!isDay(day)) return null;
  const year = Number(day.slice(0, 4)), quarter = Math.ceil(Number(day.slice(5, 7)) / 3);
  return { year, quarter, key: quarterKey(year, quarter) };
}
export function quarterBounds(year, quarter) {
  const last = quarter * 3;
  return { start: `${year}-${pad(last - 2)}-01`, end: new Date(Date.UTC(year, last, 0)).toISOString().slice(0, 10) };
}
/** 기본 마감일: 분기 마지막 날(4분기 → 12월 31일) */
export const defaultDueOn = (year, quarter) => quarterBounds(year, quarter).end;

/** DB에 분기 기록이 없거나(마이그레이션 전) 빠진 분기는 기본 마감일로 채운다. */
export function withDefaultPeriods(periods = [], years = []) {
  const map = new Map(periods.map(period => [quarterKey(period.year, period.quarter), period]));
  for (const year of years) for (let quarter = 1; quarter <= 4; quarter++) {
    const key = quarterKey(year, quarter);
    if (!map.has(key)) map.set(key, { id: null, year, quarter, due_on: defaultDueOn(year, quarter), placeholder: true });
  }
  return [...map.values()].sort((a, b) => a.year - b.year || a.quarter - b.quarter);
}
export const findPeriod = (periods, key) => periods.find(period => quarterKey(period.year, period.quarter) === key) || null;

const DAY = 86400000;
export const daysUntil = (due, today) => Math.round((Date.parse(due) - Date.parse(today)) / DAY);
/** 마감 상태 문구와 색 */
export function dueState(due, today) {
  if (!isDay(due)) return { days: null, label: '마감일 없음', tone: 'gray' };
  const days = daysUntil(due, today);
  if (days < 0) return { days, label: `마감 ${-days}일 지남`, tone: 'red' };
  if (days === 0) return { days, label: '오늘 마감', tone: 'red' };
  return { days, label: `마감 D-${days}`, tone: days <= 7 ? 'amber' : days <= REMIND_DAYS ? 'blue' : 'gray' };
}

/**
 * 이 분기에 정산할 컨설턴트(그 분기에 맡은 경영체 회차가 있는 사람)와 회차 수·외부용 금액·제출 상태.
 * consultants: 명단 id → { display_name }, submissions: settlement_submissions 행
 */
export function settlementTargets({ companies = [], sessions = [], peopleById = {}, submissions = [], period }) {
  if (!period) return [];
  const { start, end } = quarterBounds(period.year, period.quarter);
  const byCompany = new Map(companies.map(company => [company.id, company]));
  const rows = new Map();
  for (const session of sessions) {
    if (!isDay(session.scheduled_on) || session.scheduled_on < start || session.scheduled_on > end) continue;
    const company = byCompany.get(session.company_id);
    if (!company?.consultant_id || company.self_consultant === true) continue; // 자체 컨설턴트: 컨설턴트 정산 제외(경영체 별도 정산)
    const id = company.consultant_id;
    if (!rows.has(id)) rows.set(id, { consultantId: id, name: peopleById[id]?.display_name || '이름 없음', sessions: 0, reported: 0, amount: 0, companies: new Set() });
    const row = rows.get(id);
    row.sessions += 1; row.amount += claimPrice(session); row.companies.add(company.id);
    if (session.report_status === '제출 완료') row.reported += 1;
  }
  return [...rows.values()].map(row => {
    const submission = period.id ? submissions.find(item => item.period_id === period.id && item.consultant_id === row.consultantId) : null;
    return { ...row, companies: row.companies.size, submission, status: submission?.status || '미제출' };
  }).sort((a, b) => ({ 미제출: 0, 제출: 1, 확인: 2 }[a.status] - { 미제출: 0, 제출: 1, 확인: 2 }[b.status]) || a.name.localeCompare(b.name, 'ko'));
}

/**
 * 컨설턴트 본인에게 보여줄 정산 안내: 마감이 14일 안이거나 지난(30일 이내) 분기 중 아직 제출하지 않았고 회차가 있는 것.
 */
export function pendingReminders({ periods = [], submissions = [], sessions = [], rosterId, today }) {
  return periods.filter(period => {
    if (!isDay(period.due_on)) return false;
    const days = daysUntil(period.due_on, today);
    if (days > REMIND_DAYS || days < -30) return false;
    if (period.id && submissions.some(item => item.period_id === period.id && (!rosterId || item.consultant_id === rosterId))) return false;
    const { start, end } = quarterBounds(period.year, period.quarter);
    return sessions.some(session => isDay(session.scheduled_on) && session.scheduled_on >= start && session.scheduled_on <= end);
  }).map(period => ({ period, state: dueState(period.due_on, today) }));
}

export function validDueOn(value, period) {
  if (!isDay(value) || Number.isNaN(Date.parse(value))) return '마감일을 YYYY-MM-DD로 입력해 주세요.';
  const { start } = quarterBounds(period.year, period.quarter);
  if (value < start) return '마감일은 분기 시작일 뒤여야 합니다.';
  const limit = `${period.year + 1}-12-31`;
  if (value > limit) return '마감일이 너무 늦습니다. 다음 해 말까지로 정해 주세요.';
  return '';
}

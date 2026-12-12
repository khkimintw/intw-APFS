// 컨설턴트 화면(오늘 할 일 · 내 일정 · 내 경영체)의 일정 계산. 순수 함수라 화면과 테스트가 같이 쓴다.
// 일정 종류: 방문, 비대면·유선 상담, IR 자료 마감, IR 리허설, IR 발표, 보고서 제출 기한.
import { companyIRDate, koreaDate } from './operationsDashboard.js';
import { companyReportState } from './reportVersions.js';
import { sessionLabel } from './workflow.js';

// 보고서 제출 기한: 방문일 + 7일(운영 기준이 정해지면 이 값만 바꾼다).
export const REPORT_DUE_DAYS = 7;
export const EVENT_TYPES = [
  ['visit', '방문'],
  ['phone', '비대면·유선 상담'],
  ['deadline', 'IR 자료 마감'],
  ['rehearsal', 'IR 리허설'],
  ['presentation', 'IR 발표'],
  ['report', '보고서 기한'],
];
export const EVENT_LABEL = Object.fromEntries(EVENT_TYPES);
const IR_FIELDS = [['ir_material_due_at', 'deadline'], ['ir_rehearsal_at', 'rehearsal'], ['ir_scheduled_at', 'presentation']];
const DAY = 86400000;

export const addDays = (date, count) => new Date(Date.parse(date + 'T00:00:00Z') + count * DAY).toISOString().slice(0, 10);
// 월요일 시작 한 주
export function weekOf(date) {
  const weekday = (new Date(date + 'T00:00:00Z').getUTCDay() + 6) % 7;
  const start = addDays(date, -weekday);
  return { start, end: addDays(start, 6) };
}
export const weekDays = start => Array.from({ length: 7 }, (_, index) => addDays(start, index));
const seoulTime = value => {
  const time = value ? new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(value)) : '';
  return time === '00:00' ? '' : time;
};
const live = company => company && company.status !== '포기';

// 보고서가 이미 들어온 회차인지(회차 상태 '제출 완료', 회차에 올린 예전 파일, 또는 보고서 버전의 "N차까지")
function reportSubmitted(session, state) {
  if (session.report_status === '제출 완료' || session.report_file_path) return true;
  if (session.kind === 'diagnosis') return state.diagnosisDone;
  return state.consultingRound >= (Number(session.round_number) || 0);
}

export function scheduleEvents({ companies = [], sessions = [], versions = [], rounds = [], today = koreaDate() }) {
  const byId = new Map(companies.filter(live).map(company => [company.id, company]));
  const states = new Map();
  const stateOf = company => {
    if (!states.has(company.id)) states.set(company.id, companyReportState({ company, sessions, versions, today }));
    return states.get(company.id);
  };
  const events = [];
  for (const session of sessions) {
    const company = byId.get(session.company_id);
    if (!company || !session.scheduled_on) continue;
    const type = session.remote ? 'phone' : 'visit';
    events.push({ id: 's:' + session.id, date: session.scheduled_on, time: String(session.scheduled_time || '').slice(0, 5), type,
      label: `${sessionLabel(session)} ${session.remote ? '비대면 상담' : '방문'}`, company, session, tab: 'sessions', confirmed: !!session.appointment_confirmed });
    if (company.status !== '완료' && !reportSubmitted(session, stateOf(company))) {
      const date = addDays(session.scheduled_on, REPORT_DUE_DAYS);
      events.push({ id: 'r:' + session.id, date, time: '', type: 'report', label: `${sessionLabel(session)} 보고서 기한`, company, session, tab: 'sessions', overdue: date < today });
    }
  }
  const roundOf = new Map();
  for (const round of rounds || []) {
    if (!round?.round_number || round.kind === 'meeting' || !round.starts_at) continue;
    const key = round.round_number + ':' + round.kind;
    if (!roundOf.has(key) || round.starts_at < roundOf.get(key).starts_at) roundOf.set(key, round);
  }
  for (const company of byId.values()) {
    for (const [field, type] of IR_FIELDS) {
      const round = company.ir_round ? roundOf.get(company.ir_round + ':' + type) : null;
      let date = '', time = '';
      if (round) { date = koreaDate(new Date(round.starts_at)); time = seoulTime(round.starts_at); }
      else if (type === 'presentation') { date = companyIRDate(company, today) || ''; time = seoulTime(company[field]); }
      else if (company[field]) { date = koreaDate(new Date(company[field])); time = seoulTime(company[field]); }
      if (!date) continue;
      events.push({ id: `ir:${company.id}:${type}`, date, time, type, label: (company.ir_round ? `${company.ir_round}회차 ` : '') + EVENT_LABEL[type], company, tab: 'overview' });
    }
  }
  return events.sort((a, b) => a.date.localeCompare(b.date) || (a.time || '99').localeCompare(b.time || '99') || a.company.business_name.localeCompare(b.company.business_name, 'ko'));
}

// 일정 미정: 진행 중(포기·완료 제외)인데 날짜 없는 회차가 있거나, 다가오는 방문·상담 일정이 하나도 없는 경영체.
export function unscheduledCompanies({ companies = [], sessions = [], today = koreaDate() }) {
  const out = [];
  for (const company of companies) {
    if (!live(company) || company.status === '완료') continue;
    const own = sessions.filter(item => item.company_id === company.id);
    const undated = own.filter(item => !item.scheduled_on);
    if (undated.length) { out.push({ company, reason: undated.map(sessionLabel).join(' · ') + ' 날짜 미정' }); continue; }
    if (own.some(item => item.scheduled_on >= today)) continue;
    const diagnosis = own.some(item => item.kind === 'diagnosis');
    const consulting = Math.max(0, ...own.filter(item => item.kind === 'consulting').map(item => Number(item.round_number) || 0));
    if (!diagnosis) out.push({ company, reason: '진단 일정 없음' });
    else if (consulting < 3) out.push({ company, reason: `컨설팅 ${consulting + 1}회 일정 없음` });
  }
  return out;
}

// 경영체별 다음 일정(오늘 포함). 보고서 기한보다 실제 약속(방문·상담·IR)을 먼저 보여준다.
export function nextEventByCompany(events, today = koreaDate()) {
  const map = new Map();
  for (const event of events) {
    if (event.date < today) continue;
    const current = map.get(event.company.id);
    if (!current || (current.type === 'report' && event.type !== 'report')) map.set(event.company.id, event);
  }
  return map;
}

// 오늘 할 일 요약 카드
export function todaySummary({ events = [], unscheduled = [], today = koreaDate() }) {
  const { start, end } = weekOf(today);
  const due = event => event.type === 'deadline' || event.type === 'report';
  return {
    week: { start, end },
    today: events.filter(event => event.date === today && event.type !== 'report'),
    weekDue: events.filter(event => due(event) && event.date >= today && event.date <= end),
    overdue: events.filter(event => event.type === 'report' && event.date < today),
    unscheduled,
    weekEvents: events.filter(event => event.date >= start && event.date <= end),
  };
}

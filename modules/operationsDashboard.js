import { companyReportState, groupByBusiness } from './reportVersions.js';
import { formatDateTime } from './format.js';
import { needsAssignment } from './team.js';
import { phoneConsultDone, isSelfConsultant } from './phoneConsult.js';
export const SEOUL = 'Asia/Seoul';
const DAY = 86400000;
export const koreaDate = (value = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: SEOUL, year:'numeric', month:'2-digit', day:'2-digit' }).format(value);
export const dayGap = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / DAY);
const addDays = (date, count) => new Date(Date.parse(date) + count * DAY).toISOString().slice(0, 10);
export function reportingWeek(today) {
  const weekday = new Date(today).getUTCDay();
  const friday = addDays(today, (5 - weekday + 7) % 7);
  return { friday, saturday: addDays(friday, -6) };
}
export const within = (date, start, end) => Boolean(date && date >= start && date <= end);
export const koreaTimestamp = value => formatDateTime(value, '—');
function calendarDate(value, defaultYear) {
  const raw = String(value || '').trim();
  const full = raw.match(/^(20\d{2})[-./년]\s*(\d{1,2})[-./월]\s*(\d{1,2})/);
  const short = raw.match(/^(\d{1,2})\s*[./월]\s*(\d{1,2})/);
  if (!full && !short) return '';
  const [, year, month, day] = full || [null, defaultYear, ...short.slice(1)];
  const date = `${year}-${String(month).padStart(2,'0')}-${String(day).padStart(2,'0')}`;
  return Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0,10) === date ? date : '';
}
export const intakeDate = (company, today) => calendarDate(company.intake_date, company.program_year || today.slice(0,4));
export function companyIRDate(company, today, rounds = null) {
  // IR 캘린더의 실제 회차 일정이 있으면 그 날짜(회차를 옮기면 배정된 경영체도 따라간다)
  const event = company?.ir_round && Array.isArray(rounds) ? rounds.find(item => item?.kind === 'presentation' && Number(item.round_number) === Number(company.ir_round) && item.starts_at) : null;
  if (event) { const at = new Date(event.starts_at); if (Number.isFinite(at.getTime())) return koreaDate(at); }
  if (company.ir_scheduled_at) {
    const scheduled = new Date(company.ir_scheduled_at);
    if (Number.isFinite(scheduled.getTime())) return koreaDate(scheduled);
  }
  return calendarDate(company.presentation_date, company.program_year || today.slice(0,4));
}
const REGIONS = [
  ['수도권', /^(서울|경기|인천)/], ['충청권', /^(충청|충남|충북|대전|세종)/],
  ['전라권', /^(전라|전남|전북|광주)/], ['경상권', /^(경상|경남|경북|부산|대구|울산)/],
  ['강원권', /^강원/], ['제주권', /^제주/],
];
export const companyRegion = company => REGIONS.find(([, pattern]) => pattern.test(company.address?.trim() || ''))?.[0] || '미확인';
export const TASKS = [
  { id:'phone', label:'초기 유선 진단 미완료', hint:'유선상담 완료 표시가 없는 경영체' },
  { id:'unassigned', label:'컨설턴트 미배정', hint:'담당 컨설턴트 지정이 필요한 경영체', urgent:true },
  { id:'visit', label:'방문 일정 미정', hint:'담당자가 배정됐으며 확정 일정이 없는 경영체' },
  { id:'report', label:'보고서 미제출', hint:'일정이 지난 회차 중 제출 완료 상태가 아닌 경영체', urgent:true, subject:'보고서 제출 안내', body:'기한이 지난 진단·컨설팅 회차의 보고서를 확인하고 등록해 주세요.' },
  { id:'ir', label:'IR 자료 미제출', hint:'IR 확정 경영체 중 자료함에 IR 파일이 없는 곳', urgent:true, subject:'IR 자료 제출 안내', body:'예정된 IR 발표에 사용할 자료를 준비해 회신 부탁드립니다.' },
  { id:'survey', label:'만족도 조사 미발송', hint:'완료 경영체 중 만족도 조사 발송 기록이 없는 곳', subject:'만족도 조사 참여 안내' },
];
export function aiLabel(run) {
  if (['queued','running'].includes(run?.status) && Date.now() - Date.parse(run.started_at) > 5 * 60000) return '재시도 필요';
  return ({queued:'분석 대기',running:'만드는 중', completed:'생성 완료', failed:'실패'})[run?.status] || '기록 없음';
}
export function dashboardRows(companies, sessions, ops, today) {
  // 보고서 누락은 사업체(사업자번호) 기준으로 한 번만 센다: 가장 최근 연도 기록만 대상.
  const latestIds = new Set(groupByBusiness(companies).map(group => group.latest.id));
  const { saturday, friday } = reportingWeek(today);
  const own = new Map();
  for (const session of sessions) {
    if (!own.has(session.company_id)) own.set(session.company_id, []);
    own.get(session.company_id).push(session);
  }
  const mailed = new Set(ops.surveySentIds || ops.emails.filter(item => item.status === 'sent' && /만족도 조사/.test(item.subject)).map(item => item.company_id));
  return companies.map(company => {
    const tasks = [], rounds = own.get(company.id) || [];
    const irDate = companyIRDate(company,today);
    const due = irDate && company.ir_confirmed ? dayGap(irDate,today) : Infinity;
    const finished = /완료|종료/.test(company.status || '');
    if (company.status !== '포기') {
      if (!finished && !phoneConsultDone(company)) tasks.push('phone');
      // 기업진단·맞춤형 어느 쪽이든 배정돼 있으면 배정된 것. IR 직행·원본 '없음'은 배정 대상이 아니다.
      if (!finished && needsAssignment(company, company.assignments || (company.consultant_id ? { diagnosis: [company.consultant_id], custom: [] } : null))) tasks.push('unassigned');
      if (!finished && company.consultant_id && !isSelfConsultant(company) && !rounds.some(s => s.scheduled_on && s.appointment_confirmed)) tasks.push('visit');
      if (latestIds.has(company.id) && companyReportState({ company, sessions, versions: ops.reportVersions || [], today }).missing.length) tasks.push('report');
      if (company.ir_confirmed && ops.irFiles[company.id] === false) tasks.push('ir');
      if (ops.emailReady && finished && !mailed.has(company.id)) tasks.push('survey');
    }
    const intake = intakeDate(company,today);
    const elapsed = intake ? dayGap(today,intake) : null;
    const priority = (tasks.includes('ir') ? (due < 0 ? 120 : due <= 7 ? 115 : 75) : 0) +
      (tasks.includes('report') ? 100 : 0) + (tasks.includes('unassigned') ? 50 : 0) +
      (tasks.includes('phone') ? 20 : 0) + (tasks.includes('visit') ? 15 : 0) + (tasks.includes('survey') ? 12 : 0);
    const nextTask = ['ir','report','unassigned','phone','visit','survey'].find(id=>tasks.includes(id));
    return { company, tasks, nextTask, intake, elapsed, priority, irDate, region:companyRegion(company),
      thisWeek: within(irDate,saturday,friday) || rounds.some(s => within(s.scheduled_on,saturday,friday)) };
  }).sort((a,b) => b.priority-a.priority || (b.elapsed ?? -1)-(a.elapsed ?? -1) || a.company.business_name.localeCompare(b.company.business_name,'ko'));
}

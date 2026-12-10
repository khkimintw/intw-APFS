// 보고 현황과 보고서 버전 계산(순수 함수). 화면·테스트가 같이 쓴다.
import { normalizeBizNo } from './companyImport.js';

export const REPORT_KINDS = [['diagnosis', '기업진단 보고서'], ['consulting', '컨설팅 보고서']];
export const ROUND_CHOICES = [[1, '1차까지'], [2, '2차까지'], [3, '3차까지'], [4, '4차까지'], [5, '5차까지']];
export const roundLabel = round => (round ? `${round}차까지 완료` : '미제출');
export const IN_PROGRESS_STATUSES = ['컨설팅 진행', '보고서 검토', '완료'];

const yearOf = company => Number(company?.program_year) || 0;
const stamp = company => String(company?.updated_at || company?.created_at || '');

// 같은 사업자번호(BRN)는 한 사업체로 묶는다. 사업자번호가 비었거나 형식이 틀리면 묶지 않는다(각각 따로).
// 대표는 가장 최근 사업연도 기록, 나머지는 earlier(최근 순). 삭제·병합은 하지 않는다.
export function groupByBusiness(companies) {
  const groups = new Map(), out = [];
  for (const company of companies) {
    const key = normalizeBizNo(company.business_registration_number);
    if (!key) { out.push({ key: '', latest: company, earlier: [] }); continue; }
    if (!groups.has(key)) { const group = { key, members: [] }; groups.set(key, group); out.push(group); }
    groups.get(key).members.push(company);
  }
  return out.map(group => {
    if (!group.members) return group;
    const sorted = [...group.members].sort((a, b) => yearOf(b) - yearOf(a) || stamp(b).localeCompare(stamp(a)));
    return { key: group.key, latest: sorted[0], earlier: sorted.slice(1) };
  });
}
// 같은 사업자번호의 다른 연도 기록(기업 상세·목록용)
export function otherYearRecords(company, companies) {
  const key = normalizeBizNo(company?.business_registration_number);
  if (!key) return [];
  return companies.filter(item => item.id !== company.id && normalizeBizNo(item.business_registration_number) === key).sort((a, b) => yearOf(b) - yearOf(a));
}

const byNewest = (a, b) => String(b.created_at || '').localeCompare(String(a.created_at || ''));
// 한 경영체의 보고서 상태.
// 진단: 버전 올림 또는 예전 회차 파일(제출 완료)이 있으면 제출.
// 컨설팅: 버전의 round_completed와 예전 회차(제출 완료) 중 큰 값이 "몇 차까지".
// 누락: 진행 단계인데 진단 보고서가 없음 / 방문이 끝난 컨설팅 회차가 보고서 회차보다 큼.
export function companyReportState({ company, sessions = [], versions = [], today }) {
  const mine = versions.filter(item => item.company_id === company.id);
  const diagnosisVersions = mine.filter(item => item.kind === 'diagnosis').sort(byNewest);
  const consultingVersions = mine.filter(item => item.kind === 'consulting').sort(byNewest);
  const own = sessions.filter(item => item.company_id === company.id);
  const legacyDiagnosis = own.some(item => item.kind === 'diagnosis' && (item.report_status === '제출 완료' || item.report_file_path));
  const legacyRound = Math.max(0, ...own.filter(item => item.kind === 'consulting' && (item.report_status === '제출 완료' || item.report_file_path)).map(item => Number(item.round_number) || 0));
  const versionRound = Math.max(0, ...consultingVersions.map(item => Number(item.round_completed) || 0));
  const consultingRound = Math.max(versionRound, legacyRound);
  const visitedRound = Math.max(0, ...own.filter(item => item.kind === 'consulting' && item.scheduled_on && item.scheduled_on < today).map(item => Number(item.round_number) || 0));
  const diagnosisVisited = own.some(item => item.kind === 'diagnosis' && item.scheduled_on && item.scheduled_on < today);
  const started = diagnosisVisited || visitedRound > 0 || IN_PROGRESS_STATUSES.includes(company.status);
  const diagnosisDone = diagnosisVersions.length > 0 || legacyDiagnosis;
  const missing = [];
  if (started && !diagnosisDone && company.status !== '포기') missing.push('진단 보고서');
  if (visitedRound > consultingRound && company.status !== '포기') missing.push(consultingRound ? `컨설팅 보고서(${consultingRound + 1}차 이후)` : '컨설팅 보고서');
  const lastVersion = consultingVersions[0] || null;
  const tone = missing.length ? 'missing' : (diagnosisDone && consultingRound ? 'ok' : (started ? 'progress' : 'idle'));
  return { diagnosisDone, diagnosis: diagnosisVersions[0] || null, consultingRound, consulting: lastVersion, visitedRound, missing, tone, started,
    updatedAt: [lastVersion?.created_at, diagnosisVersions[0]?.created_at].filter(Boolean).sort().pop() || null };
}
export const statusText = state => (state.missing.length ? `누락 있음: ${state.missing.join(' · ')}` : state.tone === 'ok' ? '모두 제출' : state.tone === 'progress' ? '진행 중' : '진행 전');

// 보고 현황 표: 사업체(BRN) 한 줄. 누락 수도 사업체 기준으로 한 번만 센다.
export function buildReportRows({ companies, sessions, versions, today }) {
  return groupByBusiness(companies).map(group => {
    const state = companyReportState({ company: group.latest, sessions, versions, today });
    return { key: group.key || group.latest.id, company: group.latest, state, earlier: group.earlier.map(company => ({ company, state: companyReportState({ company, sessions, versions, today }) })) };
  });
}

export function validateVersionInput(body, companyId) {
  const kind = body?.kind;
  if (!['diagnosis', 'consulting'].includes(kind)) return '보고서 종류를 확인해 주세요.';
  if (kind === 'consulting') { const round = Number(body?.round_completed); if (!Number.isInteger(round) || round < 1 || round > 9) return '어디까지 진행했는지 1~9차 중에서 골라 주세요.'; }
  const path = String(body?.storage_path || '');
  if (!path.startsWith(companyId + '/') || path.includes('..') || path.length > 400) return '저장 위치가 올바르지 않아요.';
  if (!String(body?.file_name || '').trim()) return '파일 이름이 없어요.';
  return '';
}

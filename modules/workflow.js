export const REPORT_STATUSES = ['미제출', '작성 중', '검토 중', '제출 완료'];
export function isAdmin(profile) { return ['host', 'admin'].includes(profile?.role); }
export function canEditSessions(profile) { return isAdmin(profile) || profile?.user_kind === 'consultant'; }
const validDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
const roundOf = value => (typeof value === 'number' || (typeof value === 'string' && value.trim() !== '') ? Number(value) : NaN);
export function sessionError(candidate, existing = []) {
  candidate = candidate || {};
  existing = (Array.isArray(existing) ? existing : []).filter(Boolean);
  const round = roundOf(candidate.round_number);
  if (!['diagnosis', 'consulting'].includes(candidate.kind)) return '상담 유형을 확인하세요.';
  const max = candidate.kind === 'diagnosis' ? 1 : 3;
  if (!Number.isInteger(round) || round < 1 || round > max) return candidate.kind === 'diagnosis' ? '진단은 1회만 등록할 수 있습니다.' : '컨설팅은 최대 3회까지 등록할 수 있습니다. 4회 확장은 운영 확인이 필요합니다.';
  if (existing.some(item => item.kind === candidate.kind && Number(item.round_number) === round)) return '같은 유형·회차가 이미 있습니다. 기존 기록을 확인하세요. 덮어쓰지 않았습니다.';
  // 2회는 1회가, 3회는 2회가 있어야 등록한다(유선상담 일정 칸과 같은 규칙). 예전에 지운 앞 회차는 다시 등록하면 된다.
  if (round > 1 && !existing.some(item => item.kind === candidate.kind && Number(item.round_number) === round - 1)) return `${round - 1}회를 먼저 등록하세요.`;
  // 서버(sessionPayload)와 같은 규칙: 실제 있는 날짜(2/30 X), 시간 HH:MM(:SS)
  if (candidate.scheduled_on && !validDate(candidate.scheduled_on)) return '방문 가능일 형식을 확인하세요.';
  if (candidate.scheduled_time && !(typeof candidate.scheduled_time === 'string' && /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(candidate.scheduled_time))) return '방문 시간을 확인하세요.';
  return '';
}
export function sessionLabel(item) { return `${item.kind === 'diagnosis' ? '진단' : '컨설팅'} ${item.round_number}회`; }

export function companyReportLabel(value) {
  const raw = String(value ?? '').trim();
  const match = raw.match(/^(?:보고서\s*작성\s*)?(\d+)\s*회?$/);
  if (match) return `보고서 작성 ${match[1]}회`;
  return raw || '미기재';
}

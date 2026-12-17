// 대시보드 KPI(기업진단·맞춤형 컨설팅·사업설명회) 목표와 수기 보정. 서버 · 가상 화면 · 대시보드 · 테스트가 같이 쓴다.
// 자동 집계(보고서 '제출 완료' 회차, IR 일정표의 지난 발표)는 그대로 두고, 관리자가 정한 목표·보정만 위에 얹는다.
import { koreaDate, companyIRDate } from './operationsDashboard.js';
import { kpiCounts } from './phoneConsult.js';

export const KPI_IDS = ['diagnosis', 'consulting', 'ir'];
export const KPI_DEFAULTS = {
  diagnosis: { kpi: 'diagnosis', label: '기업진단', unit: '건', year_target: 90, monthly_target: 6, pacing: 'fixed', adjust_mode: 'none', adjust_value: 0, adjust_note: null, count_unnumbered_ir: false },
  consulting: { kpi: 'consulting', label: '맞춤형 컨설팅', unit: '건', year_target: 330, monthly_target: 30, pacing: 'fixed', adjust_mode: 'none', adjust_value: 0, adjust_note: null, count_unnumbered_ir: false },
  ir: { kpi: 'ir', label: '사업설명회 (IR)', unit: '회', year_target: 15, monthly_target: null, pacing: 'fixed', adjust_mode: 'none', adjust_value: 0, adjust_note: null, count_unnumbered_ir: false },
};
export const ADJUST_MODES = [['none', '보정 없음'], ['add', '자동 집계에 더하기·빼기'], ['replace', '이 숫자로 바꾸기']];
export const PACING = [['fixed', '매달 같은 목표'], ['spread', '남은 목표를 남은 달에 나눠서']];
const MAX = 100000;

/** DB 행(또는 가상 저장값) 목록 → kpi별 설정. 빠진 값은 기본값. */
export function normalizeKpiSettings(rows = []) {
  const out = {};
  for (const id of KPI_IDS) {
    const row = (Array.isArray(rows) ? rows : []).find(item => item?.kpi === id) || {};
    const merged = { ...KPI_DEFAULTS[id] };
    for (const key of ['year_target', 'monthly_target', 'pacing', 'adjust_mode', 'adjust_value', 'adjust_note', 'count_unnumbered_ir', 'updated_at', 'updated_by']) if (row[key] !== undefined) merged[key] = row[key];
    if (id === 'ir') merged.monthly_target = null;
    out[id] = merged;
  }
  return out;
}

const int = (value, min, max) => {
  if (value === '' || value === null || value === undefined) return null;
  const n = typeof value === 'string' ? Number(value.trim()) : value;
  return Number.isInteger(n) && n >= min && n <= max ? n : NaN;
};

/** 저장 입력 검사. 돌려줌: { payload } 또는 { error } */
export function kpiInput(kpi, body) {
  if (!KPI_IDS.includes(kpi)) return { error: 'KPI 항목을 확인해 주세요.' };
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: '바꿀 내용을 적어 주세요.' };
  const allowed = ['year_target', 'monthly_target', 'pacing', 'adjust_mode', 'adjust_value', 'adjust_note', 'count_unnumbered_ir'];
  if (Object.keys(body).some(key => !allowed.includes(key))) return { error: '바꿀 수 없는 항목이 있어요.' };
  const payload = {};
  if ('year_target' in body) {
    const v = int(body.year_target, 1, MAX);
    if (v === null || Number.isNaN(v)) return { error: '연간 목표는 1 이상의 정수로 적어 주세요.' };
    payload.year_target = v;
  }
  if ('monthly_target' in body && kpi !== 'ir') {
    const v = int(body.monthly_target, 0, MAX);
    if (Number.isNaN(v)) return { error: '월 목표는 0 이상의 정수로 적어 주세요.' };
    payload.monthly_target = v;
  }
  if ('pacing' in body) {
    if (!PACING.some(([value]) => value === body.pacing)) return { error: '월 목표 방식을 골라 주세요.' };
    payload.pacing = body.pacing;
  }
  if ('adjust_mode' in body) {
    if (!ADJUST_MODES.some(([value]) => value === body.adjust_mode)) return { error: '수기 보정 방식을 골라 주세요.' };
    payload.adjust_mode = body.adjust_mode;
  }
  if ('adjust_value' in body) {
    const v = int(body.adjust_value, -MAX, MAX);
    if (v === null || Number.isNaN(v)) return { error: '보정 숫자는 정수로 적어 주세요.' };
    payload.adjust_value = v;
  }
  const mode = payload.adjust_mode ?? body.adjust_mode;
  if (mode === 'replace' && 'adjust_value' in payload && payload.adjust_value < 0) return { error: '바꿀 숫자는 0 이상이어야 해요.' };
  if (mode === 'none') payload.adjust_value = 0;
  if ('adjust_note' in body) {
    if (body.adjust_note !== null && typeof body.adjust_note !== 'string') return { error: '보정 메모를 확인해 주세요.' };
    const note = String(body.adjust_note || '').trim();
    if (note.length > 300) return { error: '보정 메모는 300자까지예요.' };
    payload.adjust_note = note || null;
  }
  if (mode && mode !== 'none' && !payload.adjust_note && 'adjust_note' in body) return { error: '수기 보정은 이유(메모)를 함께 적어 주세요.' };
  if ('count_unnumbered_ir' in body) {
    if (typeof body.count_unnumbered_ir !== 'boolean') return { error: '켜기·끄기 값을 확인해 주세요.' };
    if (kpi === 'ir') payload.count_unnumbered_ir = body.count_unnumbered_ir;
  }
  if (!Object.keys(payload).length) return { error: '바꿀 내용을 적어 주세요.' };
  return { payload };
}

/** 자동 집계 + 수기 보정 → 화면 숫자. */
export function adjustedCount(auto, setting = {}) {
  const base = Math.max(0, Number(auto) || 0);
  const value = Number(setting.adjust_value) || 0;
  if (setting.adjust_mode === 'replace') return { count: Math.max(0, value), auto: base, manual: true, delta: Math.max(0, value) - base };
  if (setting.adjust_mode === 'add' && value) { const count = Math.max(0, base + value); return { count, auto: base, manual: true, delta: count - base }; }
  return { count: base, auto: base, manual: false, delta: 0 };
}

/** 이번 달 목표. fixed = 정한 월 목표, spread = (연간 목표 − 지난달까지 실적) ÷ 남은 달(이번 달 포함). */
export function monthlyGoal(setting, { countBeforeMonth = 0, today = koreaDate() } = {}) {
  if (setting?.monthly_target == null && setting?.pacing !== 'spread') return null;
  if (setting.pacing === 'spread') {
    const monthsLeft = 12 - Number(today.slice(5, 7)) + 1;
    return Math.max(0, Math.ceil((setting.year_target - countBeforeMonth) / monthsLeft));
  }
  return setting.monthly_target;
}

/** 이번 달 진척: 오늘까지 있어야 할 몫과 비교해 +앞섬/−뒤처짐. */
export function monthPace(goal, doneThisMonth, today = koreaDate()) {
  if (goal == null) return null;
  const day = Number(today.slice(-2));
  const days = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0)).getUTCDate();
  return doneThisMonth - Math.floor(goal * day / days);
}

/**
 * IR 일정표(ir_events) 기준 사업설명회 집계.
 * - 발표(presentation)만 센다. 마감·리허설·미팅(로드쇼 등)은 세지 않는다.
 * - 올해(한국 시간) 오늘 이전 날짜만 '진행'으로 센다.
 * - 회차 번호가 없는 발표(예: 수산 IR)는 설정(count_unnumbered_ir)이 켜져 있을 때만 센다.
 */
export function irEventKpi(events = [], today = koreaDate(), { countUnnumbered = false } = {}) {
  const year = today.slice(0, 4);
  const presentations = (Array.isArray(events) ? events : [])
    .filter(event => event?.kind === 'presentation' && event.starts_at && Number.isFinite(Date.parse(event.starts_at)))
    .map(event => ({ ...event, date: koreaDate(new Date(event.starts_at)) }))
    .sort((a, b) => a.date.localeCompare(b.date));
  const counts = event => event.round_number != null || countUnnumbered;
  // 횟수는 올해 것만, '다음 IR'은 해가 바뀌어도 가장 가까운 일정
  const past = presentations.filter(event => event.date.startsWith(year) && event.date < today);
  const counted = past.filter(counts);
  const upcoming = presentations.filter(event => event.date >= today);
  return {
    count: counted.length,
    counted,
    unnumberedPast: past.filter(event => event.round_number == null).length,
    next: upcoming.find(counts)?.date || upcoming[0]?.date || null,
    nextEvent: upcoming.find(counts) || upcoming[0] || null,
    hasEvents: presentations.some(event => event.date.startsWith(year)) || upcoming.length > 0,
  };
}

/** 대시보드 카드 3장. auto: { diagnosis:[회차], consulting:[회차], self:n, irEvents, companyIRDates } */
export function kpiCards({ settings, diagnosis = [], consulting = [], self = 0, irEvents = [], companyIRDates = [], today = koreaDate() }) {
  const s = normalizeKpiSettings(Object.values(settings || {}));
  const month = today.slice(0, 7);
  const cards = [];
  for (const [id, done, extra] of [['diagnosis', diagnosis, 0], ['consulting', consulting, self]]) {
    const setting = s[id], auto = done.length + extra;
    const shown = adjustedCount(auto, setting);
    const thisMonth = done.filter(item => String(item.scheduled_on || '').startsWith(month)).length;
    const goal = monthlyGoal(setting, { countBeforeMonth: shown.count - thisMonth, today });
    cards.push({ id, label: setting.label, unit: setting.unit, target: setting.year_target, ...shown, extra, goal, pace: monthPace(goal, thisMonth, today), thisMonth, note: setting.adjust_note, setting });
  }
  const setting = s.ir;
  const fromEvents = irEventKpi(irEvents, today, { countUnnumbered: !!setting.count_unnumbered_ir });
  // IR 일정표가 비어 있으면(불러오기 전·미등록) 예전처럼 경영체 발표일로 센다.
  const dates = [...new Set(companyIRDates)].sort();
  const source = fromEvents.hasEvents ? 'events' : 'companies';
  const auto = source === 'events' ? fromEvents.count : dates.filter(date => date < today).length;
  const next = source === 'events' ? fromEvents.next : dates.find(date => date >= today) || null;
  cards.push({ id: 'ir', label: setting.label, unit: setting.unit, target: setting.year_target, ...adjustedCount(auto, setting), extra: 0, goal: null, pace: null, next, source,
    unnumberedPast: fromEvents.unnumberedPast, countUnnumbered: !!setting.count_unnumbered_ir, note: setting.adjust_note, setting });
  return cards.map(card => ({ ...card, pct: card.target ? Math.round(card.count / card.target * 100) : 0 }));
}

/** 경영체·회차·IR 일정에서 카드 3장을 바로 만든다(대시보드와 KPI 설정 화면이 같이 쓴다). 올해 사업·포기 제외 경영체만 센다. */
export function computeKpis({ companies = [], sessions = [], irEvents = [], settings, today = koreaDate() }) {
  const year = today.slice(0, 4);
  const eligible = new Map(companies.filter(c => c.status !== '포기' && (!c.program_year || String(c.program_year) === year)).map(c => [c.id, c]));
  // KPI: 제출 완료 회차 수. 경영체에서 컨설턴트를 구한 곳(자체 컨설턴트)은 회차 대신 1곳 = 맞춤형 컨설팅 1건.
  const counts = kpiCounts(eligible, sessions);
  const companyIRDates = [...eligible.values()].map(c => companyIRDate(c, today, irEvents)).filter(Boolean);
  return kpiCards({ settings, diagnosis: counts.diagnosis, consulting: counts.consulting, self: counts.self, irEvents, companyIRDates, today });
}

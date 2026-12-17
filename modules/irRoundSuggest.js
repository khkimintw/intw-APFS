// 엑셀 업로드 때 IR 직행 경영체를 어느 IR 회차에 넣으면 좋을지 고르는 규칙.
// - 후보: 오늘 이후 'IR 발표' 일정(회차 번호가 있는 것), 날짜 순.
// - 가장 빠른 회차: 후보 중 첫 번째.
// - 추천 회차: IR 자료 마감(같은 회차의 'IR 자료 마감' 일정, 없으면 발표 7일 전)까지 준비할 날이
//   PREP_DAYS 이상 남았고, 이미 연결된 경영체가 정원(capacity)보다 적은 가장 빠른 회차.
//   그런 회차가 없으면 가장 빠른 회차.
export const PREP_DAYS = 7;
export const DEFAULT_CAPACITY = 10;
const DAY = 86400000;
const seoulDate = value => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(value));
const dayDiff = (from, to) => Math.round((Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / DAY);
const shortDate = date => { const [, m, d] = date.split('-'); return `${Number(m)}/${Number(d)}`; };

/** 회차 후보 목록: [{ round, date, deadline, prepDays, linked, full }] */
export function irRoundOptions(events = [], companies = [], { today = seoulDate(Date.now()), capacity = DEFAULT_CAPACITY } = {}) {
  const linked = new Map();
  for (const company of companies) if (company?.ir_round) linked.set(company.ir_round, (linked.get(company.ir_round) || 0) + 1);
  const deadlines = new Map();
  for (const event of events) if (event?.kind === 'deadline' && event.round_number && event.starts_at) deadlines.set(event.round_number, seoulDate(event.starts_at));
  const seen = new Set();
  return events
    .filter(event => event?.kind === 'presentation' && event.round_number && event.starts_at && seoulDate(event.starts_at) >= today)
    .sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at))
    .filter(event => !seen.has(event.round_number) && seen.add(event.round_number))
    .map(event => {
      const date = seoulDate(event.starts_at);
      const deadline = deadlines.get(event.round_number) || seoulDate(Date.parse(event.starts_at) - PREP_DAYS * DAY);
      const count = linked.get(event.round_number) || 0;
      return { round: event.round_number, date, deadline, prepDays: dayDiff(today, deadline), linked: count, full: count >= capacity };
    });
}

/** { options, earliest, recommended, reason } — 후보가 없으면 earliest·recommended는 null */
export function suggestIrRound(events = [], companies = [], opts = {}) {
  const options = irRoundOptions(events, companies, opts);
  const earliest = options[0] || null;
  const fit = options.find(item => item.prepDays >= PREP_DAYS && !item.full);
  const recommended = fit || earliest;
  const reason = !recommended ? '앞으로 잡힌 IR 발표 회차가 없어요. IR 일정에서 회차를 먼저 추가해 주세요.'
    : fit && fit === earliest ? `가장 빠른 회차이고, 자료 마감(${shortDate(fit.deadline)})까지 ${fit.prepDays}일 남았어요.`
    : fit ? `${earliest.round}차는 ${earliest.full ? '정원이 찼어요' : `자료 마감(${shortDate(earliest.deadline)})이 너무 가까워요`}. 준비할 시간이 있는 가장 빠른 회차예요.`
    : '준비 기간이 넉넉한 회차가 없어 가장 빠른 회차를 골랐어요.';
  return { options, earliest, recommended, reason };
}

export const roundOptionLabel = item => `${item.round}차 · ${shortDate(item.date)} 발표${item.linked ? ` · 이미 ${item.linked}곳` : ''}${item.full ? ' · 정원 참' : ''}`;

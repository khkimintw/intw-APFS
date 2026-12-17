// 컨설턴트 '컨설팅 가능한 날짜' 공용 규칙(서버·가상 화면·화면이 같이 씀). 날짜는 한국 날짜 'YYYY-MM-DD', 달은 'YYYY-MM'.
const KST = 9 * 3600000;
const pad = n => String(n).padStart(2, '0');
export const kstToday = (now = new Date()) => new Date(now.getTime() + KST).toISOString().slice(0, 10);
export const monthOf = date => String(date).slice(0, 7);
export function addMonths(month, n) { const [y, m] = month.split('-').map(Number); const d = new Date(Date.UTC(y, m - 1 + n, 1)); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`; }
export function addDays(date, n) { const d = new Date(date + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
export const weekday = date => new Date(date + 'T00:00:00Z').getUTCDay(); // 0=일
export const mondayOf = date => addDays(date, -((weekday(date) + 6) % 7));
export const WEEKDAY = ['일', '월', '화', '수', '목', '금', '토'];

/** 가장 최근의 '월요일 09:00(한국)' 시각(ISO). 이 시각 이후에 갱신했으면 이번 주 갱신 완료. */
export function lastRequestAt(now = new Date()) {
  const today = kstToday(now), monday = mondayOf(today);
  let at = Date.parse(monday + 'T09:00:00+09:00');
  if (at > now.getTime()) at -= 7 * 86400000;
  return new Date(at).toISOString();
}
/** 이번 주 갱신이 필요한가: 이번 달·다음 달 기록 중 가장 최근 갱신이 최근 월요일 9시보다 앞이면 */
export function needsUpdate(rows = [], now = new Date()) {
  const latest = rows.reduce((max, row) => (row?.updated_at && row.updated_at > max ? row.updated_at : max), '');
  return !latest || latest < lastRequestAt(now);
}
/** 달력 칸: 그 달 1일이 있는 주 월요일부터 6주(빈 칸은 null) */
export function monthGrid(month) {
  const first = month + '-01', start = mondayOf(first), cells = [];
  for (let i = 0; i < 42; i += 1) { const date = addDays(start, i); cells.push(monthOf(date) === month ? date : null); }
  while (cells.length > 35 && cells.slice(-7).every(cell => !cell)) cells.splice(-7);
  return cells;
}
export function daysInMonth(month) { const out = []; for (let d = month + '-01'; monthOf(d) === month; d = addDays(d, 1)) out.push(d); return out; }
export const weekdaysOf = month => daysInMonth(month).filter(date => weekday(date) !== 0 && weekday(date) !== 6);

/** 저장 값 정리: 그 달 날짜만, 중복 없이, 정렬 */
export function cleanAvailability(body = {}) {
  const month = String(body.month || '');
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw Error('달을 확인해 주세요.');
  const days = [...new Set((Array.isArray(body.days) ? body.days : []).map(String).filter(day => /^\d{4}-\d{2}-\d{2}$/.test(day) && monthOf(day) === month && !Number.isNaN(Date.parse(day + 'T00:00:00Z')) && addDays(day, 0) === day))].sort();
  const note = String(body.note ?? '').trim().slice(0, 200) || null;
  return { month, days, note, consultant_id: body.consultant_id || null };
}
/** rows → Map(consultantId → Set(날짜)), Map(consultantId → 최근 갱신) */
export function indexAvailability(rows = []) {
  const days = new Map(), updated = new Map(), notes = new Map();
  for (const row of rows || []) {
    if (!row?.consultant_id) continue;
    if (!days.has(row.consultant_id)) days.set(row.consultant_id, new Set());
    for (const day of row.days || []) days.get(row.consultant_id).add(String(day).slice(0, 10));
    if (row.updated_at && (!updated.get(row.consultant_id) || row.updated_at > updated.get(row.consultant_id))) updated.set(row.consultant_id, row.updated_at);
    if (row.note) notes.set(row.consultant_id + ':' + row.month, row.note);
  }
  return { days, updated, notes };
}
/** '월·수·금' 같은 짧은 글: 주어진 날짜들 중 가능한 날 */
export function shortDays(set, dates) { const hit = dates.filter(date => set?.has(date)); return hit.length ? hit.map(date => WEEKDAY[weekday(date)]).join('·') : ''; }

// 화면에 보이는 날짜·시각은 모두 이 파일을 거친다. 서울 시각, 초 없이 "2026-12-31 14:00".
export const SEOUL_TZ = 'Asia/Seoul';
const EMPTY = '';

const partsFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: SEOUL_TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

function parts(value) {
  if (value === null || value === undefined || value === '') return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const p = Object.fromEntries(partsFormatter.formatToParts(date).map(({ type, value: v }) => [type, v]));
  return { y: p.year, m: p.month, d: p.day, h: p.hour === '24' ? '00' : p.hour, min: p.minute };
}

/** "2026-12-31 14:00" (서울 시각). 값이 없거나 잘못되면 fallback. */
export function formatDateTime(value, fallback = EMPTY) {
  const p = parts(value);
  return p ? `${p.y}-${p.m}-${p.d} ${p.h}:${p.min}` : fallback;
}

/** "2026-12-31" (서울 날짜). "YYYY-MM-DD" 문자열은 그대로 둔다. */
export function formatDate(value, fallback = EMPTY) {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const p = parts(value);
  return p ? `${p.y}-${p.m}-${p.d}` : fallback;
}

/** "14:00" (서울 시각). */
export function formatTime(value, fallback = EMPTY) {
  const p = parts(value);
  return p ? `${p.h}:${p.min}` : fallback;
}

/** 통화 메모 한 줄: "[2026-12-31 14:00 통화] 내용". 기존 메모 위에 붙인다. */
export function prependCallMemo(notes, text, now = new Date(), max = 4000) {
  const line = String(text || '').trim();
  if (!line) return String(notes || '');
  const entry = `[${formatDateTime(now)} 통화] ${line}`;
  const rest = String(notes || '').trim();
  return (rest ? `${entry}\n${rest}` : entry).slice(0, max);
}

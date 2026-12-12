// 접수일 표기 통일(QA 2026-12-11): 날짜로 읽히는 값은 YYYY-MM-DD로 바꾸고,
// "12월 1주차"처럼 날짜가 아닌 값은 그대로 둔다(접수 주차를 쓰는 사업 연도가 있다).
const pad = n => String(n).padStart(2, '0');

function valid(y, m, d) {
  if (!(y >= 1990 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCMonth() !== m - 1) return null; // 2/30 같은 없는 날짜
  return `${y}-${pad(m)}-${pad(d)}`;
}

/** 날짜로 읽히면 'YYYY-MM-DD', 아니면 원래 값(앞뒤 공백만 정리). 빈 값은 ''.
 *  연도 없는 '1/12'·'1월 12일'은 defaultYear(보통 사업 연도)가 있을 때만 날짜로 바꾼다. */
export function normalizeIntakeDate(value, defaultYear) {
  if (value == null) return '';
  if (value instanceof Date && !Number.isNaN(value.getTime())) return valid(value.getFullYear(), value.getMonth() + 1, value.getDate()) || '';
  const s = String(value).trim();
  if (!s) return '';
  let m;
  // 20261201
  if ((m = /^(\d{4})(\d{2})(\d{2})$/.exec(s))) return valid(+m[1], +m[2], +m[3]) || s;
  // 2026-12-01, 2026.12.01, 2026/12/1, 2026. 12. 1.  (뒤에 시간이 붙어도 날짜만)
  if ((m = /^(\d{4})\s*[-./]\s*(\d{1,2})\s*[-./]\s*(\d{1,2})\.?(?:[\sT].*)?$/.exec(s))) return valid(+m[1], +m[2], +m[3]) || s;
  // 2026년 12월 1일
  if ((m = /^(\d{4})\s*년\s*(\d{1,2})\s*월\s*(\d{1,2})\s*일$/.exec(s))) return valid(+m[1], +m[2], +m[3]) || s;
  // 엑셀 미국식 12/1/26, 12/1/2026
  if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(s))) {
    const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    return valid(y, +m[1], +m[2]) || s;
  }
  // 연도 없는 1/12, 1.12, 1월 12일 → 사업 연도 기준(대시보드 intakeDate와 같은 규칙)
  const year = Number(defaultYear);
  if (Number.isInteger(year) && (m = /^(\d{1,2})\s*[./월]\s*(\d{1,2})\s*일?$/.exec(s))) return valid(year, +m[1], +m[2]) || s;
  // 엑셀 날짜 일련번호(예: 46357 = 2026-12-01)
  if ((m = /^(\d{5})$/.exec(s))) {
    const serial = Number(m[1]);
    if (serial > 32874 && serial < 73051) { // 1990~2100
      const date = new Date(Date.UTC(1899, 11, 30) + serial * 86400000);
      return valid(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate()) || s;
    }
  }
  return s;
}

/** 정렬 키: 날짜면 YYYY-MM-DD(문자열 비교 = 날짜 비교), 아니면 원래 값. */
export const intakeSortKey = (value, defaultYear) => normalizeIntakeDate(value, defaultYear);
/** 경영체 한 건의 접수일 표시값. */
export const companyIntake = company => normalizeIntakeDate(company?.intake_date, company?.program_year);

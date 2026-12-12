// 경영체 정보 수정 패널의 선택 목록. 기존 값이 목록 밖이어도 지우지 않도록 맨 앞에 남긴다.
function withCurrent(options, current) {
  const value = String(current ?? '').trim();
  return value && !options.includes(value) ? [value, ...options] : options;
}

/** 연도 목록(최근 연도부터). */
export function yearOptions(current, { from = 1950, to = new Date().getFullYear() } = {}) {
  const years = [];
  for (let year = to; year >= from; year -= 1) years.push(String(year));
  return withCurrent(years, current);
}

/** 진행연도: 2020년부터 내년까지. */
export function programYearOptions(current, now = new Date()) {
  return yearOptions(current, { from: 2020, to: now.getFullYear() + 1 });
}

export const GENDER_OPTIONS = ['남', '여'];
export function genderOptions(current) { return withCurrent(GENDER_OPTIONS, current); }

/** 테마: 등록된 경영체에서 쓰는 값을 가나다순으로. */
export function themeOptions(companies = [], current) {
  const themes = [...new Set(companies.map(company => String(company?.theme || '').trim()).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, 'ko'));
  return withCurrent(themes, current);
}

/** 정보 수정 패널의 묶음. 화면과 테스트가 같은 목록을 본다. */
export const EDIT_GROUPS = [
  ['basic', '기본 정보'],
  ['contacts', '연락처'],
  ['progress', '진행 상태'],
  ['notes', '특이사항·메모'],
];

import { parseFoundedYear } from './companyImport.js';

// 경영체 분류(대구분·소구분)와 창업 연혁 구간.
// - 대구분·소구분: 기본 분류표 + DB에 이미 쓰인 값(같은 표기는 하나로)을 고를 수 있게 하고, 사업 내용 낱말로 추천한다.
// - 창업 연혁: 직접 고른 값(startup_stage)이 있으면 그 값, 없으면 설립연도로 자동 계산.

export const STARTUP_STAGES = ['1~3년 미만', '4~7년 이내', '7년 이상'];

// 기본 분류표. 소구분마다 대구분과 추천 낱말을 둔다(낱말은 소문자·띄어쓰기 없이 비교).
export const CATEGORY_TREE = [
  { major: '농식품 일반', minors: [
    { name: '테크/스마트팜', words: ['스마트팜', '수경', '온실', '센서', 'iot', '드론', '자동화', '로봇', '재배'] },
    { name: 'AI 기반 농식품 생산·유통', words: ['ai', '인공지능', '데이터', '플랫폼', '예측', 'saas', '빅데이터'] },
    { name: '푸드 테크', words: ['푸드테크', '대체', '밀키트', 'hmr', '간편식', '배양', '단백질', '업사이클'] },
    { name: '가공식품', words: ['가공', '제과', '디저트', '음료', '스낵', '곶감', '건조', '진액', '즙', '잼', '빵', '베이커리'] },
    { name: '전통식품·주류', words: ['장류', '발효', '전통', '와인', '막걸리', '양조', '주류', '전통주', '김치', '녹차', '차류'] },
    { name: '유통·플랫폼', words: ['유통', '직송', '구독', '이커머스', '쇼핑', '판매', '꾸러미', '로컬푸드', '납품'] },
    { name: '과수·원예', words: ['사과', '딸기', '감귤', '과수', '복분자', '포도', '화훼', '원예', '채소', '버섯'] },
    { name: '임산물', words: ['산나물', '임산', '버섯', '산채', '목재', '밤농장', '잣나무'] },
  ] },
  { major: '축산', minors: [{ name: '축산업', words: ['한우', '축산', '양돈', '양계', '사료', '낙농', '우유', '계란', '육가공', '양봉', '벌꿀', '꿀'] }] },
  { major: '수산', minors: [{ name: '수산·양식', words: ['수산', '양식', '어업', '굴양식', '전복', '김양식', '활어', '해조', '수질'] }] },
  { major: '그린바이오', minors: [{ name: '바이오·소재', words: ['바이오', '미생물', '비료', '기능성', '건강기능', '추출', '소재', '사포닌', '인삼', '프로폴리스'] }] },
];

const clean = value => String(value ?? '').replace(/\s+/g, ' ').trim();
const key = value => clean(String(value ?? '').normalize('NFKC')).toLowerCase().replace(/[\s·/,.-]/g, '');
// 영문 낱말(ai·iot·saas·hmr)은 앞뒤가 영문·숫자가 아닐 때만 맞은 것으로 본다(daily·pilot 안의 ai·iot 오인 방지).
const ASCII_WORD = /^[a-z0-9]+$/;
const asciiHit = (spaced, word) => new RegExp(`(?<![a-z0-9])${word}(?![a-z0-9])`).test(spaced);

/** 경영체의 분류(저장값, 없으면 예전 엑셀 원본) */
export function companyCategory(company) {
  return {
    major: clean(company?.category_major) || clean(company?.source_payload?.['대구분']),
    minor: clean(company?.category_minor) || clean(company?.source_payload?.['소구분']),
  };
}

/** 고를 수 있는 값: 기본 분류표 + 다른 경영체에 이미 쓰인 값. { majors: [], minorsOf(major) } */
export function categoryOptions(companies = []) {
  const majors = new Map(CATEGORY_TREE.map(item => [key(item.major), item.major]));
  const minors = new Map(); // minorKey → { name, major }
  for (const item of CATEGORY_TREE) for (const minor of item.minors) minors.set(key(minor.name), { name: minor.name, major: item.major });
  for (const company of Array.isArray(companies) ? companies : []) {
    const { major, minor } = companyCategory(company);
    if (major && !majors.has(key(major))) majors.set(key(major), major);
    if (minor && !minors.has(key(minor))) minors.set(key(minor), { name: minor, major: major || '' });
  }
  const majorList = [...majors.values()];
  const minorList = [...minors.values()];
  return {
    majors: majorList,
    minorsOf: major => {
      const own = minorList.filter(item => key(item.major) === key(major)).map(item => item.name);
      return own.length ? [...own, ...minorList.filter(item => key(item.major) !== key(major)).map(item => item.name)] : minorList.map(item => item.name);
    },
  };
}

/** 사업 내용·이름·테마 낱말로 분류 추천. 맞는 게 없으면 null. { major, minor, words: [맞은 낱말] } */
export function suggestCategory(company) {
  const joined = [company?.business_name, company?.business_summary, company?.theme, company?.source_payload?.['사업내용(주요제품 등)'], company?.source_payload?.['개념']].filter(Boolean).join(' ');
  const text = key(joined);
  if (!text) return null;
  const spaced = clean(String(joined).normalize('NFKC')).toLowerCase();
  let best = null;
  for (const item of CATEGORY_TREE) for (const minor of item.minors) {
    const hits = minor.words.filter(word => (ASCII_WORD.test(word) ? asciiHit(spaced, word) : text.includes(key(word))));
    if (hits.length && (!best || hits.length > best.words.length)) best = { major: item.major, minor: minor.name, words: hits };
  }
  return best;
}

/** 설립연도로 계산한 창업 연혁 구간(업력 3년 미만 / 3~7년 / 7년 넘음). 연도를 모르면 '' */
export function autoStartupStage(foundedYear, now = new Date()) {
  // 엑셀 업로드와 같은 규칙으로 읽는다(' 2021'·'２０２１'·'2021.03.15'·'21년'·엑셀 일련번호). 미래·1900년 전은 ''
  const year = parseFoundedYear(foundedYear, now);
  if (!year) return '';
  const age = now.getFullYear() - year;
  if (age < 0) return '';
  return age < 3 ? STARTUP_STAGES[0] : age <= 7 ? STARTUP_STAGES[1] : STARTUP_STAGES[2];
}

/** { stage, auto: 자동 계산 여부 } */
export function startupStage(company, now = new Date()) {
  const chosen = STARTUP_STAGES.find(stage => key(stage) === key(company?.startup_stage));
  if (chosen) return { stage: chosen, auto: false };
  return { stage: autoStartupStage(company?.founded_year, now), auto: true };
}

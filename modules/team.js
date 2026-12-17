// 컨설턴트 팀(헤드·소속)과 경영체 배정(기업진단·맞춤형) 화면 계산.
export const KINDS = [['diagnosis', '기업진단'], ['custom', '맞춤형 컨설팅']];
export const KIND_LABEL = Object.fromEntries(KINDS);
export const KIND_SHORT = { diagnosis: '진단', custom: '맞춤' };

export const isCompanyConsultant = item => item?.source === 'company';
export const COMPANY_LABEL = '경영체 지정';
// 헤드별 팀: [{ head, members: [헤드 본인 포함] }], 어느 팀에도 없는 사람은 '팀 미정'으로,
// 경영체가 직접 지정한 단독 컨설턴트는 맨 끝 { solo: true } 묶음으로.
export function groupTeams(consultants = []) {
  const all = consultants.filter(item => item.active !== false);
  const solo = all.filter(isCompanyConsultant).sort((a, b) => a.name.localeCompare(b.name, 'ko'));
  const active = all.filter(item => !isCompanyConsultant(item));
  const heads = active.filter(item => item.is_head).sort((a, b) => a.name.localeCompare(b.name, 'ko'));
  const teams = heads.map(head => ({ head, members: [head, ...active.filter(item => item.head_id === head.id && item.id !== head.id).sort((a, b) => a.name.localeCompare(b.name, 'ko'))] }));
  const placed = new Set(teams.flatMap(team => team.members.map(item => item.id)));
  const loose = active.filter(item => !placed.has(item.id)).sort((a, b) => a.name.localeCompare(b.name, 'ko'));
  if (loose.length) teams.push({ head: null, members: loose });
  if (solo.length) teams.push({ head: null, solo: true, members: solo });
  return teams;
}

// 경영체별 배정 { companyId: { diagnosis: [consultantId], custom: [...] } } 와 컨설턴트별 배정 목록
export function indexAssignments(assignments = []) {
  const byCompany = new Map(), byConsultant = new Map();
  for (const row of assignments) {
    if (!byCompany.has(row.company_id)) byCompany.set(row.company_id, { diagnosis: [], custom: [] });
    byCompany.get(row.company_id)[row.kind]?.push(row.consultant_id);
    if (!byConsultant.has(row.consultant_id)) byConsultant.set(row.consultant_id, []);
    byConsultant.get(row.consultant_id).push(row);
  }
  return { byCompany, byConsultant };
}

// 배정이 필요한데 아무도 없는 경영체: 포기·IR 직행·원본에 '없음'으로 적힌 곳·자체 컨설턴트는 빼고 센다.
export function needsAssignment(company, assigned) {
  if (!company || company.status === '포기' || company.ir_direct || company.status === 'IR 직행') return false;
  if (company.assign_excluded_at) return false; // 관리자가 '미배정에서 빼기'로 뺀 곳
  if (company.self_consultant === true) return false; // 경영체에서 컨설턴트 구함: 배정 대상 아님
  if (assigned && (assigned.diagnosis.length || assigned.custom.length)) return false;
  return String(company.diagnosis_consultant || '').trim() !== '없음';
}

// 한글 이름 → 로그인 아이디 제안(국어의 로마자 표기 간단 규칙). 예: 홍길동 → gdhong, 박상일 → sipark
const INITIAL = ['g', 'kk', 'n', 'd', 'tt', 'r', 'm', 'b', 'pp', 's', 'ss', '', 'j', 'jj', 'ch', 'k', 't', 'p', 'h'];
const MEDIAL = ['a', 'ae', 'ya', 'yae', 'eo', 'e', 'yeo', 'ye', 'o', 'wa', 'wae', 'oe', 'yo', 'u', 'wo', 'we', 'wi', 'yu', 'eu', 'ui', 'i'];
const FINAL = ['', 'k', 'k', 'k', 'n', 'n', 'n', 't', 'l', 'k', 'm', 'l', 'l', 'l', 'p', 'l', 'm', 'p', 'p', 't', 't', 'ng', 't', 't', 'k', 't', 'p', 't'];
const SURNAME = { 이: 'lee', 박: 'park', 김: 'kim', 최: 'choi', 정: 'jung', 조: 'cho', 강: 'kang', 윤: 'yoon', 장: 'jang', 임: 'lim', 한: 'han', 오: 'oh', 서: 'seo', 신: 'shin', 권: 'kwon', 황: 'hwang', 안: 'ahn', 송: 'song', 류: 'ryu', 유: 'yoo', 홍: 'hong', 전: 'jeon', 고: 'ko', 문: 'moon', 양: 'yang', 손: 'son', 배: 'bae', 백: 'baek', 허: 'heo', 남: 'nam', 구: 'koo', 노: 'noh', 하: 'ha', 곽: 'kwak', 성: 'sung', 차: 'cha', 주: 'joo', 우: 'woo', 민: 'min', 진: 'jin', 나: 'na', 지: 'ji', 엄: 'eom', 변: 'byun', 채: 'chae', 원: 'won', 방: 'bang', 천: 'cheon', 공: 'kong', 현: 'hyun', 함: 'ham', 염: 'yeom', 여: 'yeo', 추: 'choo', 도: 'do', 소: 'so', 석: 'seok', 선: 'sun', 설: 'seol', 마: 'ma', 길: 'gil', 연: 'yeon', 위: 'wi', 표: 'pyo', 명: 'myung', 기: 'ki', 반: 'ban', 라: 'ra', 왕: 'wang', 금: 'keum', 옥: 'ok', 육: 'yuk', 인: 'in', 맹: 'maeng', 제: 'je', 모: 'mo', 탁: 'tak', 국: 'kook', 어: 'eo', 은: 'eun', 편: 'pyeon', 용: 'yong', 예: 'ye', 경: 'kyung', 봉: 'bong', 사: 'sa', 부: 'boo', 가: 'ga', 복: 'bok', 태: 'tae', 목: 'mok', 형: 'hyung', 피: 'pi', 두: 'doo', 감: 'gam', 음: 'eum', 빈: 'bin', 동: 'dong', 온: 'on', 호: 'ho', 범: 'beom', 좌: 'jwa', 팽: 'paeng', 승: 'seung', 간: 'gan', 상: 'sang', 시: 'si', 갈: 'gal', 단: 'dan', 견: 'gyeon' };
function syllable(ch) {
  const code = ch.charCodeAt(0) - 0xac00;
  if (code < 0 || code > 11171) return /[a-z0-9]/i.test(ch) ? ch.toLowerCase() : '';
  return INITIAL[Math.floor(code / 588)] + MEDIAL[Math.floor((code % 588) / 28)] + FINAL[code % 28];
}
export function suggestUsername(name = '') {
  const chars = [...String(name).replace(/\s+/g, '')];
  if (!chars.length) return '';
  // 이름 글자 첫소리 + 성. 예: 홍길동 → gdhong, 이인호 → ihlee
  const surname = SURNAME[chars[0]] || syllable(chars[0]);
  const initials = chars.slice(1).map(ch => syllable(ch).slice(0, 1)).join('');
  return (initials + surname).toLowerCase().replace(/[^a-z0-9._-]/g, '').slice(0, 30);
}
export const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{2,29}$/;
// 로그인 칸: '@'가 없으면 아이디로 보고 내부 로그인 주소로 바꾼다.
export const LOGIN_DOMAIN = 'id.apfs.local';
export const loginEmail = value => { const text = String(value || '').trim(); return text.includes('@') ? text : `${text.toLowerCase()}@${LOGIN_DOMAIN}`; };

// 경영체에 붙은 배정 → 화면 문구. 예: '진단 이형제 · 맞춤 박상일', 같으면 '이형제 (진단·맞춤)'
export function assignmentNames(company) {
  const a = company?.assignments; if (!a) return null;
  const d = a.diagnosis.map(item => item.name), c = a.custom.map(item => item.name);
  return { diagnosis: d, custom: c, any: d.length + c.length > 0 };
}
export function consultantText(company, fallback = '') {
  const names = assignmentNames(company);
  if (!names) return fallback;
  if (!names.any) return fallback || '미배정';
  const mark = item => item.company ? `${item.name}(${COMPANY_LABEL})` : item.name;
  const d = company.assignments.diagnosis.map(mark).join('·'), c = company.assignments.custom.map(mark).join('·');
  if (d && d === c) return `${d} (진단·맞춤)`;
  return [d && `진단 ${d}`, c && `맞춤 ${c}`].filter(Boolean).join(' · ');
}

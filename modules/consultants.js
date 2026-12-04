// 컨설턴트 명단 규칙. 서버(API)·화면·가상 미리보기가 같은 규칙을 쓰도록 순수 함수로 둔다.

export const CONSULTANT_FIELDS = ['name', 'email', 'phone', 'team', 'region', 'expertise', 'capacity', 'memo', 'active', 'profile_id'];
export const DEFAULT_CAPACITY = 10;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class RosterError extends Error {
  constructor(message) { super(message); this.name = 'RosterError'; }
}

function text(value, max, label) {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string' || /\u0000/.test(value)) throw new RosterError(`${label}을(를) 확인해 주세요.`);
  const trimmed = value.trim();
  if (trimmed.length > max) throw new RosterError(`${label}은(는) ${max}자까지 쓸 수 있어요.`);
  return trimmed || null;
}

/** 쉼표·슬래시·세미콜론·줄바꿈으로 나눈 태그 목록. 중복은 한 번만, 빈 값은 버린다. */
export function splitTags(value, { max = 20, length = 30 } = {}) {
  const parts = Array.isArray(value) ? value : String(value ?? '').split(/[,;/、\n]/);
  const out = [];
  for (const part of parts) {
    const tag = String(part ?? '').trim();
    if (!tag) continue;
    if (tag.length > length) throw new RosterError(`'${tag.slice(0, 12)}…'은(는) ${length}자까지 쓸 수 있어요.`);
    if (!out.includes(tag)) out.push(tag);
  }
  if (out.length > max) throw new RosterError(`태그는 ${max}개까지 넣을 수 있어요.`);
  return out;
}

export function normalizeEmail(value) {
  const email = text(value, 240, '이메일');
  if (!email) return null;
  const lower = email.toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(lower)) throw new RosterError('이메일 형식이 맞지 않아요.');
  return lower;
}

/**
 * 명단 한 줄의 입력을 저장 형태로 바꾼다. create면 이름이 필수이고, 아니면 들어온 칸만 돌려준다.
 * 모르는 칸이 있으면 거절한다(서버가 임의 열을 쓰지 못하게).
 */
export function consultantPayload(input, { create = false, pseudo = false } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new RosterError('입력을 확인해 주세요.');
  const unknown = Object.keys(input).filter(key => !CONSULTANT_FIELDS.includes(key));
  if (unknown.length) throw new RosterError('허용되지 않은 항목이 있어요.');
  const out = {};
  if ('name' in input || create) {
    const name = text(input.name, 60, '이름');
    if (!name) throw new RosterError('이름을 입력해 주세요.');
    out.name = name;
  }
  if ('email' in input) out.email = normalizeEmail(input.email);
  if ('phone' in input) out.phone = text(input.phone, 40, '연락처');
  if ('team' in input) out.team = text(input.team, 40, '팀');
  if ('region' in input) out.region = splitTags(input.region);
  if ('expertise' in input) out.expertise = splitTags(input.expertise);
  if ('capacity' in input) {
    const raw = input.capacity;
    const n = raw === '' || raw === null || raw === undefined ? DEFAULT_CAPACITY : Number(raw);
    if (!Number.isInteger(n) || n < 1 || n > 200) throw new RosterError('정원은 1~200 사이의 숫자로 넣어 주세요.');
    out.capacity = n;
  }
  if ('memo' in input) out.memo = text(input.memo, 500, '메모');
  if ('active' in input) {
    if (typeof input.active !== 'boolean') throw new RosterError('사용 여부를 확인해 주세요.');
    out.active = input.active;
  }
  if ('profile_id' in input) {
    const id = input.profile_id;
    if (id === null || id === '') out.profile_id = null;
    else if (typeof id === 'string' && (UUID.test(id) || (pseudo && /^p-[a-z0-9-]+$/.test(id)))) out.profile_id = id;
    else throw new RosterError('연결할 계정을 확인해 주세요.');
  }
  if (!Object.keys(out).length) throw new RosterError('바꿀 내용이 없어요.');
  return out;
}

// 붙여넣기·엑셀 열 이름(머리글) → 필드
const HEADER_ALIASES = {
  name: ['이름', '성명', '컨설턴트', '담당자'],
  email: ['이메일', '메일', 'email', 'e-mail'],
  phone: ['연락처', '전화', '전화번호', '휴대폰', '핸드폰'],
  team: ['팀', '소속', '부서'],
  region: ['지역', '담당지역', '시도', '시·도'],
  expertise: ['전문분야', '전문', '분야', '업종'],
  capacity: ['정원', '담당수', '최대', '최대담당'],
  memo: ['메모', '비고'],
};
const DEFAULT_ORDER = ['name', 'email', 'phone', 'team', 'region', 'expertise', 'capacity'];

function headerField(cell) {
  const key = String(cell || '').replace(/\s/g, '').toLowerCase();
  return Object.entries(HEADER_ALIASES).find(([, names]) => names.some(name => name.replace(/\s/g, '').toLowerCase() === key))?.[0] || null;
}

/** 엑셀에서 복사한 탭 구분(또는 쉼표 구분) 글자를 명단 행으로 바꾼다. 머리글 줄이 있으면 열 순서를 따른다. */
export function parseRosterText(raw) {
  const lines = String(raw || '').split(/\r?\n/).map(line => line.trimEnd()).filter(line => line.trim());
  if (!lines.length) return { rows: [], errors: [] };
  const split = line => (line.includes('\t') ? line.split('\t') : line.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/)).map(cell => cell.trim().replace(/^"(.*)"$/, '$1'));
  let fields = DEFAULT_ORDER;
  let body = lines;
  const first = split(lines[0]);
  const mapped = first.map(headerField);
  if (mapped.filter(Boolean).length >= 2 && mapped.includes('name')) { fields = mapped; body = lines.slice(1); }
  const rows = [], errors = [];
  body.forEach((line, index) => {
    const cells = split(line);
    const input = {};
    fields.forEach((field, i) => { if (field && cells[i] !== undefined && cells[i] !== '') input[field] = cells[i]; });
    try {
      if (!input.name) throw new RosterError('이름이 비어 있어요.');
      rows.push(consultantPayload(input, { create: true }));
    } catch (error) {
      if (!(error instanceof RosterError)) throw error;
      errors.push({ line: index + 1 + (body === lines ? 0 : 1), message: error.message, text: line.slice(0, 40) });
    }
  });
  return { rows, errors };
}

/** 붙여넣은 행 중 같은 이메일이 이미 있거나 서로 겹치는 행을 가려낸다. */
export function splitNewRows(rows, existing) {
  const seen = new Set((existing || []).map(item => String(item.email || '').toLowerCase()).filter(Boolean));
  const fresh = [], duplicate = [];
  for (const row of rows) {
    const email = row.email ? row.email.toLowerCase() : '';
    if (email && seen.has(email)) { duplicate.push(row); continue; }
    if (email) seen.add(email);
    fresh.push(row);
  }
  return { fresh, duplicate };
}

/** 회사들에서 컨설턴트별 담당 수(포기·완료 제외)를 센다. */
export function workloadByConsultant(companies) {
  const load = {};
  for (const company of companies || []) {
    const id = company.consultant_id;
    if (!id || company.status === '포기' || /완료/.test(company.status || '')) continue;
    load[id] = (load[id] || 0) + 1;
  }
  return load;
}

export function totalAssigned(companies) {
  const total = {};
  for (const company of companies || []) if (company.consultant_id) total[company.consultant_id] = (total[company.consultant_id] || 0) + 1;
  return total;
}

export const consultantLabel = item => item ? [item.team, item.name].filter(Boolean).join(' · ') : '';

/** 명단 행을 기존 화면(담당 선택·표시)이 쓰는 사람 모양으로 바꾼다. id는 명단 id다. 담당 수는 경영체 목록에서 센다. */
export function rosterAsPerson(row, load = {}, total = {}) {
  return {
    id: row.id, name: row.name, display_name: row.name, department: row.team, email: row.email, role: 'user', user_kind: 'consultant',
    approved: true, active: row.active !== false, region: row.region || [], expertise: row.expertise || [], capacity: row.capacity || DEFAULT_CAPACITY,
    profile_id: row.profile_id || null, account: row.account || null, load: load[row.id] || 0, total: total[row.id] || 0, roster: row,
  };
}

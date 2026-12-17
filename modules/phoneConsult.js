// 유선상담(초기 전화 진단) 화면 계산과 '경영체에서 컨설턴트 구함'(자체 컨설턴트) 판단.
// 엑셀 업로드 뒤 비어 있는 칸을 전화하면서 채우고, 완료 표시·이력을 남긴다.

export const DIAGNOSIS_NEED_OPTIONS = ['필요', '불필요', '미정'];
// 유선상담 때 확인하는 항목. private: company_admin_private 열(관리자 전용 연락처·주소).
export const GENDER_OPTIONS = ['남', '여'];
export const PHONE_FIELDS = Object.freeze([
  { key: 'intween_notes', label: '유선상담 메모 (초기 사전 진단)', private: true, type: 'textarea', wide: true, rows: 4, optional: true,
    placeholder: '예: 7/23 IR 참여 가능, 7/15 일정 가능, 이동시간 고려해 앞순서 배치 요청, 동시 진행 경영체 등' },
  { key: 'representative_name', label: '대표 이름', private: true },
  { key: 'representative_phone', label: '대표 연락처', private: true, type: 'tel' },
  { key: 'representative_email', label: '대표 이메일', private: true, type: 'email' },
  { key: 'representative_birth_year', label: '대표 생년', private: true, type: 'year', optional: true },
  { key: 'representative_gender', label: '대표 성별', private: true, type: 'select', options: GENDER_OPTIONS, optional: true },
  { key: 'contact_name', label: '담당자 이름·직책', private: true, optional: true },
  { key: 'category_major', label: '대구분', type: 'category-major', optional: true },
  { key: 'category_minor', label: '소구분', type: 'category-minor', optional: true },
  { key: 'startup_stage', label: '창업 연혁', type: 'stage', optional: true, wide: true },
  { key: 'business_registration_number', label: '사업자등록번호' },
  { key: 'address', label: '주소', private: true, wide: true },
  { key: 'theme', label: '테마' },
  { key: 'revenue', label: '매출' },
  { key: 'ir_hope_period', label: 'IR 희망 시기' },
  { key: 'diagnosis_need', label: '기업진단 필요 여부', type: 'select', options: DIAGNOSIS_NEED_OPTIONS },
  { key: 'business_summary', label: '개념 (사업 내용·주요 제품)', type: 'textarea', wide: true },
  { key: 'notes', label: '비고·특이사항', private: true, type: 'textarea', wide: true, optional: true },
]);
// 예전 엑셀에서 온 메모(원본 항목)를 이 칸의 처음 값으로 쓴다. 저장하면 해당 칸으로 옮겨진다.
const LEGACY_KEYS = { intween_notes: ['초기 사전 진단(유선 상담)', '초기 사전 진단', '유선상담', '유선 상담', '인트윈 확인사항', '인트윈 확인 사항'], notes: ['비고', '특이사항', '특이 사항'], category_major: ['대구분'], category_minor: ['소구분'], business_summary: ['개념', '사업내용(주요제품 등)'] };
export function legacyValue(company, key) {
  for (const label of LEGACY_KEYS[key] || []) { const value = String(company?.source_payload?.[label] ?? '').replace(key.startsWith('category') ? /\s+/g : /$^/, ' ').trim(); if (value) return value; }
  return '';
}
/** 화면에 보일 값: 저장된 값, 없으면 예전 엑셀 원본 값 */
export const fieldValue = (company, key) => (isBlankValue(company?.[key]) ? legacyValue(company, key) : company[key]);
export const PHONE_FIELD_LABEL = Object.freeze(Object.fromEntries(PHONE_FIELDS.map(item => [item.key, item.label])));
// 'toString'·'__proto__' 같은 상속 이름을 항목으로 오인하지 않게 자기 속성만 본다.
const isPhoneField = key => typeof key === 'string' && Object.hasOwn(PHONE_FIELD_LABEL, key);

export const isBlankValue = value => value == null || String(value).trim() === '';
// 연락처는 끝 네 자리만 보이게 가려서 온다(***-****-5678). 값은 있으나 화면에서 고칠 수 없는 상태.
export const isMaskedValue = value => /\*/.test(String(value ?? ''));
// 가려서 오는 칸은 연락처(tel)뿐이다. 메모·비고에 쓴 '*'는 가림이 아니므로 그대로 보여 주고 지울 수도 있어야 한다.
const maskedField = (item, value) => item.type === 'tel' && isMaskedValue(value);

/** 비어 있는 항목 key 목록 */
export function blankFieldKeys(company) {
  return PHONE_FIELDS.filter(item => !item.optional && isBlankValue(fieldValue(company, item.key))).map(item => item.key);
}

/** 입력 칸 초깃값. 가려진 연락처는 빈 칸으로 두고(새로 입력하면 바뀐다) placeholder로 보여 준다. */
export function phoneDraft(company) {
  return Object.fromEntries(PHONE_FIELDS.map(item => {
    const value = fieldValue(company, item.key);
    return [item.key, isBlankValue(value) || maskedField(item, value) ? '' : String(value)];
  }));
}

/** 바뀐 항목만 PATCH 본문으로. 가려진 연락처 칸을 비워 두면 그대로 둔다. 지운 칸은 null. */
export function phoneChanges(company, draft) {
  const out = {};
  for (const item of PHONE_FIELDS) {
    if (!(item.key in (draft || {}))) continue;
    const before = fieldValue(company, item.key);
    const next = String(draft[item.key] ?? '').trim();
    if (maskedField(item, before) && !next) continue;
    const previous = isBlankValue(before) ? '' : String(before).trim();
    if (next === previous) continue;
    out[item.key] = next === '' ? null : next;
  }
  return out;
}

/** 이번에 새로 채운 빈칸(전에는 비어 있었고 지금은 값이 있는 항목) */
export function filledFieldKeys(company, changes) {
  return Object.keys(changes || {}).filter(key => isPhoneField(key) && isBlankValue(fieldValue(company, key)) && !isBlankValue(changes[key]));
}

// 예전 엑셀의 '초기 사전 진단(유선 상담)' 칸에 완료로 적힌 경우도 완료로 본다.
export function legacyPhoneLogged(company) {
  const value = String(company?.source_payload?.['초기 사전 진단(유선 상담)'] || '').normalize('NFKC').trim();
  return Boolean(value && !/^(?:no|false|n|0|미완료|미완|미진행|미실시|미확인|미정|예정|부재|부재중|대기|없음|x|×|✕|-|–|—)$/i.test(value));
}

/** 유선상담 상태: { done, at, legacy } */
export function phoneConsultState(company) {
  if (company?.phone_consult_done_at) return { done: true, at: company.phone_consult_done_at, legacy: false };
  if (legacyPhoneLogged(company)) return { done: true, at: null, legacy: true };
  return { done: false, at: null, legacy: false };
}
export const phoneConsultDone = company => phoneConsultState(company).done;

/** 경영체가 직접 컨설턴트를 구한 곳: 배정·일정 조율·컨설턴트 정산 대상이 아니다(KPI에는 1건씩 센다). */
export const isSelfConsultant = company => company?.self_consultant === true;

/** IR 직행(컨설팅 없이 바로 IR): 배정 대상이 아니다. */
export const isIrDirect = company => company?.ir_direct === true || company?.status === 'IR 직행';
/** 관리자가 '미배정에서 빼기'로 뺀 경영체 */
export const isAssignExcluded = company => !!company?.assign_excluded_at;
/**
 * 배정 관리에서 '미배정'으로 셀 경영체(모든 화면·서버·가상 화면이 이 한 규칙을 쓴다):
 * 담당 없음 · 포기 아님 · 자체 컨설턴트 아님 · IR 직행 아님 · 관리자가 빼지 않음 · 숨긴 경영체 아님
 */
export const awaitingConsultant = company => !!company && !company.consultant_id && company.status !== '포기' && !isSelfConsultant(company) && !isIrDirect(company) && !isAssignExcluded(company) && !company.archived_at;

/** 담당이 없을 때 보여 줄 말: 미배정이 아닌 이유가 있으면 그 이유(IR 직행·배정 제외·자체 컨설턴트) */
export function noConsultantLabel(company) {
  if (isSelfConsultant(company)) return '자체 컨설턴트';
  if (isIrDirect(company)) return 'IR 직행(배정 불필요)';
  if (isAssignExcluded(company)) return '배정 제외';
  return '미배정';
}

/** 이력 저장 요청 본문 정리(서버·가상 화면 공용). 잘못된 값은 Error. */
export function callLogInput(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('JSON 객체가 필요합니다.');
  const note = body.note == null ? '' : String(body.note);
  if (note.length > 4000 || note.includes('\0')) throw new Error('상담 메모는 4000자까지 쓸 수 있어요.');
  const fields = Array.isArray(body.filled_fields) ? body.filled_fields : [];
  const filled = [...new Set(fields.map(String).filter(isPhoneField))];
  return { note: note.trim() || null, filled_fields: filled, mark_done: body.mark_done === true };
}

/** 자체 컨설턴트 입력 정리 */
export function selfConsultantInput(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('JSON 객체가 필요합니다.');
  const out = {};
  if ('self_consultant' in body) { if (typeof body.self_consultant !== 'boolean') throw new Error('참/거짓 값이 필요합니다.'); out.self_consultant = body.self_consultant; }
  if ('self_consultant_note' in body) {
    const value = body.self_consultant_note;
    if (value === null || value === '') out.self_consultant_note = null;
    else if (typeof value !== 'string' || value.length > 300 || value.includes('\0')) throw new Error('자체 컨설턴트 메모는 300자까지 쓸 수 있어요.');
    else out.self_consultant_note = value.trim() || null;
  }
  return out;
}

/**
 * KPI 건수. 기업진단·맞춤형 컨설팅은 '제출 완료' 회차 수, 자체 컨설턴트 경영체는 회차 대신 1곳 = 맞춤형 컨설팅 1건으로 센다.
 * eligible: 집계 대상 경영체 Map(id → company). 자체 컨설턴트 경영체의 회차는 중복을 막으려고 빼고 센다.
 */
export function kpiCounts(eligible, sessions = []) {
  sessions = Array.isArray(sessions) ? sessions : [];
  const self = [...eligible.values()].filter(isSelfConsultant);
  const selfIds = new Set(self.map(company => company.id));
  const done = kind => sessions.filter(s => eligible.has(s.company_id) && !selfIds.has(s.company_id) && s.kind === kind && s.report_status === '제출 완료');
  return { diagnosis: done('diagnosis'), consulting: done('consulting'), self: self.length };
}

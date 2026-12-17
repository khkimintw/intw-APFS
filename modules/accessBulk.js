// 계정 권한 한꺼번에 바꾸기 규칙. 서버(/profiles/bulk) · 가상 화면 · 테스트가 같이 쓴다.
// 기존 단건 규칙(contracts.profilePayload · DB guard 트리거)과 같다:
//  - 관리자(host·admin)만 바꾼다.
//  - host 권한 부여·host 계정 변경, '구성원 정보 관리' 권한은 host만.
//  - host는 자기 자신의 host·승인·활성을 해제할 수 없다.
export const BULK_FIELDS = ['role', 'user_kind', 'approved', 'active', 'can_manage_people'];
export const BULK_MAX = 100;
const ROLES = ['host', 'admin', 'user'], KINDS = ['consultant', 'client'];

/** 바꿀 값 검사. 문제가 있으면 { error }, 아니면 { patch } */
export function bulkPatchInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { error: '바꿀 내용을 골라 주세요.' };
  const keys = Object.keys(input);
  if (!keys.length) return { error: '바꿀 내용을 골라 주세요.' };
  if (keys.some(key => !BULK_FIELDS.includes(key))) return { error: '한꺼번에 바꿀 수 없는 항목이 있어요.' };
  const patch = {};
  if ('role' in input) { if (!ROLES.includes(input.role)) return { error: '역할을 확인해 주세요.' }; patch.role = input.role; }
  if ('user_kind' in input) { if (!KINDS.includes(input.user_kind)) return { error: '유형을 확인해 주세요.' }; patch.user_kind = input.user_kind; }
  for (const key of ['approved', 'active', 'can_manage_people']) if (key in input) { if (typeof input[key] !== 'boolean') return { error: '켜기·끄기 값을 확인해 주세요.' }; patch[key] = input[key]; }
  return { patch };
}

/**
 * actor가 targets 각각에 patch를 적용해도 되는지 나눈다.
 * 돌려줌: { error } 또는 { apply: [{ id, payload }], skipped: [{ id, name, reason }] }
 */
export function planBulkAccess(actor, targets = [], input) {
  if (!['host', 'admin'].includes(actor?.role)) return { error: '관리자만 권한을 바꿀 수 있어요.' };
  if (!Array.isArray(targets) || !targets.length) return { error: '바꿀 계정을 골라 주세요.' };
  if (targets.length > BULK_MAX) return { error: `한 번에 ${BULK_MAX}개까지 바꿀 수 있어요.` };
  const checked = bulkPatchInput(input);
  if (checked.error) return { error: checked.error };
  const { patch } = checked, host = actor.role === 'host';
  if ('can_manage_people' in patch && !host) return { error: '구성원 정보 관리 권한은 소유자(host)만 줄 수 있어요.' };
  if (patch.role === 'host' && !host) return { error: '소유자 권한은 소유자(host)만 줄 수 있어요.' };
  const apply = [], skipped = [];
  for (const target of targets) {
    const name = target.display_name || '이 계정';
    if (target.withdrawn_at && patch.active === true) { skipped.push({ id: target.id, name, reason: "탈퇴한 계정은 '복구'로 되살려요." }); continue; }
    if (!host && target.role === 'host') { skipped.push({ id: target.id, name, reason: '소유자 계정은 소유자만 바꿀 수 있어요.' }); continue; }
    if (target.id === actor.id && actor.role === 'host' && ((patch.role && patch.role !== 'host') || patch.active === false || patch.approved === false)) { skipped.push({ id: target.id, name, reason: '본인의 소유자 권한·승인·활성은 해제할 수 없어요.' }); continue; }
    if (target.id === actor.id && actor.role === 'admin' && (patch.role === 'user' || patch.active === false || patch.approved === false)) { skipped.push({ id: target.id, name, reason: '본인 관리자 권한은 여기서 해제하지 않아요.' }); continue; }
    const payload = Object.fromEntries(Object.entries(patch).filter(([key, value]) => target[key] !== value));
    if ('can_manage_people' in payload && ['host', 'admin'].includes(payload.role || target.role)) delete payload.can_manage_people;
    if (!Object.keys(payload).length) { skipped.push({ id: target.id, name, reason: '이미 같은 값이에요.' }); continue; }
    apply.push({ id: target.id, payload });
  }
  return { apply, skipped };
}

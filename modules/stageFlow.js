// 진행 단계 자동 진행 규칙(실제 DB 트리거 20261217310000_p1_auto_stage.sql과 같게). 앞으로만 간다.
export const STAGES = ['배정 대기', '진단 중', '컨설팅 중', '보고서 검수', '완료'];

/** 담당이 새로 정해지면 배정 대기 → 진단 중 */
export function stageAfterAssign(before, after) {
  const had = !!(before?.consultant_id || before?.assigned_consultant_id);
  const has = !!(after?.consultant_id || after?.assigned_consultant_id);
  return after?.status === '배정 대기' && has && !had ? '진단 중' : after?.status;
}

/** 올라온 보고서로: 기업진단 보고서 → 컨설팅 중, 컨설팅 보고서 3회차 → 보고서 검수 */
export function stageFromReports(status, versions = []) {
  if (!['배정 대기', '진단 중', '컨설팅 중'].includes(status)) return status;
  const list = Array.isArray(versions) ? versions : [];
  const diag = list.some(item => item?.kind === 'diagnosis');
  const round = Math.max(0, ...list.filter(item => item?.kind === 'consulting').map(item => Number(item.round_completed) || 0));
  let target = status;
  if (diag && (status === '배정 대기' || status === '진단 중')) target = '컨설팅 중';
  if (round >= 3 && (target === '컨설팅 중' || diag)) target = '보고서 검수';
  return target;
}

/** 월간 보고서(ZIP 내려받기·발송)에 넣었을 때: 보고서 검수였던 곳만 완료로. 중간 점검(컨설팅 중)은 그대로 둔다. */
export const stageAfterMonthly = status => status === '보고서 검수' ? '완료' : status;

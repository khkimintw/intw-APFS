// 보고·정산 탭 내려받기(브라우저 전용).
// 관리일지: 운영은 서버가 실제 연락처로 만들어 암호를 걸어 보낸다. 가상 미리보기는 이 브라우저의 가상 기록으로 같은 양식을 만든다.
// 청구내역: 경영체 이름·주소·회차만 쓰므로 화면에 있는 기록으로 브라우저에서 만든다.
import { buildLogRows, writeManagementLog, managementLogFilename, LOG_TEMPLATE_URL } from './managementLog.js';
import { buildClaimRows, writeSettlementClaim, settlementClaimFilename, CLAIM_TEMPLATE_URL } from './settlementClaim.js';
import { downloadBlob } from './exportXlsx.js';

const PSEUDO_KEY = 'apfs-pseudo-v1';
const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export async function loadXlsxPopulate() {
  const module = await import('xlsx-populate/browser/xlsx-populate.min.js');
  const found = [module, module.default, module.XlsxPopulate, module.default?.XlsxPopulate, module.default?.default, window.XlsxPopulate]
    .find(candidate => typeof candidate?.fromDataAsync === 'function');
  if (!found) throw new Error('엑셀 도구를 불러오지 못했습니다. 새로고침 후 다시 시도해 주세요.');
  return found;
}
async function fetchTemplate(url) {
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) throw new Error('양식 파일을 불러오지 못했습니다.');
  return response.arrayBuffer();
}
const asBlob = out => out instanceof Blob ? out : new Blob([out], { type: XLSX_TYPE });

/** 관리일지 XLSX(암호 2026) 내려받기. 반환: { name, counts } */
export async function downloadManagementLog(session, asOf) {
  const name = managementLogFilename(asOf);
  if (session?.pseudoMode) {
    const store = JSON.parse(localStorage.getItem(PSEUDO_KEY) || '{}');
    const rows = buildLogRows({ companies: store.companies || [], sessions: store.sessions || [], rounds: store.irEvents || [], reviews: [], asOf });
    const [XlsxPopulate, template] = await Promise.all([loadXlsxPopulate(), fetchTemplate(LOG_TEMPLATE_URL)]);
    downloadBlob(asBlob(await writeManagementLog(XlsxPopulate, template, rows)), name);
    return { name, counts: [rows.raw.length, rows.coaching.length, rows.consulting.length, rows.ir.length] };
  }
  if (!session?.access_token) throw new Error('로그인이 필요합니다. 다시 로그인해 주세요.');
  let response;
  try { response = await fetch(`/api/v1/reports/management-log?as_of=${encodeURIComponent(asOf)}`, { headers: { Authorization: `Bearer ${session.access_token}` }, cache: 'no-store' }); }
  catch { throw new Error('서버에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.'); }
  if (!response.ok) {
    const problem = await response.json().catch(() => null);
    throw new Error(problem?.error?.message || '관리일지를 만들지 못했습니다.');
  }
  downloadBlob(await response.blob(), name);
  return { name, counts: String(response.headers.get('X-Row-Counts') || '').split(',').map(Number).filter(Number.isFinite) };
}

/** 분기 세부 청구내역 XLSX 내려받기. 반환: 행 수 요약 */
export async function downloadSettlementClaim(input) {
  const data = buildClaimRows(input);
  const [XlsxPopulate, template] = await Promise.all([loadXlsxPopulate(), fetchTemplate(CLAIM_TEMPLATE_URL)]);
  downloadBlob(asBlob(await writeSettlementClaim(XlsxPopulate, template, data)), settlementClaimFilename(data.range));
  return { diagnosis: data.diagnosis.length, consulting: data.consulting.length, presentations: data.presentations.length };
}

// 보고·정산 탭 내려받기(브라우저 전용).
// 관리일지: 운영은 서버가 실제 연락처로 만들어 암호를 걸어 보낸다. 가상 미리보기는 이 브라우저의 가상 기록으로 같은 양식을 만든다.
// 청구내역: 경영체 이름·주소·회차만 쓰므로 화면에 있는 기록으로 브라우저에서 만든다.
import { buildLogRows, writeManagementLog, managementLogFilename, LOG_TEMPLATE_URL } from './managementLog.js';
import { buildClaimRows, writeSettlementClaim, settlementClaimFilename, CLAIM_TEMPLATE_URL } from './settlementClaim.js';
import { downloadBlob } from './exportXlsx.js';
import { resolveTemplate, templateBytes } from './templates.js';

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

const LOG_TABS = [['raw', 'Raw Data'], ['coaching', '현장코칭'], ['consulting', '맞춤형 컨설팅'], ['ir', 'IR(투자 전)']];
/** 기준 파일에 쌓은 결과 한 줄 요약 */
export function logReportNote(report) {
  if (!report) return '';
  const head = report.base ? `기준 파일 '${report.base.name}' 위에 쌓았어요.` : '기준 관리일지가 없어 빈 양식에 채웠어요(관리자 페이지 › 양식 관리에서 최신 관리일지를 올리면 지난 기록 위에 쌓여요).';
  const parts = LOG_TABS.filter(([key]) => report[key]).map(([key, label]) => {
    const r = report[key];
    return `${label} ${r.kept ? `기존 ${r.kept}행 + ` : ''}새 ${r.added}행${r.filled ? ` · 회차 칸 ${r.filled}곳 채움` : ''}`;
  });
  return [head, parts.join(' · ')].filter(Boolean).join(' ');
}

/** 관리일지 XLSX(암호 2026). 내려받기 전에 미리보기 창을 띄운다(미리보기는 암호 없는 같은 내용). 반환: { name, counts, report } */
export async function downloadManagementLog(session, asOf) {
  const name = managementLogFilename(asOf);
  if (session?.pseudoMode) {
    const store = JSON.parse(localStorage.getItem(PSEUDO_KEY) || '{}');
    const rows = buildLogRows({ companies: store.companies || [], sessions: store.sessions || [], rounds: store.irEvents || [], reviews: [], asOf });
    const [XlsxPopulate, own] = await Promise.all([loadXlsxPopulate(), templateBytes(session, 'management_log')]);
    const template = own || await fetchTemplate(LOG_TEMPLATE_URL);
    const report = {};
    const plain = asBlob(await writeManagementLog(XlsxPopulate, template, rows, { report, password: null }));
    const locked = asBlob(await writeManagementLog(XlsxPopulate, template, rows));
    report.base = own ? { name: '가상 화면에 올린 기준 관리일지' } : null;
    downloadBlob(locked, name, { previewBlob: plain, note: logReportNote(report) + ' 내려받는 파일에는 암호 2026이 걸려 있어요.' });
    return { name, counts: [rows.raw.length, rows.coaching.length, rows.consulting.length, rows.ir.length], report };
  }
  if (!session?.access_token) throw new Error('로그인이 필요합니다. 다시 로그인해 주세요.');
  const get = plain => fetch(`/api/v1/reports/management-log?as_of=${encodeURIComponent(asOf)}${plain ? '&plain=1' : ''}`, { headers: { Authorization: `Bearer ${session.access_token}` }, cache: 'no-store' });
  let responses;
  try { responses = await Promise.all([get(false), get(true)]); }
  catch { throw new Error('서버에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.'); }
  const [locked, plain] = responses;
  if (!locked.ok) {
    const problem = await locked.json().catch(() => null);
    throw new Error(problem?.error?.message || '관리일지를 만들지 못했습니다.');
  }
  let report = null;
  try { report = JSON.parse(decodeURIComponent(locked.headers.get('X-Log-Report') || '')); } catch { report = null; }
  downloadBlob(await locked.blob(), name, { previewBlob: plain.ok ? await plain.blob() : null, note: logReportNote(report) + ' 내려받는 파일에는 암호 2026이 걸려 있어요.' });
  return { name, counts: String(locked.headers.get('X-Row-Counts') || '').split(',').map(Number).filter(Number.isFinite), report };
}

/** 미리보기 위 요약: 탭별 건수·금액(엑셀 수식과 같은 계산). 미리보기에는 수식 결과가 안 보여서 여기서 보여 준다. */
export function claimNote(data, totals) {
  const won = value => value.toLocaleString('ko-KR') + '원';
  const { counts: c, amounts: a } = totals;
  const diagRemote = data.diagnosis.filter(item => item.remote).length;
  return `청구 합계 ${won(totals.total)} · 기업진단 ${c.diagnosis}건${diagRemote ? `(비대면 ${diagRemote})` : ''} ${won(a.diagnosis)} · 컨설팅 대면 ${c.face}회 ${won(a.face)} · 비대면 ${c.remote}회 ${won(a.remote)} · IR-DECK ${c.deck}건 ${won(a.deck)} · 사업설명회 ${c.presentations}회 ${won(a.presentations)}. 표 아래 횟수·청구금액 칸은 엑셀에서 열면 계산돼요.`;
}

/** 분기 세부 청구내역 XLSX 내려받기. 반환: 행 수 요약 */
export async function downloadSettlementClaim(input) {
  const data = buildClaimRows(input);
  const [XlsxPopulate, template] = await Promise.all([loadXlsxPopulate(), input.session ? resolveTemplate(input.session, 'settlement_claim') : fetchTemplate(CLAIM_TEMPLATE_URL)]);
  const totals = {};
  const output = await writeSettlementClaim(XlsxPopulate, template, data, totals);
  downloadBlob(asBlob(output), settlementClaimFilename(data.range), { note: claimNote(data, totals) });
  return { diagnosis: data.diagnosis.length, consulting: data.consulting.length, presentations: data.presentations.length };
}

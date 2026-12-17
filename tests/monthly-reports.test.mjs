import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildMonthlyLists, planZip, defaultMonth, duplicateWarning, reminderDue, monthRange, shiftMonth, kstDay, shortCompanyName, reportFileName, zipFileName,
  sizeProblem, settingsInput, recipientsProblem, renderTemplate, templateVars, cleanSelection, cleanExtras, parseEmails, MAX_TOTAL_BYTES, DEFAULT_TEMPLATE,
  invalidEmails, isEmail, templateSegments, insertToken, unknownTokens, fileCompanyKey, companyKey, matchCompany, kindFromFileName, cleanPins, pinsFromQuery, pinsToQuery,
  mergeOrder, fileNumber,
} from '../modules/monthlyReports.js';
import { buildZip, readZip } from '../modules/zipBundle.js';

// 합성 데이터만 쓴다. 메일은 보내지 않는다.
const companies = [
  { id: 'c1', business_name: '농업회사법인 주식회사 가람', consultant_id: 'k1', status: '컨설팅 진행' },
  { id: 'c2', business_name: '(주)나래푸드', consultant_id: 'k2', status: '컨설팅 진행' },
  { id: 'c3', business_name: '다솜/농장', consultant_id: 'k1', status: '진단 대기' },
  { id: 'c4', business_name: '라온', consultant_id: null, status: '포기' },
];
const sessions = [
  { id: 's1', company_id: 'c1', kind: 'diagnosis', round_number: 1, scheduled_on: '2026-11-03' },
  { id: 's2', company_id: 'c1', kind: 'consulting', round_number: 1, scheduled_on: '2026-11-20' },
  { id: 's3', company_id: 'c2', kind: 'consulting', round_number: 2, scheduled_on: '2026-11-05' },
  { id: 's4', company_id: 'c2', kind: 'consulting', round_number: 3, scheduled_on: '2026-11-25' },
  { id: 's5', company_id: 'c3', kind: 'diagnosis', round_number: 1, scheduled_on: '2026-11-30', report_file_path: 'c3/s5/x.pdf', report_file_name: '다솜 진단.pdf', report_file_size: 1000 },
  { id: 's6', company_id: 'c4', kind: 'diagnosis', round_number: 1, scheduled_on: '2026-10-31' }, // 10월: 11월 목록에 없음
  { id: 's7', company_id: 'c4', kind: 'diagnosis', round_number: 1, scheduled_on: '2026-12-01' }, // 12월
];
const versions = [
  { id: 'v1', company_id: 'c1', kind: 'diagnosis', storage_path: 'c1/diagnosis/a__v1.pdf', file_name: '가람 진단 v1.pdf', file_size: 2000, created_at: '2026-11-04T01:00:00Z' },
  { id: 'v2', company_id: 'c1', kind: 'diagnosis', storage_path: 'c1/diagnosis/b__v2.pdf', file_name: '가람 진단 v2.pdf', file_size: 2100, created_at: '2026-11-10T01:00:00Z' },
  { id: 'v3', company_id: 'c2', kind: 'consulting', storage_path: 'c2/consulting/c__v.hwp', file_name: '나래 컨설팅.hwp', file_size: 3000, created_at: '2026-11-26T01:00:00Z' },
  // 11월 30일 23:30 한국 시간 = 11월 30일 14:30 UTC → 11월 업로드(방문은 없음)
  { id: 'v4', company_id: 'c3', kind: 'consulting', storage_path: 'c3/consulting/d__v.pdf', file_name: '다솜 컨설팅.pdf', file_size: 4000, created_at: '2026-11-30T14:30:00Z' },
  // 12월 1일 00:30 한국 시간 = 11월 30일 15:30 UTC → 12월 업로드
  { id: 'v5', company_id: 'c4', kind: 'consulting', storage_path: 'c4/consulting/e__v.pdf', file_name: '라온.pdf', file_size: 10, created_at: '2026-11-30T15:30:00Z' },
];
const names = { k1: '컨설턴트A', k2: '컨설턴트B' };
const lists = buildMonthlyLists({ month: '2026-11', companies, sessions, versions, consultantName: company => names[company.consultant_id] || '' });

test('month rule: visit date (scheduled_on) in the month, same as settlement; uploads in the month (KST) listed but unchecked', () => {
  assert.deepEqual(lists.diagnosis.map(row => row.company_id), ['c1', 'c3']);
  assert.deepEqual(lists.consulting.map(row => [row.company_id, row.reason, row.include]), [['c1', 'visit', false], ['c2', 'visit', true], ['c3', 'upload', false]]);
  assert.ok(!lists.consulting.some(row => row.company_id === 'c4'), '12월(한국 시간) 업로드는 11월에 넣지 않는다');
  assert.equal(kstDay('2026-11-30T15:30:00Z'), '2026-12-01');
  assert.deepEqual(monthRange('2026-02'), { start: '2026-02-01', end: '2026-02-28' });
  assert.equal(shiftMonth('2026-01', -1), '2025-12');
});

test('file choice: latest version, legacy session file as fallback, warnings for missing / non-PDF / several uploads', () => {
  const garam = lists.diagnosis.find(row => row.company_id === 'c1');
  assert.equal(garam.sourceId, 'v2');
  assert.match(garam.warnings.join(), /파일이 2개/);
  assert.equal(garam.consultant, '컨설턴트A');
  const dasom = lists.diagnosis.find(row => row.company_id === 'c3');
  assert.equal(dasom.source, 'session'); assert.equal(dasom.bucket, 'consultation-reports');
  const narae = lists.consulting.find(row => row.company_id === 'c2');
  assert.match(narae.warnings.join(), /PDF가 아닙니다\(hwp\)/);
  assert.match(narae.warnings.join(), /방문 2회/);
  assert.equal(narae.reportDate, '2026-11-25');
  const garamConsulting = lists.consulting.find(row => row.company_id === 'c1');
  assert.equal(garamConsulting.source, 'none'); assert.match(garamConsulting.warnings.join(), /파일이 없습니다/);
});

test('default month: previous month, or this month when previous month was already sent', () => {
  assert.equal(defaultMonth('2026-12-17', []), '2026-11');
  assert.equal(defaultMonth('2026-01-03', []), '2025-12');
  assert.equal(defaultMonth('2026-12-17', [{ month: '2026-11', status: 'failed' }]), '2026-11');
  assert.equal(defaultMonth('2026-12-17', [{ month: '2026-11', status: 'sent' }]), '2026-12');
});

test('duplicate warning and reminder only count sent mails', () => {
  const history = [{ month: '2026-11', status: 'failed', created_at: '2026-12-02T00:00:00Z' }];
  assert.equal(duplicateWarning(history, '2026-11'), '');
  history.push({ month: '2026-11', status: 'sent', sent_at: '2026-12-03T01:00:00Z' });
  assert.match(duplicateWarning(history, '2026-11'), /이미 1번 보냈습니다\(마지막 2026-12-03\)/);
  assert.equal(reminderDue('2026-12-04', []), null);
  assert.deepEqual(reminderDue('2026-12-05', []), { month: '2026-11', late: false });
  assert.deepEqual(reminderDue('2026-12-10', []), { month: '2026-11', late: true });
  assert.equal(reminderDue('2026-12-10', history), null);
  assert.deepEqual(reminderDue('2026-12-02', [], 1), { month: '2026-11', late: false });
});

test('file names: 01_ prefix, no spaces, dots → _, corporate words removed', () => {
  assert.equal(shortCompanyName('농업회사법인 주식회사 가람'), '가람');
  assert.equal(shortCompanyName('농업회사법인 주식회사 해유 '), '해유');
  assert.equal(shortCompanyName('(주)나래푸드'), '나래푸드');
  assert.equal(shortCompanyName('㈜ 나래 푸드'), '나래푸드');
  assert.equal(shortCompanyName('( 주 )나래'), '나래');
  assert.equal(shortCompanyName('A.B 컴퍼니'), 'A_B컴퍼니');
  assert.equal(shortCompanyName('다솜/농장:*?'), '다솜_농장');
  assert.equal(shortCompanyName('가..나__다.'), '가_나_다');
  assert.equal(shortCompanyName('  ..  '), '이름없음');
  assert.equal(reportFileName(1, '에디션', 'diagnosis', 'a.PDF'), '01_에디션_기업진단보고서.pdf');
  assert.equal(reportFileName(2, '아워 바이오', 'consulting', 'b.hwp'), '02_아워바이오_컨설팅보고서.hwp');
  assert.equal(reportFileName(12, '주식회사 지니엘 컴퍼니', 'consulting'), '12_지니엘컴퍼니_컨설팅보고서.pdf');
  assert.equal(fileNumber(7, 120), '007');
  assert.equal(reportFileName(100, '가람', 'diagnosis', 'x.pdf', 100), '100_가람_기업진단보고서.pdf');
  assert.equal(zipFileName('diagnosis', '2026-11'), '01_기업진단보고서_2026_11.zip');
  assert.equal(zipFileName('consulting', '2026-11'), '02_컨설팅보고서_2026_11.zip');
  for (const name of [reportFileName(3, 'A.B 컴퍼니', 'diagnosis'), zipFileName('consulting', '2026-01')]) {
    assert.doesNotMatch(name, /\s/);
    assert.equal(name.split('.').length, 2, `확장자 앞 말고 점이 없어야 한다: ${name}`);
    assert.match(name, /^\d{2,}_/);
  }
});

test('planZip: order, include, label override, extras, skipped rows', () => {
  const extras = [{ id: 'e1', kind: 'consulting', label: '마루', path: '2026-11/e1__m.pdf', originalName: 'm.pdf', size: 50 }];
  const plan = planZip({ kind: 'consulting', month: '2026-11', rows: lists.consulting, extras,
    entries: [{ key: 'extra:e1', include: true }, { key: 'consulting:c3', include: true, label: '다솜' }, { key: 'consulting:c2', include: false }, { key: 'consulting:c1', include: true }] });
  assert.deepEqual(plan.files.map(file => file.name), ['01_마루_컨설팅보고서.pdf', '02_다솜_컨설팅보고서.pdf']);
  assert.equal(plan.files[0].bucket, 'monthly-report-files');
  assert.deepEqual(plan.skipped.map(row => row.company_id), ['c1']);
  assert.equal(plan.bytes, 4050);
  const defaults = planZip({ kind: 'diagnosis', month: '2026-11', rows: lists.diagnosis });
  assert.deepEqual(defaults.files.map(file => file.name), ['01_가람_기업진단보고서.pdf', '02_다솜_농장_기업진단보고서.pdf']);
});

test('size limit check', () => {
  assert.equal(sizeProblem(MAX_TOTAL_BYTES), '');
  assert.match(sizeProblem(MAX_TOTAL_BYTES + 1), /한도\(25\.0MB\)를 넘습니다.*나눠/);
});

test('recipients and template validation', () => {
  assert.deepEqual(parseEmails('A@x.org, b@y.org;a@x.org\nc@z.org'), ['a@x.org', 'b@y.org', 'c@z.org']);
  assert.match(settingsInput({ to: 'bad-address' }).problem, /이메일 주소/);
  assert.match(settingsInput({ to: Array.from({ length: 21 }, (_, i) => `p${i}@x.org`) }).problem, /20명/);
  assert.match(settingsInput({ to: 'a@x.org', body: '안녕 {{이름}}' }).problem, /모르는 칸.*\{\{이름\}\}/);
  assert.match(settingsInput({ to: 'a@x.org', due_day: 31 }).problem, /1~28일/);
  const ok = settingsInput({ to: 'a@x.org', cc: 'b@y.org' });
  assert.equal(ok.value.subject, DEFAULT_TEMPLATE.subject); assert.equal(ok.value.due_day, 5);
  assert.match(recipientsProblem([], []), /한 명 이상/);
  assert.match(recipientsProblem(['a@x.org'], ['a@x.org']), /같은 주소/);
  assert.equal(recipientsProblem(['a@x.org'], ['b@y.org']), '');
  const vars = templateVars({ month: '2026-11', diagnosisCount: 2, consultingCount: 3, sender: '담당' });
  assert.equal(renderTemplate(DEFAULT_TEMPLATE.subject, vars), '[인트윈] 2026 투자 전 지원사업 2026년 11월 기업진단·컨설팅 보고서 송부의 건');
  const body = renderTemplate(DEFAULT_TEMPLATE.body, vars);
  assert.match(body, /기업진단 보고서: 2건 \(01_기업진단보고서_2026_11\.zip\)/);
  assert.match(body, /컨설팅 보고서: 3건 \(02_컨설팅보고서_2026_11\.zip\)/);
  assert.doesNotMatch(body, /\{\{/);
});

test('several recipients: ; , newline separated, trimmed, deduped, each validated', () => {
  assert.deepEqual(parseEmails(' a@x.org ; B@y.org,\n\nc@z.org;; a@x.org '), ['a@x.org', 'b@y.org', 'c@z.org']);
  assert.deepEqual(parseEmails('홍길동 <Hong@x.org>; d@x.org'), ['hong@x.org', 'd@x.org']);
  assert.deepEqual(parseEmails(['a@x.org; b@x.org', 'A@x.org']), ['a@x.org', 'b@x.org']);
  assert.deepEqual(invalidEmails('a@x.org; nope; b@@x.org'), ['nope', 'b@@x.org']);
  assert.equal(isEmail('ok@x.org'), true); assert.equal(isEmail('ok@x'), false);
  const bad = settingsInput({ to: 'a@x.org', cc: 'nope; b@x.org; worse@' });
  assert.match(bad.problem, /nope, worse@/);
  const ok = settingsInput({ to: 'a@x.org;b@x.org', cc: 'c@x.org, d@x.org\ne@x.org' });
  assert.deepEqual(ok.value.to_emails, ['a@x.org', 'b@x.org']);
  assert.deepEqual(ok.value.cc_emails, ['c@x.org', 'd@x.org', 'e@x.org']);
});

test('template helpers: insert at cursor, segments mark known and unknown variables', () => {
  assert.deepEqual(insertToken('안녕 님', '보내는사람', 3, 3), { value: '안녕 {{보내는사람}}님', cursor: 12 });
  assert.deepEqual(insertToken('abc', '월'), { value: 'abc{{월}}', cursor: 8 });
  assert.equal(insertToken('abXYc', '월', 2, 4).value, 'ab{{월}}c');
  const vars = templateVars({ month: '2026-11', diagnosisCount: 1, consultingCount: 0, sender: '담당' });
  const parts = templateSegments('{{월}} 보고서 {{이름}} {{기업진단파일}}', vars);
  assert.deepEqual(parts.map(part => part.type), ['var', 'text', 'unknown', 'text', 'var']);
  assert.equal(parts[0].text, '2026년 11월');
  assert.equal(parts[4].text, '01_기업진단보고서_2026_11.zip');
  assert.deepEqual(unknownTokens('{{월}} {{이름}} {{이름}} {{ 기타 }}'), ['이름', '기타']);
});

test('matching report PDFs to companies by file name', () => {
  const people = [
    { id: 'h1', business_name: '농업회사법인 주식회사 해유' },
    { id: 'e1', business_name: '(주)에디션' },
    { id: 'g1', business_name: '지니엘컴퍼니' },
    { id: 'g0', business_name: '지니엘컴퍼니', program_year: 2025 },
    { id: 'm1', business_name: '마루 농장' },
    { id: 'm2', business_name: '마루' },
  ];
  assert.equal(fileCompanyKey('6. 해유_컨설팅 보고서.pdf'), '해유');
  assert.equal(fileCompanyKey('1. 에디션_기업진단보고서.pdf'), '에디션');
  assert.equal(fileCompanyKey('03_지니엘 컴퍼니_컨설팅보고서(최종).pdf'), '지니엘컴퍼니');
  assert.equal(companyKey('농업회사법인 주식회사 해유'), '해유');
  assert.deepEqual(matchCompany('6. 해유_컨설팅 보고서.pdf', people), { companyId: 'h1', how: 'exact', score: 1, key: '해유' });
  assert.equal(matchCompany('1. 에디션_기업진단보고서.pdf', people).companyId, 'e1');
  assert.equal(matchCompany('12. 지니엘컴퍼니_컨설팅보고서.pdf', people).companyId, 'g0', '같은 이름이면 최근 사업연도');
  assert.equal(matchCompany('12. 지니엘컴퍼니_컨설팅보고서.pdf', people.map(item => item.id === 'g1' ? { ...item, preferred: true } : item)).companyId, 'g1', '그 달 목록에 있는 경영체 먼저');
  assert.equal(matchCompany('2. 마루_진단보고서.pdf', people).companyId, 'm2', '정확히 같은 이름이 먼저');
  assert.equal(matchCompany('4. 마루농장 기업진단.pdf', people).companyId, 'm1');
  const fuzzy = matchCompany('5. 지니앨컴퍼니_컨설팅보고서.pdf', people);
  assert.equal(fuzzy.how, 'similar'); assert.ok(['g1', 'g0'].includes(fuzzy.companyId));
  assert.equal(matchCompany('9. 전혀다른곳_컨설팅보고서.pdf', people).how, 'none');
  assert.equal(kindFromFileName('6. 해유_컨설팅 보고서.pdf'), 'consulting');
  assert.equal(kindFromFileName('1. 에디션_기업진단보고서.pdf'), 'diagnosis');
  assert.equal(kindFromFileName('x.pdf'), '');
});

test('pinned companies (just uploaded) join the month list and stay checked after refresh', () => {
  const pinned = buildMonthlyLists({ month: '2026-11', companies, sessions, versions: [...versions,
    { id: 'v9', company_id: 'c4', kind: 'diagnosis', storage_path: 'c4/diagnosis/z.pdf', file_name: '라온.pdf', file_size: 99, created_at: '2026-12-17T01:00:00Z' }],
  pins: { diagnosis: ['c4'] } });
  const row = pinned.diagnosis.find(item => item.company_id === 'c4');
  assert.equal(row.reason, 'pinned'); assert.equal(row.include, true); assert.equal(row.sourceId, 'v9');
  assert.deepEqual(cleanPins({ diagnosis: ['c4', 'c4', '../x', ''], consulting: 'x' }), { diagnosis: ['c4'], consulting: [] });
  assert.deepEqual(pinsFromQuery(pinsToQuery({ diagnosis: ['a1'], consulting: ['b2', 'b3'] })), { diagnosis: ['a1'], consulting: ['b2', 'b3'] });
  const previous = { diagnosis: [{ key: 'diagnosis:c3', include: false, label: '다솜' }, { key: 'extra:e1', include: true }, { key: 'diagnosis:c1', include: true }], consulting: [] };
  const merged = mergeOrder(previous, pinned, ['diagnosis:c4']);
  assert.deepEqual(merged.diagnosis, [{ key: 'diagnosis:c3', include: false, label: '다솜' }, { key: 'extra:e1', include: true }, { key: 'diagnosis:c1', include: true }, { key: 'diagnosis:c4', include: true }]);
});

test('server input cleaning: selection and extras confined to the month folder', () => {
  const selection = cleanSelection({ diagnosis: [{ key: 'diagnosis:c1', include: false, label: '  가람 ' }, { key: '' }], consulting: 'x' });
  assert.deepEqual(selection.diagnosis, [{ key: 'diagnosis:c1', include: false, label: '가람' }]);
  assert.equal(selection.consulting, null);
  const extras = cleanExtras([{ id: 'e1', kind: 'diagnosis', path: '2026-11/e1__a.pdf' }, { id: 'e2', kind: 'diagnosis', path: '2026-10/e2.pdf' },
    { id: 'e3', kind: 'diagnosis', path: '2026-11/../x' }, { id: 'e4', kind: 'other', path: '2026-11/e4.pdf' }], '2026-11');
  assert.deepEqual(extras.map(item => item.id), ['e1']);
});

test('ZIP: Korean names (UTF-8 flag), stored entries, CRC checked on read and by unzip', async () => {
  const pdf = new TextEncoder().encode('%PDF-1.4\n% synthetic\n%%EOF\n');
  const big = new Uint8Array(70000).map((_, i) => (i * 31) & 255);
  const zip = await buildZip([{ name: '1. 에디션_기업진단보고서.pdf', data: pdf }, { name: '2. 영글어농장_기업진단보고서.pdf', data: big }]);
  assert.equal(zip[0], 0x50); assert.equal(zip[1], 0x4b); // PK
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  assert.equal(view.getUint16(6, true) & 0x0800, 0x0800, 'UTF-8 파일 이름 표시');
  assert.equal(view.getUint16(8, true), 0, '압축하지 않음(STORE)');
  // 끝의 중앙 디렉터리 레코드: 항목 2개
  const end = zip.length - 22;
  assert.equal(view.getUint32(end, true), 0x06054b50);
  assert.equal(view.getUint16(end + 10, true), 2);
  const entries = await readZip(zip);
  assert.deepEqual(entries.map(entry => [entry.name, entry.size]), [['1. 에디션_기업진단보고서.pdf', pdf.length], ['2. 영글어농장_기업진단보고서.pdf', big.length]]);
  assert.deepEqual(entries[1].data, big);
  // CRC가 틀리면 읽기에서 실패해야 한다
  const broken = zip.slice(); broken[30 + view.getUint16(26, true) + view.getUint16(28, true) + 2] ^= 0xff; // 첫 파일 내용 한 바이트
  await assert.rejects(readZip(broken));
  // 시스템 unzip이 있으면 같이 확인
  let hasUnzip = true; try { execFileSync('unzip', ['-v'], { stdio: 'ignore' }); } catch { hasUnzip = false; }
  if (hasUnzip) {
    const dir = mkdtempSync(join(tmpdir(), 'mrzip-'));
    try { writeFileSync(join(dir, 'a.zip'), zip); assert.match(execFileSync('unzip', ['-t', join(dir, 'a.zip')]).toString(), /No errors detected/); }
    finally { rmSync(dir, { recursive: true, force: true }); }
  }
});

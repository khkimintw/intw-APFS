import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import XlsxPopulate from 'xlsx-populate';
import { writeManagementLog, buildLogRows, normName, LOG_SHEETS, LOG_TEMPLATE_PATH } from '../modules/managementLog.js';

const cons = (name, rounds) => [0, '', name, '', '', '', '', '', '', '', '', '', ...rounds.flat()];
const empty = () => [['', '', ''], ['', '', ''], ['', '', ''], ['', '', '']];

test('기준 파일 위에 쌓기: 같은 기록을 다시 넣어도 행이 늘지 않고, 빈 회차 칸만 채운다', async () => {
  const template = await readFile(LOG_TEMPLATE_PATH);
  const first = { raw: [], ir: [], irGroups: [], coaching: [[0, '3월', 46085, '', '가나농장', '', '', '서울', '']],
    consulting: [cons('(주)다라팜', [['3월', 46085, '대면'], ...empty().slice(1)])] };
  const r1 = {};
  const base = await writeManagementLog(XlsxPopulate, template, first, { report: r1, password: null });
  assert.equal(r1.coaching.added, 1); assert.equal(r1.consulting.added, 1);

  const second = { raw: [], ir: [], irGroups: [],
    coaching: [[0, '3월', 46085, '', '가나 농장', '', '', '서울', ''], [0, '4월', 46120, '', '새농장', '', '', '경기', '']],
    consulting: [cons('다라팜', [['3월', 46100, '대면'], ['4월', 46125, '비대면'], ['', '', ''], ['', '', '']])] };
  const r2 = {};
  const out = await writeManagementLog(XlsxPopulate, base, second, { report: r2, password: null });
  assert.deepEqual(r2.coaching, { kept: 1, added: 1, filled: 0 });
  assert.deepEqual(r2.consulting, { kept: 1, added: 0, filled: 1 });
  const wb = await XlsxPopulate.fromDataAsync(out);
  const c = wb.sheet(LOG_SHEETS.consulting);
  assert.equal(c.cell(3, 14).value(), 46085, '이미 있던 1회차 날짜는 그대로');
  assert.equal(c.cell(3, 17).value(), 46125, '비어 있던 2회차만 채움');
  const h = wb.sheet(LOG_SHEETS.coaching);
  assert.equal(h.cell(4, 5).value(), '새농장'); assert.equal(h.cell(4, 1).value(), 2, '순번 이어서');
});

test('관리일지는 기준일의 해 기록만, 숨긴 경영체는 빼고 만든다', () => {
  const companies = [{ id: 'a', business_name: 'A', program_year: 2026 }, { id: 'b', business_name: 'B', program_year: 2026, archived_at: '2026-12-01' }, { id: 'c', business_name: 'C', program_year: 2025 }];
  const sessions = [{ company_id: 'a', kind: 'diagnosis', scheduled_on: '2026-03-02' }, { company_id: 'a', kind: 'diagnosis', scheduled_on: '2025-11-02' },
    { company_id: 'b', kind: 'diagnosis', scheduled_on: '2026-03-03' }, { company_id: 'c', kind: 'diagnosis', scheduled_on: '2025-03-03' }];
  const rows = buildLogRows({ companies, sessions, asOf: '2026-12-17' });
  assert.equal(rows.coaching.length, 1);
  assert.equal(rows.coaching[0][4], 'A');
});

test('기업명 비교는 법인 표기·띄어쓰기를 무시한다', () => {
  assert.equal(normName('농업회사법인 (주)가나 농장'), normName('가나농장'));
});

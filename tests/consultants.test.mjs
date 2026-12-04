import test from 'node:test';
import assert from 'node:assert/strict';
import { consultantPayload, parseRosterText, splitNewRows, splitTags, workloadByConsultant, RosterError } from '../modules/consultants.js';
import { provinceOf, expandRegions, recommend, planAutoAssign } from '../modules/consultantRecommend.js';

test('consultantPayload requires a name and normalizes fields', () => {
  assert.throws(() => consultantPayload({ team: 'a' }, { create: true }), RosterError);
  const p = consultantPayload({ name: ' 김하늘 ', email: ' Sky@Example.COM ', region: '경기, 충남 / 경기', capacity: '5', active: true }, { create: true });
  assert.deepEqual(p, { name: '김하늘', email: 'sky@example.com', region: ['경기', '충남'], capacity: 5, active: true });
});
test('consultantPayload rejects unknown fields, bad email, bad capacity, bad profile id', () => {
  assert.throws(() => consultantPayload({ name: 'a', role: 'admin' }, { create: true }), /허용되지/);
  assert.throws(() => consultantPayload({ name: 'a', email: 'nope' }), /이메일/);
  assert.throws(() => consultantPayload({ name: 'a', capacity: 0 }), /정원/);
  assert.throws(() => consultantPayload({ profile_id: 'x' }), /계정/);
  assert.equal(consultantPayload({ profile_id: null }).profile_id, null);
});
test('splitTags dedupes and limits', () => {
  assert.deepEqual(splitTags('가, 나;다/가'), ['가', '나', '다']);
  assert.throws(() => splitTags(Array.from({ length: 25 }, (_, i) => 't' + i)), RosterError);
});
test('parseRosterText reads a header row and tab separators', () => {
  const { rows, errors } = parseRosterText('이름\t이메일\t팀\t지역\t정원\n김하늘\tsky@a.kr\t컨설팅 1팀\t경기,충남\t8\n\t\t\t\t\n박바람\t\t컨설팅 2팀\t영남\t');
  assert.equal(errors.length, 0);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], { name: '김하늘', email: 'sky@a.kr', team: '컨설팅 1팀', region: ['경기', '충남'], capacity: 8 });
  assert.deepEqual(rows[1].region, ['영남']);
});
test('parseRosterText without header uses default order and reports bad lines', () => {
  const { rows, errors } = parseRosterText('김하늘, sky@a.kr, 010-1, 1팀\n이상한, not-an-email');
  assert.equal(rows.length, 1);
  assert.equal(errors.length, 1);
  assert.match(errors[0].message, /이메일/);
});
test('splitNewRows removes duplicate emails', () => {
  const { fresh, duplicate } = splitNewRows([{ name: 'a', email: 'x@a.kr' }, { name: 'b', email: 'x@a.kr' }, { name: 'c', email: 'y@a.kr' }], [{ email: 'Y@a.kr' }]);
  assert.deepEqual(fresh.map(r => r.name), ['a']);
  assert.equal(duplicate.length, 2);
});
test('provinceOf and expandRegions handle long names and groups', () => {
  assert.equal(provinceOf('충청남도 천안시 동남구'), '충남');
  assert.equal(provinceOf('경상북도 안동시'), '경북');
  assert.equal(provinceOf('서울특별시 강남구'), '서울');
  assert.equal(provinceOf(''), '');
  assert.deepEqual([...expandRegions(['수도권'])].sort(), ['경기', '서울', '인천']);
  assert.ok(expandRegions(['충청남도']).has('충남'));
  assert.ok(expandRegions(['강원·제주']).has('제주'));
});

const people = [
  { id: 'a', name: 'A', region: ['경기'], expertise: ['스마트농업'], capacity: 3, active: true },
  { id: 'b', name: 'B', region: ['호남'], expertise: ['수산'], capacity: 3, active: true },
  { id: 'c', name: 'C', region: ['경기'], expertise: [], capacity: 1, active: true },
  { id: 'd', name: 'D', region: ['경기'], expertise: ['스마트농업'], capacity: 3, active: false },
];
const co = (id, extra = {}) => ({ id, business_name: id, status: '배정 대기', consultant_id: null, ...extra });
test('recommend prefers region + expertise, skips inactive, explains why', () => {
  const company = co('x', { address: '경기도 화성시', theme: '스마트농업' });
  const top = recommend(company, people, []);
  assert.equal(top[0].consultant.id, 'a');
  assert.ok(!top.some(t => t.consultant.id === 'd'));
  assert.match(top[0].text, /지역 일치 · 전문분야 일치\(스마트농업\) · 담당 0\/3/);
});
test('full consultants drop to the back', () => {
  const companies = [co('1', { consultant_id: 'c', status: '컨설팅 진행' })];
  const top = recommend(co('x', { address: '경기도 수원시' }), people, companies, { limit: 3 });
  assert.equal(top.at(-1).consultant.id, 'c');
  assert.equal(workloadByConsultant([...companies, co('2', { consultant_id: 'c', status: '완료' }), co('3', { consultant_id: 'c', status: '포기' })]).c, 1);
});
test('planAutoAssign balances load and leaves nobody over capacity', () => {
  const unassigned = ['u1', 'u2', 'u3', 'u4', 'u5', 'u6', 'u7'].map(id => co(id, { address: '경기도 수원시', theme: '스마트농업' }));
  const plan = planAutoAssign(unassigned, people, []);
  const count = {};
  for (const item of plan) if (item.consultant) count[item.consultant.id] = (count[item.consultant.id] || 0) + 1;
  assert.ok(Object.entries(count).every(([id, n]) => n <= people.find(p => p.id === id).capacity));
  assert.equal(plan.filter(p => !p.consultant).length, 7 - Object.values(count).reduce((a, b) => a + b, 0));
  assert.equal(plan.filter(p => p.consultant).length, 7); // a3 + b3 + c1 = 7
});

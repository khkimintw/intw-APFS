import test from 'node:test';
import assert from 'node:assert/strict';
import { groupTeams, indexAssignments, needsAssignment, suggestUsername, loginEmail, consultantText, USERNAME_RE } from '../modules/team.js';

test('groupTeams: 헤드가 자기 팀의 첫 구성원, 소속 없으면 팀 미정', () => {
  const lee = { id: 'a', name: '이인호', is_head: true, active: true };
  const park = { id: 'b', name: '박상일', is_head: true, active: true };
  const m1 = { id: 'c', name: '이형제', head_id: 'a', active: true };
  const loose = { id: 'd', name: '김진환', active: true };
  const teams = groupTeams([m1, lee, park, loose]);
  assert.deepEqual(teams.map(t => t.head?.name ?? null), ['박상일', '이인호', null]);
  assert.deepEqual(teams[1].members.map(m => m.name), ['이인호', '이형제']);
  assert.deepEqual(teams[0].members.map(m => m.name), ['박상일']);
  assert.deepEqual(teams[2].members.map(m => m.name), ['김진환']);
});

test('needsAssignment: 진단·맞춤 어느 쪽이든 있으면 배정됨, 없음·IR 직행·포기는 제외', () => {
  const { byCompany } = indexAssignments([{ company_id: 'x', consultant_id: 'a', kind: 'custom' }]);
  assert.equal(needsAssignment({ id: 'x' }, byCompany.get('x')), false);
  assert.equal(needsAssignment({ id: 'y' }, undefined), true);
  assert.equal(needsAssignment({ id: 'y', diagnosis_consultant: '없음' }, undefined), false);
  assert.equal(needsAssignment({ id: 'y', ir_direct: true }, undefined), false);
  assert.equal(needsAssignment({ id: 'y', status: '포기' }, undefined), false);
});

test('suggestUsername / loginEmail', () => {
  assert.equal(suggestUsername('홍길동'), 'gdhong');
  assert.equal(suggestUsername('이인호'), 'ihlee');
  assert.equal(suggestUsername('박상일'), 'sipark');
  assert.equal(suggestUsername('구소미'), 'smkoo');
  assert.ok(USERNAME_RE.test(suggestUsername('이형제')));
  assert.equal(loginEmail('LeeInho '), 'leeinho@id.apfs.local');
  assert.equal(loginEmail('a@b.com'), 'a@b.com');
});

test('consultantText: 진단·맞춤 이름 표시', () => {
  assert.equal(consultantText({ assignments: { diagnosis: [{ name: '이형제' }], custom: [{ name: '박상일' }] } }), '진단 이형제 · 맞춤 박상일');
  assert.equal(consultantText({ assignments: { diagnosis: [{ name: '이인호' }], custom: [{ name: '이인호' }] } }), '이인호 (진단·맞춤)');
  assert.equal(consultantText({ assignments: { diagnosis: [], custom: [] } }), '미배정');
  assert.equal(consultantText({}, '김종주'), '김종주');
});

test('경영체 지정 컨설턴트는 헤드 없는 단독 묶음, 이름 옆에 표시', async () => {
  const { groupTeams, consultantText } = await import('../modules/team.js');
  const teams = groupTeams([{ id: 'h', name: '이인호', is_head: true, active: true }, { id: 'p', name: '김준호', source: 'company', active: true }]);
  assert.equal(teams.length, 2);
  assert.equal(teams[1].solo, true);
  assert.deepEqual(teams[1].members.map(m => m.name), ['김준호']);
  assert.equal(consultantText({ assignments: { diagnosis: [], custom: [{ name: '김준호', company: true }] } }), '맞춤 김준호(경영체 지정)');
});

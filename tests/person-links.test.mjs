// 화면 어디서든 사람 이름을 누르면 상세 사이드바가 열린다: 도우미 규칙 + 다시 글자로 돌아가지 않게 막는 소스 검사.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { canOpenPerson, consultantSegments, segmentsText } from '../modules/personLink.js';
import { consultantText } from '../modules/team.js';

const admin = { id: 'a', role: 'admin' }, host = { id: 'h', role: 'host' }, member = { id: 'm', role: 'user', user_kind: 'consultant' };

test('canOpenPerson: id 없으면 글자, 심사역은 관리자만', () => {
  assert.equal(canOpenPerson('profile', '', admin), false);
  assert.equal(canOpenPerson('unknown', 'x', admin), false);
  assert.equal(canOpenPerson('profile', 'p1', member), true);
  assert.equal(canOpenPerson('consultant', 'c1', member), true);
  assert.equal(canOpenPerson('contact', 'k1', member), false);
  assert.equal(canOpenPerson('contact', 'k1', null), false);
  assert.equal(canOpenPerson('contact', 'k1', admin), true);
  assert.equal(canOpenPerson('contact', 'k1', host), true);
});

test('consultantSegments: consultantText와 같은 글자, 이름 조각에는 명단 id', () => {
  const cases = [
    { assignments: { diagnosis: [{ id: 'c1', name: '이형제' }], custom: [{ id: 'c2', name: '박상일' }] } },
    { assignments: { diagnosis: [{ id: 'c1', name: '이형제' }], custom: [{ id: 'c1', name: '이형제' }] } },
    { assignments: { diagnosis: [{ id: 'c1', name: '이형제' }, { id: 'c3', name: '김가나', company: true }], custom: [] } },
    { assignments: { diagnosis: [], custom: [{ id: 'c2', name: '박상일' }] } },
  ];
  for (const company of cases) assert.equal(segmentsText(consultantSegments(company)), consultantText(company));
  const parts = consultantSegments(cases[0]);
  assert.deepEqual(parts, [{ text: '진단 ' }, { text: '이형제', id: 'c1' }, { text: ' · 맞춤 ' }, { text: '박상일', id: 'c2' }]);
  assert.deepEqual(consultantSegments(cases[1]), [{ text: '이형제', id: 'c1' }, { text: ' (진단·맞춤)' }]);
  assert.deepEqual(consultantSegments(cases[2]).filter(part => part.id).map(part => part.id), ['c1', 'c3']);
});

test('consultantSegments: 배정 목록이 없으면 consultant_id 이름, 그것도 없으면 안내 글자', () => {
  const peopleById = { c9: { display_name: '최담당' } };
  assert.deepEqual(consultantSegments({ consultant_id: 'c9' }, peopleById), [{ text: '최담당', id: 'c9' }]);
  assert.deepEqual(consultantSegments({ consultant_id: 'gone' }, peopleById), [{ text: '배정됨' }]);
  assert.deepEqual(consultantSegments({}, peopleById), [{ text: '미배정' }]);
  assert.deepEqual(consultantSegments({ self_consultant: true }, peopleById), [{ text: '자체 컨설턴트' }]);
  assert.deepEqual(consultantSegments({}, peopleById, '없음'), [{ text: '없음' }]);
  assert.deepEqual(consultantSegments({ assignments: { diagnosis: [], custom: [] } }, peopleById), [{ text: '미배정' }]);
  assert.deepEqual(consultantSegments(null), [{ text: '—' }]);
});

// ── 소스 검사: 사람 이름을 글자로만 그리던 모양이 다시 생기면 실패한다 ──
const ROOT = new URL('../components/', import.meta.url).pathname;
const files = (dir => { const out = []; const walk = d => { for (const name of readdirSync(d)) { const p = join(d, name); if (statSync(p).isDirectory()) walk(p); else if (p.endsWith('.jsx')) out.push(p); } }; walk(dir); return out; })(ROOT);
const read = rel => readFileSync(join(ROOT, rel), 'utf8');

test('보낸·올린·작업한 사람 이름(…_name)을 글자로 바로 그리지 않는다', () => {
  // 예: <b>{item.actor_name}</b>, ` · ${item.uploaded_by_name}`, · {row.actor_name} · → PersonName으로
  const RAW = /(>\s*|\$\{|·\s)\{?\s*[\w?.]+\.(actor_name|sent_by_name|uploaded_by_name)\b(?!\s*(\?|&&))/; // 조건(…_name ? / &&)으로 쓰는 것은 괜찮다
  // 아직 사람 id가 없는 기록: API 키 이력(get_api_key_state의 events에 actor_id가 없다). id를 내려 주면 이 줄을 지운다.
  const NO_ID = new Set(['admin/ApiKeysPage.jsx']);
  const bad = [];
  for (const file of files.filter(f => !NO_ID.has(f.slice(ROOT.length)))) readFileSync(file, 'utf8').split('\n').forEach((line, index) => { if (RAW.test(line.replace(/<PersonLink[^>]*>[^<]*<\/PersonLink>/g, ''))) bad.push(`${file.slice(ROOT.length)}:${index + 1}`); });
  assert.deepEqual(bad, []);
});

test('담당 컨설턴트 문구는 ConsultantNames로 그린다(consultantText는 문자열이 꼭 필요한 곳만)', () => {
  const STRING_ONLY = new Set(['Workspace.jsx']); // 기업 상세 머리 글자·엑셀 내보내기용 문자열
  const bad = files.filter(file => !STRING_ONLY.has(file.slice(ROOT.length)) && /consultantText\(/.test(readFileSync(file, 'utf8')));
  assert.deepEqual(bad.map(file => file.slice(ROOT.length)), []);
  assert.doesNotMatch(read('Workspace.jsx'), /<td>\{consultantText\(/);
});

test('사람 이름이 나오는 화면은 사이드바 연결(PersonLink·PersonName·ConsultantNames·personClick)을 쓴다', () => {
  const MUST = {
    'ActivityLog.jsx': /<PersonName type="profile" id=\{head\.actor_id\}/,
    'OperationsDashboard.jsx': /<ConsultantNames company=\{company\}/,
    'Workspace.jsx': /<td><ConsultantNames company=\{company\}/,
    'WorkViews.jsx': /<ConsultantNames company=\{company\}/,
    'CompanyQuickPreview.jsx': /<ConsultantNames /,
    'CompanyDetailOverview.jsx': /<PersonLink type="consultant" id=\{item\.id\}>/,
    'AssignBoard.jsx': /cc-name"><b><PersonLink type="consultant"/,
    'ContactReveal.jsx': /<PersonName type="profile" id=\{item\.actor_id\}/,
    'PhoneConsultPanel.jsx': /<PersonName type="profile" id=\{item\.actor_id\}/,
    'ReportVersions.jsx': /<PersonName type="profile" id=\{item\.uploaded_by\}/,
    'consultant/ReportUploadPanel.jsx': /<PersonName type="profile" id=\{item\.uploaded_by\}/,
    'admin/KpiSettingsCard.jsx': /<PersonName type="profile" id=\{row\.actor_id\}/,
    'admin/AdminPages.jsx': /<PersonName type="profile" id=\{item\.user_id\}/,
    'admin/AccessMatrix.jsx': /<PersonLink type="profile" id=\{person\.id\}>/,
    'settlement/MonthlyReportMail.jsx': /<PersonName type="profile" id=\{row\.sent_by\}/,
    'settlement/SettlementSchedule.jsx': /<PersonName type="consultant" id=\{row\.consultantId\}/,
    'assign/ConsultantNotices.jsx': /<PersonName type="consultant" id=\{item\.consultant\.id\}/,
    'team/TeamBoard.jsx': /<PersonLink type="consultant" id=\{team\.head\.id\}>/,
    'team/TeamOverview.jsx': /<PersonLink type="consultant" id=\{team\.head\.id\}>/,
    'roster/ConsultantRoster.jsx': /<PersonName type="profile" id=\{row\.profile_id\}/,
    'outreach/RecruitTab.jsx': /<PersonLink type="contact" id=\{contact\.id\}>/,
    'OutreachView.jsx': /<PersonLink type="contact" id=\{contact\.id\}>/,
    'people/PersonCard.jsx': /usePersonClick\('profile', person\.id\)/,
    'people/PeopleView.jsx': /personClick\(panel, 'profile', person\.id\)/,
    'shell/CommandPalette.jsx': /panel\.openPerson\(\{ type: 'profile', id: p\.id \}\)/,
  };
  const missing = Object.entries(MUST).filter(([file, pattern]) => !pattern.test(read(file))).map(([file]) => file);
  assert.deepEqual(missing, []);
});

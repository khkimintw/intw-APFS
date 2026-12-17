import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanCcSettings, ccAdminList, resolveCcAdmins, ccSummaryOn, mergeCc, ccText, ccList, splitPseudoCc, ccSummaryMail, ccNotice, CC_MAX_TOTAL } from '../modules/outreachCc.js';
import { campaignPayload } from '../modules/outreach.js';
import { testRecipientAllowed } from '../modules/pseudoTestMail.js';

const A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222', C = '33333333-3333-4333-8333-333333333333';
const profiles = [
  { id: A, display_name: '관리자가', email: 'Admin.A@example.com', role: 'admin', approved: true, active: true },
  { id: B, display_name: '호스트나', email: 'host.b@example.com', role: 'host', approved: true, active: true },
  { id: C, display_name: '정지다', email: 'c@example.com', role: 'admin', approved: true, active: false },
  { id: 'x', display_name: '사용자', email: 'u@example.com', role: 'user', approved: true, active: true },
  { id: 'y', display_name: '메일없음', email: '', role: 'admin', approved: true, active: true },
];

test('ccAdminList: 승인·활성 host/admin 중 이메일 있는 분만, 소문자 주소', () => {
  const list = ccAdminList(profiles);
  assert.deepEqual(list.map(item => item.id).sort(), [A, B].sort());
  assert.equal(list.find(item => item.id === A).email, 'admin.a@example.com');
});

test('resolveCcAdmins: 없는(비활성) id는 missing', () => {
  const { found, missing } = resolveCcAdmins([A, C, A], ccAdminList(profiles));
  assert.deepEqual(found.map(item => item.id), [A]);
  assert.deepEqual(missing, [C]);
});

test('mergeCc: 기본 참조 먼저, 소문자·중복 제거, 받는 주소 제외, 개수 제한', () => {
  const admins = ccAdminList(profiles);
  const out = mergeCc({ to: 'host.b@example.com', base: ['Orig@Example.com'], admins, extra: ['orig@example.com', 'bad', 'x@ex.co'] });
  assert.deepEqual(out, ['orig@example.com', 'admin.a@example.com', 'x@ex.co']);
  const many = Array.from({ length: 20 }, (_, i) => `p${i}@ex.co`);
  assert.equal(mergeCc({ extra: many }).length, CC_MAX_TOTAL + 1);
  assert.equal(mergeCc({ extra: many, limit: 3 }).length, 3);
});

test('ccText/ccList: 쉼표 글로 저장·읽기(예전 한 주소 값도)', () => {
  assert.equal(ccText([]), null);
  assert.equal(ccText(['a@x.co', 'b@x.co']), 'a@x.co, b@x.co');
  assert.deepEqual(ccList('a@x.co, B@x.co'), ['a@x.co', 'b@x.co']);
  assert.deepEqual(ccList('old@x.co'), ['old@x.co']);
});

test('cleanCcSettings: 추가 주소 5개·합쳐 10명·주소 모양·모드', () => {
  assert.deepEqual(cleanCcSettings({ cc_extra: 'A@x.co, a@x.co; b@x.co' }).cc_extra, ['a@x.co', 'b@x.co']);
  assert.throws(() => cleanCcSettings({ cc_extra: ['nope'] }), /참조 주소/);
  assert.throws(() => cleanCcSettings({ cc_extra: Array.from({ length: 6 }, (_, i) => `e${i}@x.co`) }), /5개/);
  const ids = Array.from({ length: 8 }, (_, i) => `0000000${i}-0000-4000-8000-000000000000`);
  assert.throws(() => cleanCcSettings({ cc_admins: ids, cc_extra: ['a@x.co', 'b@x.co', 'c@x.co'] }), /10명/);
  assert.throws(() => cleanCcSettings({ cc_admins: ['drop table'] }), /관리자/);
  assert.equal(cleanCcSettings({ cc_summary: 'weird' }).cc_summary, 'auto');
  assert.equal(cleanCcSettings({ cc_summary: 'on' }).cc_summary, 'on');
});

test('campaignPayload: 참조 설정 검사(저장된 값과 합쳐 10명 제한)', () => {
  const out = campaignPayload({ settings: { cc_admins: [A, B, A], cc_extra: ['X@ex.co'], cc_summary: 'off' } });
  assert.deepEqual(out.settings.cc_admins, [A, B]);
  assert.deepEqual(out.settings.cc_extra, ['x@ex.co']);
  assert.equal(out.settings.cc_summary, 'off');
  const campaign = { settings: { cc_admins: Array.from({ length: 7 }, (_, i) => `0000000${i}-0000-4000-8000-000000000000`) } };
  assert.throws(() => campaignPayload({ settings: { cc_extra: ['a@x.co', 'b@x.co', 'c@x.co', 'd@x.co'] } }, campaign), /10명/);
  assert.throws(() => campaignPayload({ settings: { cc_extra: ['broken@'] } }), /참조 주소/);
  // 참조와 상관없는 저장은 그대로
  assert.equal(campaignPayload({ settings: { place: '서울' } }).settings.cc_admins, undefined);
});

test('ccSummaryOn: 자동은 5명 넘으면 요약, on/off는 그대로', () => {
  assert.equal(ccSummaryOn('auto', 5), false);
  assert.equal(ccSummaryOn('auto', 6), true);
  assert.equal(ccSummaryOn(undefined, 18), true);
  assert.equal(ccSummaryOn('off', 18), false);
  assert.equal(ccSummaryOn('on', 1), true);
});

test('가상 화면 참조: 허용된 테스트 주소만 실제, 나머지는 가상 처리', () => {
  const rule = { ownEmail: 'me@corp.example', configured: ['tester@example.org'], domain: 'intw.co.kr' };
  const { real, simulated } = splitPseudoCc(['me@corp.example', 'x@intw.co.kr', 'tester@example.org', 'vc@fund.example'], email => testRecipientAllowed(email, rule));
  assert.deepEqual(real, ['me@corp.example', 'x@intw.co.kr', 'tester@example.org']);
  assert.deepEqual(simulated, ['vc@fund.example']);
});

test('요약 메일·안내 문장', () => {
  const mail = ccSummaryMail({ round: '16회차', stepLabel: 'AC/VC 모집 1차', actor: '담당', rows: [
    { name: '가', recipient: 'a@x.co', subject: '안내', status: 'sent' },
    { name: '나', recipient: 'b@x.co', subject: '안내', status: 'failed', error: '거부' },
  ] });
  assert.match(mail.subject, /16회차 AC\/VC 모집 1차 · 보냄 1 · 실패 1/);
  assert.match(mail.text, /담당님이 보냈어요/);
  assert.match(mail.text, /2\. 나 b@x\.co — 실패: 거부/);
  assert.match(ccSummaryMail({ stepLabel: 's', rows: [], auto: true }).text, /자동 발송했어요/);
  assert.match(ccNotice({ adminCount: 2, extraCount: 1, recipients: 18 }), /메일 18통/);
  assert.match(ccNotice({ adminCount: 2, recipients: 18, summary: true }), /요약 메일 1통/);
  assert.equal(ccNotice({}), '');
});

test('가상 화면: 메일마다 참조 → 실참여자 참조 + 관리자 + 추가 주소, 없는 관리자는 막음', async () => {
  const { handlePseudoOutreach } = await import('../modules/pseudoOutreach.js');
  const d = { irEvents: [{ id: 'p-ir-9', kind: 'presentation', round_number: 9, starts_at: '2099-05-20T05:00:00Z' }], companies: [], notifications: [],
    profiles: [{ id: 'p-admin', display_name: '가상관리자', email: 'pa@example.invalid', role: 'admin', approved: true, active: true }] };
  const session = { pseudoMode: 'admin' };
  const call = (path, method = 'GET', body = {}) => handlePseudoOutreach(d, session, path, method, body).out;
  assert.deepEqual(call('/outreach-cc-admins').map(item => item.id), ['p-admin']);
  call('/outreach/p-ir-9');
  const c = call('/investor-contacts', 'POST', { name: '김가온', email: 'gaon@example.invalid', org: '가온벤처스' });
  const sent = call('/outreach/p-ir-9/send', 'POST', { step: 'acvc_r1', recipient_key: 'contact:' + c.id, subject: '안내', body: '본문', cc_per_mail: true, cc_admin_ids: ['p-admin'], cc_extra: ['Gaon@example.invalid', 'x@example.invalid'] });
  assert.equal(sent.cc, 'pa@example.invalid, x@example.invalid'); // 받는 주소는 참조에서 빠진다
  const plain = call('/outreach/p-ir-9/send', 'POST', { step: 'acvc_r1', recipient_key: 'contact:' + c.id, subject: '안내', body: '본문', again: true, cc_per_mail: false, cc_admin_ids: ['p-admin'] });
  assert.equal(plain.cc, null); // 요약 방식이면 메일마다 참조하지 않는다
  assert.throws(() => call('/outreach/p-ir-9/send', 'POST', { step: 'acvc_r1', recipient_key: 'contact:' + c.id, subject: '안내', body: '본문', again: true, cc_per_mail: true, cc_admin_ids: ['p-gone'] }), /사용 중이 아닌/);
});

test('DB: 참조 열 넓히기 + 자동 발송용 관리자 주소 함수', async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  const { readFile } = await import('node:fs/promises');
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create schema private;
      create table private.app_secrets(name text primary key, value text);
      insert into private.app_secrets values ('outreach_cron', 's3cret');
      create function private.check_cron(p_secret text) returns void language plpgsql as $q$ begin
        if not exists (select 1 from private.app_secrets where name = 'outreach_cron' and value = p_secret) then raise exception 'FORBIDDEN' using errcode = '42501'; end if; end $q$;
      create table public.profiles(id uuid primary key, display_name text, email text, role text, approved boolean, active boolean);
      create table public.outreach_messages(id uuid primary key default gen_random_uuid(), recipient text, status text, cc text);
      alter table public.outreach_messages add constraint outreach_messages_cc_check check (cc is null or length(cc) <= 240);
      insert into public.outreach_messages(recipient, status, cc) values ('a@x.co', 'sent', 'old@x.co');
    `);
    const sql = await readFile(new URL('../supabase/migrations/20261217220000_p1_outreach_admin_cc.sql', import.meta.url), 'utf8');
    await db.exec(sql); await db.exec(sql); // 두 번 적용해도 안전
    assert.equal((await db.query("select cc from public.outreach_messages where recipient = 'a@x.co'")).rows[0].cc, 'old@x.co');
    await db.query("insert into public.outreach_messages(recipient, status, cc) values ('b@x.co', 'pending', $1)", [Array.from({ length: 20 }, (_, i) => `person${i}@example.com`).join(', ')]);
    await db.exec(`insert into public.profiles values
      ('${A}', '관리자가', ' Admin.A@Example.com ', 'admin', true, true),
      ('${B}', '사용자', 'u@x.co', 'user', true, true),
      ('${C}', '정지', 'c@x.co', 'admin', true, false)`);
    const out = (await db.query('select public.outreach_cron_admin_cc($1, $2::uuid[]) as v', ['s3cret', [A, B, C]])).rows[0].v;
    assert.deepEqual(out, [{ id: A, name: '관리자가', email: 'admin.a@example.com' }]);
    await assert.rejects(db.query('select public.outreach_cron_admin_cc($1, $2::uuid[])', ['wrong', [A]]));
    const pending = (await db.query("select id from public.outreach_messages where recipient = 'b@x.co'")).rows[0].id;
    await db.query('select public.outreach_cron_set_cc($1, $2, $3)', ['s3cret', pending, 'z@x.co']);
    assert.equal((await db.query('select cc from public.outreach_messages where id = $1', [pending])).rows[0].cc, 'z@x.co');
  } finally { await db.close(); }
});

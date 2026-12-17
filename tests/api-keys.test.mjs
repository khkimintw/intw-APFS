import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { apiKeyProblem, scrubSecrets, claudeReadiness, API_KEY_NAMES, CLAUDE_MODELS, DEFAULT_CLAUDE_MODEL, keySetupSummary, checkBlockedReason, API_KEY_BY_NAME, isApiKeyName as isName } from '../modules/apiKeys.js';
import { getApiKey, apiKeyEnv, loadDbApiKeys, clearApiKeyCache, reportApiKeyUse, checkApiKey, API_KEY_CACHE_MS } from '../lib/server/apiKeys.js';
import { adminKeysRoute } from '../lib/server/adminKeysRoute.js';
import { runFeedbackClaudeJob, dispatchUrgentFeedback, screenshotUrlOk } from '../lib/server/feedbackClaude.js';
import { runFeedbackJobRequest, runKeyCheckRequest } from '../lib/server/keyJobs.js';
import { SUPABASE_URL } from '../lib/public-config.js';

// 시험용 가짜 값(실제 키 아님).
const FAKE_ANT = 'sk-ant-' + 'a'.repeat(40) + 'WXYZ';
const FAKE_GH = 'github_pat_' + 'b'.repeat(40);
const SECRET = 'f'.repeat(64);
class ApiError extends Error { constructor(status, code, message) { super(message); this.status = status; this.code = code; } }

function keyDb(values = {}, { fail = false, push = true, dispatched = true, setNames = null } = {}) {
  const calls = [];
  return {
    calls,
    rpc: async (fn, args) => {
      calls.push([fn, args]);
      if (fn === 'app_api_keys_for_job') return fail || args.p_secret !== SECRET ? { data: null, error: { code: '42501', message: 'FORBIDDEN' } } : { data: values, error: null };
      if (fn === 'admin_api_key_status') return { data: { keys: (setNames || Object.keys(values)).filter(isName).map(name => ({ name, is_set: true, last4: 'WXYZ', display: name === 'github_repo' ? values[name] : null, set_by_name: '관리자' })), events: [], push: { ready: push } }, error: null };
      if (fn === 'admin_api_key_request_check') return { data: { name: args.p_name, dispatched, requested_at: '2026-12-17T00:00:00Z' }, error: null };
      if (fn === 'admin_api_key_set') return { data: { name: args.p_name, is_set: true, fingerprint: '0123456789ab' }, error: null };
      if (fn === 'feedback_claude_begin') return { data: { state: 'started', id: 'f1', user_id: 'u', kind: 'bug', message: '표', page: '/admin/feedback' }, error: null };
      return { data: null, error: null };
    },
    storage: { from: () => ({ download: async () => ({ data: null, error: { message: 'none' } }) }) },
  };
}
beforeEach(() => clearApiKeyCache());

test('only allow-listed names with the right format are accepted, and errors never echo the value', () => {
  assert.deepEqual(API_KEY_NAMES, ['anthropic_api_key', 'github_token', 'github_repo', 'claude_model', 'openai_api_key']);
  assert.equal(apiKeyProblem('anthropic_api_key', FAKE_ANT), null);
  assert.equal(apiKeyProblem('anthropic_api_key', '  ' + FAKE_ANT + '  '), null);
  assert.match(apiKeyProblem('anthropic_api_key', 'sk-' + 'a'.repeat(40)), /sk-ant-/);
  assert.equal(apiKeyProblem('github_token', FAKE_GH), null);
  assert.equal(apiKeyProblem('github_token', 'ghp_' + 'c'.repeat(36)), null);
  assert.match(apiKeyProblem('github_token', 'token123'), /ghp_/);
  assert.equal(apiKeyProblem('github_repo', 'org/apfs-ir-calendar'), null);
  assert.ok(apiKeyProblem('github_repo', 'https://github.com/org/x'));
  assert.equal(apiKeyProblem('claude_model', 'claude-opus-5-5'), null);
  assert.ok(apiKeyProblem('claude_model', 'gpt-4'));
  assert.equal(apiKeyProblem('openai_api_key', 'sk-proj-' + 'd'.repeat(40)), null);
  assert.match(apiKeyProblem('service_role_key', 'x'), /지원하지 않는/);
  assert.ok(apiKeyProblem('anthropic_api_key', 'sk-ant-abc def' + 'a'.repeat(30)));
  for (const name of API_KEY_NAMES) { const problem = apiKeyProblem(name, 'sk-ant-short') || ''; assert.ok(!problem.includes('sk-ant-short')); }
});

test('scrubSecrets removes exact secrets and key-looking text', () => {
  const out = scrubSecrets(`bad key ${FAKE_ANT} and ${FAKE_GH} ghp_${'z'.repeat(36)} sk-proj-${'q'.repeat(30)}`, [FAKE_ANT]);
  assert.ok(!out.includes(FAKE_ANT) && !out.includes(FAKE_GH) && !/ghp_z|sk-proj-q/.test(out));
  assert.ok(scrubSecrets('x'.repeat(900)).length <= 300);
});

test('order: DB (Vault) value → server env → none, with a short cache', async () => {
  const env = { FEEDBACK_JOB_SECRET: SECRET, ANTHROPIC_API_KEY: 'env-anthropic', OPENAI_API_KEY: 'env-openai' };
  const db = keyDb({ anthropic_api_key: FAKE_ANT, not_allowed: 'x' });
  assert.deepEqual(await getApiKey(db, 'anthropic_api_key', { env }), { value: FAKE_ANT, source: 'db' });
  assert.deepEqual(await getApiKey(db, 'openai_api_key', { env }), { value: 'env-openai', source: 'env' });
  assert.deepEqual(await getApiKey(db, 'github_token', { env }), { value: '', source: null });
  assert.equal(db.calls.filter(([fn]) => fn === 'app_api_keys_for_job').length, 1, 'cached');
  const later = Date.now() + API_KEY_CACHE_MS + 1;
  await loadDbApiKeys(db, { env, now: later });
  assert.equal(db.calls.filter(([fn]) => fn === 'app_api_keys_for_job').length, 2, 'cache expires within 60s');
  const merged = await apiKeyEnv(db, env, { now: later });
  assert.equal(merged.ANTHROPIC_API_KEY, FAKE_ANT);
  assert.equal(merged.not_allowed, undefined);
  assert.equal(merged.__sources.anthropic_api_key, 'db');
  // 서버 비밀값이 없거나 틀리면 DB를 읽지 못하고 환경변수만 쓴다.
  clearApiKeyCache();
  assert.deepEqual(await getApiKey(keyDb({ anthropic_api_key: FAKE_ANT }), 'anthropic_api_key', { env: { ANTHROPIC_API_KEY: 'env-only' } }), { value: 'env-only', source: 'env' });
  clearApiKeyCache();
  const wrong = await apiKeyEnv(keyDb({ anthropic_api_key: FAKE_ANT }), { FEEDBACK_JOB_SECRET: 'e'.repeat(64) });
  assert.equal(wrong.__dbOk, false); assert.equal(wrong.ANTHROPIC_API_KEY, undefined);
  await assert.rejects(() => getApiKey(db, 'nope', { env }));
});

test('usage report never sends key material', async () => {
  const db = keyDb();
  await reportApiKeyUse(db, 'anthropic_api_key', { ok: false, error: 'Claude API 오류(401): invalid x-api-key ' + FAKE_ANT, env: { FEEDBACK_JOB_SECRET: SECRET }, secrets: [FAKE_ANT] });
  const [, args] = db.calls.find(([fn]) => fn === 'app_api_key_report');
  assert.ok(!JSON.stringify({ ...args, p_secret: '' }).includes(FAKE_ANT));
  assert.match(args.p_error, /401/);
});

test('admin route: only host/admin, status never includes values, set validates first', async () => {
  const env = { FEEDBACK_JOB_SECRET: SECRET, OPENAI_API_KEY: 'sk-envonly-' + 'e'.repeat(30) };
  const db = keyDb({ anthropic_api_key: FAKE_ANT, github_token: FAKE_GH, github_repo: 'o/r' });
  for (const role of ['user', undefined]) await assert.rejects(() => adminKeysRoute({ db, profile: { role }, method: 'GET', path: ['admin-keys'], ApiError, env }), error => error.status === 403);
  const { data } = await adminKeysRoute({ db, profile: { role: 'admin' }, method: 'GET', path: ['admin-keys'], ApiError, env });
  const text = JSON.stringify(data);
  assert.ok(!text.includes(FAKE_ANT) && !text.includes(FAKE_GH) && !text.includes(env.OPENAI_API_KEY));
  assert.equal(data.keys.find(row => row.name === 'openai_api_key').source, 'env');
  assert.equal(data.claude.mode, 'pr');
  assert.equal(data.site_reads_db, true);
  assert.equal(data.can_run, true);
  await assert.rejects(() => adminKeysRoute({ db, profile: { role: 'host' }, method: 'PUT', path: ['admin-keys', 'anthropic_api_key'], readJson: async () => ({ value: 'oops' }), ApiError, env }), error => error.status === 400);
  await assert.rejects(() => adminKeysRoute({ db, profile: { role: 'host' }, method: 'PUT', path: ['admin-keys', 'service_role'], readJson: async () => ({ value: 'x' }), ApiError, env }), error => error.status === 404);
  const saved = await adminKeysRoute({ db, profile: { role: 'host' }, method: 'PUT', path: ['admin-keys', 'anthropic_api_key'], readJson: async () => ({ value: FAKE_ANT }), ApiError, env });
  assert.ok(!JSON.stringify(saved).includes(FAKE_ANT));
  assert.equal(db.calls.filter(([fn]) => fn === 'admin_api_key_set').length, 1);
});

test('readiness text: off without key or without any way to run, proposal-only without GitHub, PR with GitHub', () => {
  assert.equal(claudeReadiness({ anthropic_api_key: 'db' }, false).mode, 'off');
  assert.equal(claudeReadiness({}, true).mode, 'off');
  assert.equal(claudeReadiness({ anthropic_api_key: 'db' }, true).mode, 'proposal');
  assert.equal(claudeReadiness({ anthropic_api_key: 'env', github_token: 'db', github_repo: 'db' }, true).mode, 'pr');
});

test('connection check sends one minimal authenticated GET and records the result', async () => {
  const env = { FEEDBACK_JOB_SECRET: SECRET };
  const db = keyDb({ anthropic_api_key: FAKE_ANT, github_token: FAKE_GH, github_repo: 'o/r' });
  const seen = [];
  const fetchImpl = async (url, init) => { seen.push([url, init]); return { ok: !url.includes('github'), status: url.includes('github') ? 401 : 200, json: async () => ({ message: 'Bad credentials ' + FAKE_GH }) }; };
  const ok = await checkApiKey(db, 'anthropic_api_key', { env, fetchImpl });
  assert.equal(ok.ok, true);
  assert.equal(seen[0][0], 'https://api.anthropic.com/v1/models?limit=1');
  assert.equal(seen[0][1].method, 'GET');
  const bad = await checkApiKey(db, 'github_token', { env, fetchImpl });
  assert.equal(bad.ok, false);
  assert.equal(seen[1][0], 'https://api.github.com/repos/o/r');
  assert.ok(!bad.message.includes(FAKE_GH));
  const reports = db.calls.filter(([fn]) => fn === 'app_api_key_report').map(([, args]) => args);
  assert.deepEqual(reports.map(args => [args.p_name, args.p_ok, args.p_check]), [['anthropic_api_key', true, true], ['github_token', false, true]]);
  assert.ok(!JSON.stringify(reports.map(args => ({ ...args, p_secret: '' }))).includes(FAKE_GH));
});

test('Claude job uses the key saved by the admin (DB) instead of env', async () => {
  const db = keyDb({ anthropic_api_key: FAKE_ANT });
  const seen = [];
  const fetchImpl = async (url, init) => { seen.push(init.headers['x-api-key']); return { ok: true, json: async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ summary: 's', proposal: 'p', risk: 'low', edits: [], migration_sql: 'alter table public.x add column if not exists y text;' }) }] }) }; };
  const result = await runFeedbackClaudeJob({ db, id: 'f1', env: { FEEDBACK_JOB_SECRET: SECRET, ANTHROPIC_API_KEY: 'sk-ant-env' }, fetchImpl, readLocal: async () => 'x' });
  assert.equal(result.state, 'proposed');
  assert.deepEqual(seen, [FAKE_ANT]);
  const finish = db.calls.find(([fn]) => fn === 'feedback_claude_finish')[1];
  assert.match(finish.p_patch, /DB 변경 제안/);
  assert.match(finish.p_summary, /운영 DB에는 적용하지 않았어요/);
});

// Pseudo(가상 화면): 같은 모양, 값은 어디에도 남지 않는다.
const store = new Map();
globalThis.window = globalThis.window || {};
globalThis.localStorage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) };
const { pseudoRequest } = await import('../modules/pseudoApi.js');

test('pseudo: admin sees fake statuses, saving stores nothing real, others are blocked', () => {
  store.clear();
  const admin = { pseudoMode: 'admin' };
  const first = pseudoRequest(admin, '/admin-keys');
  assert.equal(first.pseudo, true);
  assert.equal(first.keys.length, API_KEY_NAMES.length);
  assert.equal(first.can_run, true);
  assert.throws(() => pseudoRequest(admin, '/admin-keys/openai_api_key', { method: 'PUT', body: { value: 'nope' } }));
  const typed = 'sk-proj-' + 'p'.repeat(40) + 'LAST';
  pseudoRequest(admin, '/admin-keys/openai_api_key', { method: 'PUT', body: { value: typed } });
  const after = pseudoRequest(admin, '/admin-keys');
  assert.equal(after.keys.find(row => row.name === 'openai_api_key').is_set, true);
  for (const value of store.values()) assert.ok(!value.includes(typed) && !value.includes('LAST'));
  assert.ok(!JSON.stringify(after).includes(typed));
  assert.equal(pseudoRequest(admin, '/admin-keys/openai_api_key/check', { method: 'POST' }).pseudo, true);
  pseudoRequest(admin, '/admin-keys/openai_api_key', { method: 'DELETE' });
  assert.equal(pseudoRequest(admin, '/admin-keys').keys.find(row => row.name === 'openai_api_key').is_set, false);
  assert.throws(() => pseudoRequest({ pseudoMode: 'user' }, '/admin-keys'));
});


// ── Vercel 비밀값 없이: DB가 사이트 작업 주소를 부르는 방식 ──
const req = (body, secret) => new Request('https://site.test/api/v1/x', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(secret !== undefined ? { 'x-feedback-secret': secret } : {}) }, body: JSON.stringify(body) });

test('status without FEEDBACK_JOB_SECRET: sources come from DB status, push makes it runnable, nothing is red', async () => {
  const env = { OPENAI_API_KEY: 'sk-envonly-' + 'e'.repeat(30) }; // 서버 비밀값 없음
  const db = keyDb({ anthropic_api_key: FAKE_ANT, github_token: FAKE_GH, github_repo: 'o/r' });
  const { data } = await adminKeysRoute({ db, profile: { role: 'admin' }, method: 'GET', path: ['admin-keys'], ApiError, env });
  assert.equal(db.calls.filter(([fn]) => fn === 'app_api_keys_for_job').length, 0, 'no secret → never tries to read values');
  assert.equal(data.keys.find(row => row.name === 'anthropic_api_key').source, 'db');
  assert.equal(data.keys.find(row => row.name === 'openai_api_key').source, 'env');
  assert.equal(data.push_ready, true); assert.equal(data.site_reads_db, false); assert.equal(data.can_run, true);
  assert.equal(data.claude.mode, 'pr');
  assert.ok(!('job_secret_ok' in data));
  assert.ok(!JSON.stringify(data).includes('FEEDBACK_JOB_SECRET'));
  clearApiKeyCache();
  const off = (await adminKeysRoute({ db: keyDb({ anthropic_api_key: FAKE_ANT }, { push: false }), profile: { role: 'host' }, method: 'GET', path: ['admin-keys'], ApiError, env: {} })).data;
  assert.equal(off.claude.mode, 'off'); assert.match(off.claude.text, /DB 업데이트/);
});

test('connection check without secret: DB-saved key → DB is asked (pending), env-only key → checked here', async () => {
  const env = { OPENAI_API_KEY: 'sk-envonly-' + 'e'.repeat(30) };
  const seen = [];
  const fetchImpl = async url => { seen.push(url); return { ok: true, status: 200, json: async () => ({}) }; };
  const db = keyDb({ anthropic_api_key: FAKE_ANT, claude_model: 'claude-opus-5-5', github_repo: 'o/r' });
  const pending = (await adminKeysRoute({ db, profile: { role: 'admin' }, method: 'POST', path: ['admin-keys', 'anthropic_api_key', 'check'], ApiError, env, fetchImpl })).data;
  assert.equal(pending.pending, true); assert.equal(pending.requested_at, '2026-12-17T00:00:00Z');
  assert.deepEqual(db.calls.filter(([fn]) => fn === 'admin_api_key_request_check').map(([, args]) => args), [{ p_name: 'anthropic_api_key' }]);
  assert.equal(seen.length, 0, 'site sends nothing itself');
  const inline = (await adminKeysRoute({ db, profile: { role: 'admin' }, method: 'POST', path: ['admin-keys', 'openai_api_key', 'check'], ApiError, env, fetchImpl })).data;
  assert.equal(inline.ok, true); assert.equal(inline.source, 'env');
  assert.deepEqual(seen, ['https://api.openai.com/v1/models?limit=1']);
  // GitHub 토큰은 환경변수, 저장소는 DB(비밀 아님): 상태에 보이는 저장소 이름으로 바로 확인한다.
  const repoSeen = [];
  const out = (await adminKeysRoute({ db, profile: { role: 'admin' }, method: 'POST', path: ['admin-keys', 'github_token', 'check'], ApiError, env: { GITHUB_TOKEN: FAKE_GH }, fetchImpl: async url => { repoSeen.push(url); return { ok: true, status: 200, json: async () => ({}) }; } })).data;
  assert.equal(out.ok, true); assert.deepEqual(repoSeen, ['https://api.github.com/repos/o/r']);
  // DB가 부를 수 없으면 분명하게 알려 준다.
  const notReady = (await adminKeysRoute({ db: keyDb({ anthropic_api_key: FAKE_ANT }, { dispatched: false }), profile: { role: 'admin' }, method: 'POST', path: ['admin-keys', 'anthropic_api_key', 'check'], ApiError, env: {}, fetchImpl })).data;
  assert.equal(notReady.ok, false); assert.match(notReady.message, /준비되지 않았어요/);
});

test('check-run job: header secret is only passed to DB functions; wrong/missing secret → 403 and no outside request', async () => {
  const seen = [];
  const fetchImpl = async (url, init) => { seen.push([url, init.headers]); return { ok: false, status: 401, json: async () => ({ error: { message: 'invalid x-api-key ' + FAKE_ANT } }) }; };
  const db = keyDb({ anthropic_api_key: FAKE_ANT });
  const res = await runKeyCheckRequest(req({ name: 'anthropic_api_key' }, SECRET), { env: {}, fetchImpl, makeDb: () => db });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(body, { name: 'anthropic_api_key', ok: false });
  assert.equal(seen.length, 1);
  const report = db.calls.find(([fn]) => fn === 'app_api_key_report')[1];
  assert.equal(report.p_secret, SECRET); assert.equal(report.p_check, true); assert.equal(report.p_ok, false);
  assert.ok(!report.p_error.includes(FAKE_ANT));
  clearApiKeyCache();
  const bad = await runKeyCheckRequest(req({ name: 'anthropic_api_key' }, 'e'.repeat(64)), { env: {}, fetchImpl, makeDb: () => keyDb({ anthropic_api_key: FAKE_ANT }) });
  assert.equal(bad.status, 403);
  assert.equal((await runKeyCheckRequest(req({ name: 'anthropic_api_key' }), { env: {}, fetchImpl, makeDb: () => db })).status, 403);
  assert.equal((await runKeyCheckRequest(req({ name: 'service_role' }, SECRET), { env: {}, fetchImpl, makeDb: () => db })).status, 400);
  assert.equal(seen.length, 1, 'no extra outside requests');
  // 키가 없다는 결과도 기록한다(화면이 기다리고 있으므로).
  clearApiKeyCache();
  const noKey = keyDb({ claude_model: 'claude-opus-5-5' });
  await runKeyCheckRequest(req({ name: 'claude_model' }, SECRET), { env: {}, fetchImpl, makeDb: () => noKey });
  const missing = noKey.calls.find(([fn]) => fn === 'app_api_key_report')[1];
  assert.equal(missing.p_name, 'claude_model'); assert.equal(missing.p_ok, false); assert.match(missing.p_error, /Anthropic/);
});

test('feedback job: uses the header secret (no env), normal runs keep the daily limit, admin retries do not', async () => {
  const db = keyDb({ anthropic_api_key: FAKE_ANT });
  const keys = [];
  const fetchImpl = async (url, init) => { keys.push(init.headers['x-api-key']); return { ok: true, json: async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ summary: 's', proposal: 'p', risk: 'low', edits: [] }) }] }) }; };
  const id = '11111111-2222-4333-8444-555555555555';
  const res = await runFeedbackJobRequest(req({ id, force: false }, SECRET), { env: {}, fetchImpl, makeDb: () => db });
  assert.equal(res.status, 200); assert.equal((await res.json()).state, 'proposed');
  assert.deepEqual(keys, [FAKE_ANT]);
  const begin = db.calls.find(([fn]) => fn === 'feedback_claude_begin')[1];
  assert.equal(begin.p_secret, SECRET); assert.equal(begin.p_daily_limit, 5);
  assert.equal(db.calls.find(([fn]) => fn === 'feedback_claude_finish')[1].p_secret, SECRET);
  clearApiKeyCache();
  const forced = keyDb({ anthropic_api_key: FAKE_ANT });
  await runFeedbackJobRequest(req({ id, force: true }, SECRET), { env: {}, fetchImpl, makeDb: () => forced });
  assert.equal(forced.calls.find(([fn]) => fn === 'feedback_claude_begin')[1].p_daily_limit, null);
  assert.equal((await runFeedbackJobRequest(req({ id: 'nope' }, SECRET), { env: {}, fetchImpl, makeDb: () => db })).status, 400);
  assert.equal((await runFeedbackJobRequest(req({ id }), { env: {}, fetchImpl, makeDb: () => db })).status, 403);
  // 비밀값이 틀리면 DB 함수가 FORBIDDEN → 403
  const denied = { rpc: async () => ({ data: null, error: { code: '42501' } }), storage: db.storage };
  assert.equal((await runFeedbackJobRequest(req({ id }, 'e'.repeat(64)), { env: {}, fetchImpl, makeDb: () => denied })).status, 403);
});

test('dispatch: asks the DB to call the site, passes only a Supabase signed screenshot link, falls back when the migration is missing', async () => {
  const signed = SUPABASE_URL + '/storage/v1/object/sign/feedback/u/shot-1.png?token=abc';
  assert.equal(screenshotUrlOk(signed), true);
  assert.equal(screenshotUrlOk('https://evil.example/storage/v1/object/sign/feedback/x'), false);
  assert.equal(screenshotUrlOk(SUPABASE_URL + '/storage/v1/object/sign/other/x'), false);
  const calls = [];
  const db = { rpc: async (fn, args) => { calls.push([fn, args]); return { data: { state: 'queued', dispatched: true }, error: null }; },
    storage: { from: bucket => ({ createSignedUrl: async (path, ttl) => ({ data: { signedUrl: bucket === 'feedback' && ttl === 3600 ? signed : null } }) }) } };
  assert.deepEqual(await dispatchUrgentFeedback({ db, id: 'f1', screenshotPath: 'u/shot-1.png' }), { dispatched: true, busy: false });
  assert.deepEqual(calls[0], ['feedback_claude_dispatch', { p_id: 'f1', p_shot_url: signed }]);
  await dispatchUrgentFeedback({ db, id: 'f1', force: true });
  assert.deepEqual(calls[1], ['feedback_claude_request', { p_id: 'f1', p_shot_url: null }]);
  const old = { rpc: async () => ({ data: null, error: { code: 'PGRST202' } }) };
  assert.deepEqual(await dispatchUrgentFeedback({ db: old, id: 'f1' }), { dispatched: false, missing: true });
});

test('setup summary, model list and disabled-check reasons', () => {
  assert.deepEqual(CLAUDE_MODELS.map(model => model.id), ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-fable-5-2']);
  assert.equal(DEFAULT_CLAUDE_MODEL, 'claude-opus-5-5');
  for (const model of CLAUDE_MODELS) assert.equal(apiKeyProblem('claude_model', model.id), null);
  const empty = keySetupSummary({ keys: [{ name: 'github_repo', is_set: true, source: 'db' }, { name: 'openai_api_key', is_set: false, source: 'env' }], claude: claudeReadiness({ github_repo: 'db', openai_api_key: 'env' }, true) });
  assert.deepEqual(empty.steps.map(step => step.state), ['todo', 'todo', 'done']);
  assert.equal(empty.steps[2].text, '서버 환경변수 사용 중');
  assert.match(empty.steps[1].text, /저장소만/);
  assert.equal(empty.headline.tone, 'muted');
  assert.equal(empty.headline.text, '긴급 의견 자동 개선: 꺼짐 — Claude 키를 넣으면 켜져요.');
  const ready = keySetupSummary({ keys: [{ name: 'anthropic_api_key', is_set: true, source: 'db', last_check_ok: true }, { name: 'github_token', is_set: true, source: 'db' }, { name: 'github_repo', is_set: true, source: 'db' }, { name: 'openai_api_key', source: 'env' }],
    claude: claudeReadiness({ anthropic_api_key: 'db', github_token: 'db', github_repo: 'db', openai_api_key: 'env' }, true) });
  assert.deepEqual(ready.steps.map(step => step.state), ['done', 'done', 'done']);
  assert.equal(ready.headline.tone, 'ok'); assert.match(ready.headline.text, /켜짐 · 초안 PR까지/);
  const failed = keySetupSummary({ keys: [{ name: 'anthropic_api_key', is_set: true, source: 'db', last_check_at: 'x', last_check_ok: false }] });
  assert.equal(failed.steps[0].state, 'fail', 'red only for a real failed check');
  const rows = { github_repo: { is_set: true } };
  assert.match(checkBlockedReason(API_KEY_BY_NAME.claude_model, rows.claude_model, rows), /Claude 키/);
  assert.match(checkBlockedReason(API_KEY_BY_NAME.github_repo, rows.github_repo, rows), /GitHub 토큰/);
  assert.match(checkBlockedReason(API_KEY_BY_NAME.openai_api_key, undefined, rows), /먼저 저장/);
  assert.equal(checkBlockedReason(API_KEY_BY_NAME.openai_api_key, { source: 'env' }, { openai_api_key: { source: 'env' } }), null);
});

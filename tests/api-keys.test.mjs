import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { apiKeyProblem, scrubSecrets, claudeReadiness, API_KEY_NAMES } from '../modules/apiKeys.js';
import { getApiKey, apiKeyEnv, loadDbApiKeys, clearApiKeyCache, reportApiKeyUse, checkApiKey, API_KEY_CACHE_MS } from '../lib/server/apiKeys.js';
import { adminKeysRoute } from '../lib/server/adminKeysRoute.js';
import { runFeedbackClaudeJob } from '../lib/server/feedbackClaude.js';

// 시험용 가짜 값(실제 키 아님).
const FAKE_ANT = 'sk-ant-' + 'a'.repeat(40) + 'WXYZ';
const FAKE_GH = 'github_pat_' + 'b'.repeat(40);
const SECRET = 'f'.repeat(64);
class ApiError extends Error { constructor(status, code, message) { super(message); this.status = status; this.code = code; } }

function keyDb(values = {}, { fail = false } = {}) {
  const calls = [];
  return {
    calls,
    rpc: async (fn, args) => {
      calls.push([fn, args]);
      if (fn === 'app_api_keys_for_job') return fail || args.p_secret !== SECRET ? { data: null, error: { code: '42501', message: 'FORBIDDEN' } } : { data: values, error: null };
      if (fn === 'admin_api_key_status') return { data: { keys: [{ name: 'anthropic_api_key', is_set: true, last4: 'WXYZ', set_by_name: '관리자' }], events: [] }, error: null };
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
  assert.equal(data.job_secret_ok, true);
  await assert.rejects(() => adminKeysRoute({ db, profile: { role: 'host' }, method: 'PUT', path: ['admin-keys', 'anthropic_api_key'], readJson: async () => ({ value: 'oops' }), ApiError, env }), error => error.status === 400);
  await assert.rejects(() => adminKeysRoute({ db, profile: { role: 'host' }, method: 'PUT', path: ['admin-keys', 'service_role'], readJson: async () => ({ value: 'x' }), ApiError, env }), error => error.status === 404);
  const saved = await adminKeysRoute({ db, profile: { role: 'host' }, method: 'PUT', path: ['admin-keys', 'anthropic_api_key'], readJson: async () => ({ value: FAKE_ANT }), ApiError, env });
  assert.ok(!JSON.stringify(saved).includes(FAKE_ANT));
  assert.equal(db.calls.filter(([fn]) => fn === 'admin_api_key_set').length, 1);
});

test('readiness text: off without secret or key, proposal-only without GitHub, PR with GitHub', () => {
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

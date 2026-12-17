// 서버 전용: 관리자 > 연동 키에서 저장한 API 키를 꺼내 쓴다. 브라우저 코드에서 import 하지 않는다.
// 순서: DB(Vault, 관리자가 넣은 값) → 서버 환경변수(예전 방식) → 없음.
// DB 값은 서버 비밀값(FEEDBACK_JOB_SECRET)이 맞아야 꺼낼 수 있다(app_api_keys_for_job). 서비스 키는 쓰지 않는다.
// 값은 로그·오류 문장·응답 어디에도 남기지 않는다.
import { API_KEYS, API_KEY_BY_NAME, isApiKeyName, scrubSecrets } from '../../modules/apiKeys.js';

export const API_KEY_CACHE_MS = 60000;
let cache = { at: 0, secret: '', values: null, ok: false };

export function jobSecret(env = process.env) { const value = String(env.FEEDBACK_JOB_SECRET || '').trim(); return value.length >= 32 ? value : ''; }
export function clearApiKeyCache() { cache = { at: 0, secret: '', values: null, ok: false }; }

// DB에 저장된 값 전체(짧게 기억). 실패하면(마이그레이션 전·비밀값 불일치) 빈 값 + ok=false.
export async function loadDbApiKeys(db, { env = process.env, now = Date.now() } = {}) {
  const secret = jobSecret(env);
  if (!secret || !db?.rpc) return { values: {}, ok: false };
  if (cache.values && cache.secret === secret && now - cache.at < API_KEY_CACHE_MS) return { values: cache.values, ok: cache.ok };
  let values = {}, ok = false;
  try {
    const { data, error } = await db.rpc('app_api_keys_for_job', { p_secret: secret });
    if (!error && data && typeof data === 'object' && !Array.isArray(data)) {
      ok = true;
      for (const [name, value] of Object.entries(data)) if (isApiKeyName(name) && typeof value === 'string' && value.trim()) values[name] = value.trim();
    }
  } catch { /* 연결 실패: 환경변수로 */ }
  cache = { at: now, secret, values, ok };
  return { values, ok };
}

// 이름 하나: { value, source: 'db' | 'env' | null }
export async function getApiKey(db, name, { env = process.env, now } = {}) {
  if (!isApiKeyName(name)) throw new Error('unknown api key name');
  const { values } = await loadDbApiKeys(db, { env, now });
  if (values[name]) return { value: values[name], source: 'db' };
  const fromEnv = String(env[API_KEY_BY_NAME[name].env] || '').trim();
  return fromEnv ? { value: fromEnv, source: 'env' } : { value: '', source: null };
}

// 예전 코드(환경변수 이름으로 읽는 곳)에 그대로 넘길 수 있게, DB 값을 환경변수 이름으로 덮은 사본을 만든다.
export async function apiKeyEnv(db, env = process.env, opts = {}) {
  const { values, ok } = await loadDbApiKeys(db, { env, ...opts });
  const merged = { ...env };
  const sources = {};
  for (const item of API_KEYS) {
    if (values[item.name]) { merged[item.env] = values[item.name]; sources[item.name] = 'db'; }
    else sources[item.name] = String(env[item.env] || '').trim() ? 'env' : null;
  }
  return Object.defineProperties(merged, { __sources: { value: sources, enumerable: false }, __dbOk: { value: ok, enumerable: false } });
}

// 사용 결과 기록(성공은 이름당 5분에 한 번만). 실패해도 본 작업은 계속한다.
const lastOkReport = new Map();
export async function reportApiKeyUse(db, name, { ok, error = '', check = false, env = process.env, secrets = [], now = Date.now() } = {}) {
  const secret = jobSecret(env);
  if (!secret || !db?.rpc || !isApiKeyName(name)) return;
  if (ok && !check) { if (now - (lastOkReport.get(name) || 0) < 300000) return; lastOkReport.set(name, now); }
  try { await db.rpc('app_api_key_report', { p_secret: secret, p_name: name, p_ok: !!ok, p_error: ok ? null : scrubSecrets(error, [...secrets, secret]), p_check: !!check }); } catch { /* 기록 실패는 무시 */ }
}

// '연결 확인': 가장 작은 인증 요청 하나만 보낸다(돈이 드는 생성 요청은 하지 않는다).
export async function checkApiKey(db, name, { env = process.env, fetchImpl = fetch } = {}) {
  if (!isApiKeyName(name)) throw new Error('unknown api key name');
  const merged = await apiKeyEnv(db, env);
  const anthropic = String(merged.ANTHROPIC_API_KEY || '').trim(), openai = String(merged.OPENAI_API_KEY || '').trim();
  const token = String(merged.GITHUB_TOKEN || '').trim(), repo = String(merged.GITHUB_REPO || '').trim();
  const model = String(merged.CLAUDE_MODEL || '').trim();
  const secrets = [anthropic, openai, token];
  const get = async (url, headers) => {
    const response = await fetchImpl(url, { method: 'GET', headers, signal: AbortSignal.timeout(15000) });
    const data = await response.json().catch(() => null);
    return { ok: response.ok, status: response.status, message: String(data?.error?.message || data?.message || '').slice(0, 160) };
  };
  const anthropicHeaders = { 'x-api-key': anthropic, 'anthropic-version': '2023-06-01' };
  const githubHeaders = { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'feedback-fix-bot' };
  let outcome;
  try {
    if (name === 'anthropic_api_key') outcome = anthropic ? await get('https://api.anthropic.com/v1/models?limit=1', anthropicHeaders) : { missing: 'Anthropic 키' };
    else if (name === 'claude_model') outcome = !anthropic ? { missing: 'Anthropic 키' } : await get('https://api.anthropic.com/v1/models/' + encodeURIComponent(model || 'claude-opus-5-5'), anthropicHeaders);
    else if (name === 'openai_api_key') outcome = openai ? await get('https://api.openai.com/v1/models?limit=1', { Authorization: 'Bearer ' + openai }) : { missing: 'OpenAI 키' };
    else if (!token) outcome = { missing: 'GitHub 토큰' };
    else if (name === 'github_repo' || repo) {
      if (!/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(repo)) outcome = { missing: 'GitHub 저장소' };
      else { outcome = await get('https://api.github.com/repos/' + repo, githubHeaders); if (outcome.status === 404) outcome.message = '저장소를 찾지 못했거나 이 토큰에 권한이 없어요.'; }
    } else outcome = await get('https://api.github.com/user', githubHeaders);
  } catch (error) {
    outcome = { ok: false, status: 0, message: error?.name === 'TimeoutError' ? '응답 시간이 초과됐어요.' : '서비스에 연결하지 못했어요.' };
  }
  if (outcome.missing) return { name, ok: false, message: `${outcome.missing}가 아직 없어요.` };
  const message = outcome.ok ? '연결됐어요.' : scrubSecrets(`확인 실패(${outcome.status || '연결 오류'})${outcome.message ? ': ' + outcome.message : ''}`, secrets);
  const source = merged.__sources[name];
  if (source === 'db') await reportApiKeyUse(db, name, { ok: outcome.ok, error: message, check: true, env, secrets });
  return { name, ok: outcome.ok, message, source };
}

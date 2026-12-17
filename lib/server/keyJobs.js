// DB가 부르는 사이트 작업 주소 두 개(로그인 없음). 예약 실행(/api/cron/outreach)과 같은 방식이다.
//   POST /api/v1/feedback-job          body { id, force, shot_url }  → 긴급 의견 Claude 작업
//   POST /api/v1/admin-keys/check-run  body { name }                 → 연동 키 연결 확인
// 헤더 x-feedback-secret 값은 DB(pg_net)가 private.app_secrets에서 꺼내 붙인다. 여기서는 그 값을 믿지 않고
// '비밀값을 확인하는 DB 함수'(feedback_claude_begin/finish, app_api_keys_for_job, app_api_key_report)에 그대로 넘길 뿐이다.
// 값이 틀리면 DB 함수가 FORBIDDEN을 내고, 아무것도 읽거나 쓰지 않는다. 비밀값·키는 응답·로그에 남기지 않는다.
import { createClient } from '@supabase/supabase-js';
import { SUPABASE_URL, SUPABASE_KEY } from '../public-config.js';
import { URGENT_DAILY_LIMIT } from '../../modules/feedback.js';
import { isApiKeyName } from '../../modules/apiKeys.js';
import { headerSecret, loadDbApiKeys, checkApiKey, clearApiKeyCache } from './apiKeys.js';
import { runFeedbackClaudeJob } from './feedbackClaude.js';

const anonDb = () => createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function readBody(request) {
  try { const text = await request.text(); return text.length > 8192 ? null : JSON.parse(text || '{}'); } catch { return null; }
}

export async function runFeedbackJobRequest(request, { env = process.env, fetchImpl = fetch, makeDb = anonDb } = {}) {
  const secret = headerSecret(request.headers.get('x-feedback-secret'));
  if (!secret) return json({ error: 'FORBIDDEN' }, 403);
  const body = await readBody(request);
  if (!body || !UUID.test(String(body.id || ''))) return json({ error: 'BAD_REQUEST' }, 400);
  try {
    const result = await runFeedbackClaudeJob({ db: makeDb(), id: body.id, env, fetchImpl, secret, shotUrl: typeof body.shot_url === 'string' ? body.shot_url : null,
      dailyLimit: body.force === true ? null : URGENT_DAILY_LIMIT });
    return json({ state: result.state });
  } catch (error) {
    if (error?.code === '42501') return json({ error: 'FORBIDDEN' }, 403);
    return json({ error: 'JOB_FAILED' }, 500);
  }
}

export async function runKeyCheckRequest(request, { env = process.env, fetchImpl = fetch, makeDb = anonDb } = {}) {
  const secret = headerSecret(request.headers.get('x-feedback-secret'));
  if (!secret) return json({ error: 'FORBIDDEN' }, 403);
  const body = await readBody(request);
  if (!body || !isApiKeyName(body.name)) return json({ error: 'BAD_REQUEST' }, 400);
  const db = makeDb();
  clearApiKeyCache();
  // 비밀값이 맞는지 먼저 확인(틀리면 키를 못 꺼낸다 → 아무 요청도 보내지 않는다).
  const { ok } = await loadDbApiKeys(db, { env, secret });
  if (!ok) return json({ error: 'FORBIDDEN' }, 403);
  const result = await checkApiKey(db, body.name, { env, fetchImpl, secret, reportAlways: true });
  clearApiKeyCache();
  return json({ name: result.name, ok: result.ok });
}

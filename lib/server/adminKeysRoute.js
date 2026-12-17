// 관리자 > 연동 키 API(/api/v1/admin-keys). 소유자·관리자만. 값은 받기만 하고 절대 돌려주지 않는다.
//   GET    /admin-keys               상태(설정됨·마지막 4자리·누가/언제·마지막 사용/오류) + 긴급 의견 자동 개선 준비 상태
//   PUT    /admin-keys/{name}        새 값 저장(Vault)          body: { value }
//   DELETE /admin-keys/{name}        지우기
//   POST   /admin-keys/{name}/check  연결 확인(최소 인증 요청 하나)
//          DB에 저장된 키는 이 요청(로그인한 관리자)에서 못 꺼내므로, DB에 확인을 맡긴다(admin_api_key_request_check →
//          DB가 /api/v1/admin-keys/check-run 호출 → 결과는 상태의 last_check_*). 응답: { pending: true, requested_at }.
//          환경변수 키만 쓰는 경우나 FEEDBACK_JOB_SECRET이 있으면 여기서 바로 확인한다.
import { API_KEYS, apiKeyProblem, isApiKeyName, claudeReadiness } from '../../modules/apiKeys.js';
import { apiKeyEnv, checkApiKey, clearApiKeyCache, jobSecret } from './apiKeys.js';

// ApiError는 api.js에서 넘겨받는다(contracts.js는 확장자 없는 import라 node 시험에서 바로 못 읽음).
function keyFailure(ApiError, error) {
  if (error?.code === 'PGRST202' || error?.code === '42883') throw new ApiError(503, 'KEYS_NOT_READY', '연동 키 저장소가 아직 준비되지 않았어요(DB 마이그레이션 필요).');
  if (error?.code === '42501') throw new ApiError(403, 'FORBIDDEN', '연동 키는 소유자·관리자만 관리할 수 있어요.');
  if (error?.code === '22023') throw new ApiError(400, 'INVALID_VALUE', String(error.message || '값을 확인해 주세요.').slice(0, 200));
  throw new ApiError(502, 'KEYS_FAILED', '연동 키를 처리하지 못했어요. 잠시 후 다시 시도해 주세요.');
}

// 연결 확인에 함께 쓰는 키(이 중 하나라도 DB에 있으면 DB에 확인을 맡긴다).
const CHECK_USES = { anthropic_api_key: ['anthropic_api_key'], claude_model: ['claude_model', 'anthropic_api_key'], openai_api_key: ['openai_api_key'],
  github_token: ['github_token', 'github_repo'], github_repo: ['github_repo', 'github_token'] };
const API_SECRET = new Set(API_KEYS.filter(item => item.secret).map(item => item.name));
const LABEL = Object.fromEntries(API_KEYS.map(item => [item.name, item.label]));

export async function adminKeysRoute({ db, profile, method, path, readJson, ApiError, env = process.env, fetchImpl = fetch }) {
  if (!['host', 'admin'].includes(profile?.role)) throw new ApiError(403, 'FORBIDDEN', '연동 키는 소유자·관리자만 볼 수 있어요.');
  const name = path[1];
  if (name !== undefined && !isApiKeyName(name)) throw new ApiError(404, 'NOT_FOUND', '지원하지 않는 키 이름이에요.');
  if (path.length === 1 && method === 'GET') {
    const { data, error } = await db.rpc('admin_api_key_status');
    if (error) keyFailure(ApiError, error);
    clearApiKeyCache();
    const merged = await apiKeyEnv(db, env);
    const secretSet = !!jobSecret(env), siteReadsDb = secretSet && merged.__dbOk;
    const pushReady = !!data?.push?.ready;
    const keys = API_KEYS.map(item => {
      const row = (data?.keys || []).find(entry => entry.name === item.name) || { name: item.name, is_set: false };
      const envSet = !!String(env[item.env] || '').trim();
      // 값·환경변수 값은 넣지 않는다. 어디서 오는지만 알려 준다.
      return { ...row, secret: item.secret, source: row.is_set ? 'db' : envSet ? 'env' : null, env_set: envSet };
    });
    const sources = Object.fromEntries(keys.map(row => [row.name, row.source]));
    const canRun = pushReady || siteReadsDb;
    return { data: { keys, events: data?.events || [], push_ready: pushReady, site_reads_db: siteReadsDb, can_run: canRun, claude: claudeReadiness(sources, canRun) } };
  }
  if (path.length === 2 && method === 'PUT') {
    const body = await readJson();
    const value = typeof body?.value === 'string' ? body.value.trim() : '';
    const problem = apiKeyProblem(name, value);
    if (problem) throw new ApiError(400, 'INVALID_VALUE', problem);
    const { data, error } = await db.rpc('admin_api_key_set', { p_name: name, p_value: value });
    clearApiKeyCache();
    if (error) keyFailure(ApiError, error);
    return { data: { name, is_set: true, fingerprint: data?.fingerprint || null } };
  }
  if (path.length === 2 && method === 'DELETE') {
    const { error } = await db.rpc('admin_api_key_clear', { p_name: name });
    clearApiKeyCache();
    if (error) keyFailure(ApiError, error);
    return { data: { name, is_set: false } };
  }
  if (path.length === 3 && path[2] === 'check' && method === 'POST') {
    clearApiKeyCache();
    let checkEnv = env;
    if (!jobSecret(env)) {
      const { data, error } = await db.rpc('admin_api_key_status');
      if (error) keyFailure(ApiError, error);
      const rows = Object.fromEntries((data?.keys || []).map(row => [row.name, row]));
      if (rows[name]?.is_set) {
        // 결과는 DB 상태(last_check_*)에 남고, 화면이 몇 초 동안 다시 불러 확인한다.
        const out = await db.rpc('admin_api_key_request_check', { p_name: name });
        if (out.error) keyFailure(ApiError, out.error);
        if (!out.data?.dispatched) return { data: { name, ok: false, message: '지금은 서버 자동 확인 연결이 준비되지 않았어요. 잠시 뒤 다시 눌러 주세요.' } };
        return { data: { name, pending: true, requested_at: out.data.requested_at, message: '확인하고 있어요…' } };
      }
      const dbSecretDep = CHECK_USES[name].find(key => key !== name && rows[key]?.is_set && API_SECRET.has(key));
      if (dbSecretDep) return { data: { name, ok: false, message: `이 항목은 ${LABEL[dbSecretDep]} 확인에 함께 포함돼요. ${LABEL[dbSecretDep]}의 [연결 확인]을 눌러 주세요.` } };
      // 비밀이 아닌 값(저장소·모델 이름)은 상태에 보이는 값을 그대로 쓴다.
      checkEnv = { ...env };
      for (const item of API_KEYS) if (!item.secret && rows[item.name]?.is_set && rows[item.name]?.display) checkEnv[item.env] = rows[item.name].display;
    }
    return { data: await checkApiKey(db, name, { env: checkEnv, fetchImpl }) };
  }
  throw new ApiError(404, 'NOT_FOUND', '요청한 기능을 찾을 수 없습니다.');
}

// 관리자 > 연동 키 API(/api/v1/admin-keys). 소유자·관리자만. 값은 받기만 하고 절대 돌려주지 않는다.
//   GET    /admin-keys               상태(설정됨·마지막 4자리·누가/언제·마지막 사용/오류) + 긴급 의견 자동 개선 준비 상태
//   PUT    /admin-keys/{name}        새 값 저장(Vault)          body: { value }
//   DELETE /admin-keys/{name}        지우기
//   POST   /admin-keys/{name}/check  연결 확인(최소 인증 요청 하나)
import { API_KEYS, apiKeyProblem, isApiKeyName, claudeReadiness } from '../../modules/apiKeys.js';
import { apiKeyEnv, checkApiKey, clearApiKeyCache, jobSecret } from './apiKeys.js';

// ApiError는 api.js에서 넘겨받는다(contracts.js는 확장자 없는 import라 node 시험에서 바로 못 읽음).
function keyFailure(ApiError, error) {
  if (error?.code === 'PGRST202' || error?.code === '42883') throw new ApiError(503, 'KEYS_NOT_READY', '연동 키 저장소가 아직 준비되지 않았어요(DB 마이그레이션 필요).');
  if (error?.code === '42501') throw new ApiError(403, 'FORBIDDEN', '연동 키는 소유자·관리자만 관리할 수 있어요.');
  if (error?.code === '22023') throw new ApiError(400, 'INVALID_VALUE', String(error.message || '값을 확인해 주세요.').slice(0, 200));
  throw new ApiError(502, 'KEYS_FAILED', '연동 키를 처리하지 못했어요. 잠시 후 다시 시도해 주세요.');
}

export async function adminKeysRoute({ db, profile, method, path, readJson, ApiError, env = process.env, fetchImpl = fetch }) {
  if (!['host', 'admin'].includes(profile?.role)) throw new ApiError(403, 'FORBIDDEN', '연동 키는 소유자·관리자만 볼 수 있어요.');
  const name = path[1];
  if (name !== undefined && !isApiKeyName(name)) throw new ApiError(404, 'NOT_FOUND', '지원하지 않는 키 이름이에요.');
  if (path.length === 1 && method === 'GET') {
    const { data, error } = await db.rpc('admin_api_key_status');
    if (error) keyFailure(ApiError, error);
    clearApiKeyCache();
    const merged = await apiKeyEnv(db, env);
    const sources = merged.__sources, secretSet = !!jobSecret(env);
    const keys = API_KEYS.map(item => {
      const row = (data?.keys || []).find(entry => entry.name === item.name) || { name: item.name, is_set: false };
      // 값·환경변수 값은 넣지 않는다. 어디서 오는지만 알려 준다.
      return { ...row, secret: item.secret, source: sources[item.name] };
    });
    return { data: { keys, events: data?.events || [], job_secret: secretSet, job_secret_ok: merged.__dbOk, claude: claudeReadiness(sources, secretSet && merged.__dbOk) } };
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
    return { data: await checkApiKey(db, name, { env, fetchImpl }) };
  }
  throw new ApiError(404, 'NOT_FOUND', '요청한 기능을 찾을 수 없습니다.');
}

// 가상 화면(Pseudo)의 관리자 > 연동 키. 서버(/admin-keys)와 같은 응답 모양이지만 아무것도 실제로 저장·전송하지 않는다.
// 입력한 값은 형식만 검사하고 버린다(이 브라우저에도 값·마지막 4자리·지문을 남기지 않는다).
import { API_KEYS, apiKeyProblem, isApiKeyName, claudeReadiness } from './apiKeys.js';
import { pseudoViewer } from './pseudoPeople.js';
import { isStaffAdmin } from './teamScope.js';

const now = () => new Date().toISOString();
// 처음 보이는 가상 상태: Anthropic·저장소는 설정됨, GitHub 토큰은 오류 예시, OpenAI는 없음.
function seed() {
  const t = Date.now();
  const ago = min => new Date(t - min * 60000).toISOString();
  return {
    anthropic_api_key: { is_set: true, last4: 'XXXX', set_by_name: '가상 관리자', set_at: ago(60 * 26), last_used_at: ago(40), last_check_at: ago(60 * 26), last_check_ok: true },
    github_token: { is_set: true, last4: 'XXXX', set_by_name: '가상 관리자', set_at: ago(60 * 26), last_error: '(가상) GitHub PUT 실패(403): 토큰 권한 부족', last_error_at: ago(90) },
    github_repo: { is_set: true, display: 'example-org/apfs-ir-calendar', set_by_name: '가상 관리자', set_at: ago(60 * 26) },
  };
}

export function handlePseudoApiKeys(d, session, path, method, body) {
  if (!/^\/admin-keys(\/|$)/.test(path)) return null;
  const viewer = pseudoViewer(d, session);
  if (!(session.pseudoMode === 'admin' || isStaffAdmin(viewer))) throw Error('연동 키는 소유자·관리자만 볼 수 있어요.');
  const [, , name, action] = path.split('?')[0].split('/');
  if (name !== undefined && !isApiKeyName(name)) throw Error('지원하지 않는 키 이름이에요.');
  let changed = false;
  if (!d.pseudoApiKeys || typeof d.pseudoApiKeys !== 'object') { d.pseudoApiKeys = seed(); d.pseudoApiKeyEvents = []; changed = true; }
  const state = d.pseudoApiKeys, events = d.pseudoApiKeyEvents || (d.pseudoApiKeyEvents = []);
  const who = viewer?.display_name || '가상 관리자';
  if (!name && method === 'GET') {
    const keys = API_KEYS.map(item => ({ name: item.name, secret: item.secret, is_set: !!state[item.name]?.is_set, source: state[item.name]?.is_set ? 'db' : null, ...(state[item.name] || {}) }));
    const sources = Object.fromEntries(keys.map(row => [row.name, row.source]));
    return { out: { keys, events: events.slice(0, 20), job_secret: true, job_secret_ok: true, claude: claudeReadiness(sources, true), pseudo: true }, changed };
  }
  if (name && !action && method === 'PUT') {
    const problem = apiKeyProblem(name, body?.value);
    if (problem) throw Error(problem);
    const item = API_KEYS.find(entry => entry.name === name);
    // 값은 저장하지 않는다. 비밀이 아닌 저장소·모델 이름만 예시처럼 보여 준다.
    state[name] = { is_set: true, last4: item.secret ? 'XXXX' : null, display: item.secret ? null : String(body.value).trim().slice(0, 120), set_by_name: who, set_at: now() };
    events.unshift({ name, action: 'set', actor_name: who, created_at: now() });
    return { out: { name, is_set: true, fingerprint: null, pseudo: true }, changed: true };
  }
  if (name && !action && method === 'DELETE') {
    delete state[name];
    events.unshift({ name, action: 'clear', actor_name: who, created_at: now() });
    return { out: { name, is_set: false, pseudo: true }, changed: true };
  }
  if (name && action === 'check' && method === 'POST') {
    const row = state[name];
    const ok = !!row?.is_set && !row.last_error;
    if (row) Object.assign(row, { last_check_at: now(), last_check_ok: ok });
    events.unshift({ name, action: ok ? 'check_ok' : 'check_fail', actor_name: who, created_at: now() });
    return { out: { name, ok, message: !row?.is_set ? '(가상) 키가 아직 없어요.' : ok ? '(가상) 연결됐어요. 실제 요청은 보내지 않았어요.' : '(가상) 확인 실패 예시예요. 실제 요청은 보내지 않았어요.', source: row?.is_set ? 'db' : null, pseudo: true }, changed: true };
  }
  throw Error('요청한 기능을 찾을 수 없습니다.');
}

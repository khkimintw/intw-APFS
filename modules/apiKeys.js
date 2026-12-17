// 관리자 > 연동 키(API Key): 키 이름 목록, 형식 검사, 오류 문장 정리. 브라우저·서버·Pseudo가 함께 쓰는 순수 함수만 둔다.
// 형식 규칙은 DB 함수 private.api_key_problem(20261217210000_p1_admin_api_keys.sql)과 같게 유지한다.

export const API_KEYS = [
  { name: 'anthropic_api_key', env: 'ANTHROPIC_API_KEY', secret: true, label: 'Anthropic(Claude) API 키', placeholder: 'sk-ant-…',
    usedFor: ['긴급 의견 자동 개선'], help: '긴급 의견이 들어오면 Claude가 원인을 찾고 수정안을 만들어요. console.anthropic.com > API Keys에서 만든 키를 붙여 넣어 주세요.' },
  { name: 'github_token', env: 'GITHUB_TOKEN', secret: true, label: 'GitHub 토큰', placeholder: 'github_pat_… 또는 ghp_…',
    usedFor: ['긴급 의견 자동 개선(초안 PR)'], help: '있으면 Claude 수정안을 GitHub에 초안 PR로 올려요(자동 병합·배포 없음). 이 저장소만 고를 수 있는 Fine-grained 토큰을 권해요: Contents 읽기·쓰기, Pull requests 읽기·쓰기.' },
  { name: 'github_repo', env: 'GITHUB_REPO', secret: false, label: 'GitHub 저장소', placeholder: '소유자/저장소 (예: myorg/apfs-ir-calendar)',
    usedFor: ['긴급 의견 자동 개선(초안 PR)'], help: 'PR을 올릴 저장소 이름이에요. 비밀값은 아니라 저장 뒤에도 이름이 보여요.' },
  { name: 'claude_model', env: 'CLAUDE_MODEL', secret: false, label: 'Claude 모델(선택)', placeholder: 'claude-opus-5-5',
    usedFor: ['긴급 의견 자동 개선'], help: '비워 두면 기본 모델(claude-opus-5-5)을 써요.' },
  { name: 'openai_api_key', env: 'OPENAI_API_KEY', secret: true, label: 'OpenAI API 키', placeholder: 'sk-…',
    usedFor: ['AI 분석(사업계획서 검토)', '검토 의견서 PDF 읽기'], help: '경영체 자료 AI 분석과 농금원 검토 의견서 PDF 읽기에 써요.' },
];
export const API_KEY_NAMES = API_KEYS.map(item => item.name);
export const API_KEY_BY_NAME = Object.fromEntries(API_KEYS.map(item => [item.name, item]));
export const isApiKeyName = name => Object.hasOwn(API_KEY_BY_NAME, name);

const FORMAT = {
  anthropic_api_key: [/^sk-ant-[A-Za-z0-9_-]{20,255}$/, 'Anthropic 키는 sk-ant- 로 시작해요.'],
  openai_api_key: [/^sk-[A-Za-z0-9_-]{20,255}$/, 'OpenAI 키는 sk- 로 시작해요.'],
  github_token: [/^(ghp_[A-Za-z0-9]{30,100}|github_pat_[A-Za-z0-9_]{30,255})$/, 'GitHub 토큰은 ghp_ 또는 github_pat_ 로 시작해요.'],
  github_repo: [/^[A-Za-z0-9._-]{1,100}\/[A-Za-z0-9._-]{1,100}$/, '저장소는 소유자/이름 형식이에요(예: myorg/apfs-ir-calendar).'],
  claude_model: [/^claude-[a-z0-9.-]{2,60}$/, '모델 이름은 claude- 로 시작해요(예: claude-opus-5-5).'],
};
// 문제가 있으면 한국어 문장, 없으면 null. 오류 문장에는 입력값을 넣지 않는다.
export function apiKeyProblem(name, value) {
  if (!isApiKeyName(name)) return '지원하지 않는 키 이름이에요.';
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) return '값을 입력해 주세요.';
  if (text.length > 400 || /\s/.test(text)) return '값에 공백이 있거나 너무 길어요. 복사한 값을 그대로 붙여 넣어 주세요.';
  const [pattern, message] = FORMAT[name];
  return pattern.test(text) ? null : message;
}

// 오류 문장에서 비밀값과 키처럼 보이는 글자를 지운다(로그·DB·화면 어디에도 키가 남지 않게).
export function scrubSecrets(text, secrets = []) {
  let out = String(text ?? '');
  for (const secret of secrets) if (typeof secret === 'string' && secret.length >= 8) out = out.split(secret).join('***');
  return out.replace(/(sk-[A-Za-z0-9_-]{6,}|gh[pousr]_[A-Za-z0-9]{6,}|github_pat_[A-Za-z0-9_]{6,})/g, '***').replace(/[\u0000-\u001f]/g, ' ').slice(0, 300);
}

// 긴급 의견 자동 개선 준비 상태(관리자 화면 안내용).
export function claudeReadiness(sources = {}, jobSecretOk = false) {
  const has = name => !!sources[name];
  if (!jobSecretOk) return { mode: 'off', ready: false, text: '서버 연결 비밀값(FEEDBACK_JOB_SECRET)이 아직 없어 자동 개선이 멈춰 있어요.' };
  if (!has('anthropic_api_key')) return { mode: 'off', ready: false, text: 'Anthropic 키가 없어 자동 개선이 꺼져 있어요. 관리자 > 연동 키에서 넣어 주세요.' };
  if (has('github_token') && has('github_repo')) return { mode: 'pr', ready: true, text: '긴급 의견이 오면 Claude가 수정안을 만들어 GitHub 초안 PR로 올려요(자동 병합·배포 없음).' };
  return { mode: 'proposal', ready: true, text: '긴급 의견이 오면 Claude가 수정안만 작성해요. GitHub 토큰·저장소를 넣으면 초안 PR까지 올려요.' };
}

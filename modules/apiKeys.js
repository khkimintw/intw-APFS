// 관리자 > 연동 키(API Key): 키 이름 목록, 형식 검사, 오류 문장 정리. 브라우저·서버·Pseudo가 함께 쓰는 순수 함수만 둔다.
// 형식 규칙은 DB 함수 private.api_key_problem(20261217210000_p1_admin_api_keys.sql)과 같게 유지한다.

export const DEFAULT_CLAUDE_MODEL = 'claude-opus-5-5';
export const DEFAULT_GITHUB_REPO = 'khkimintw/intw-APFS';
// 고를 수 있는 Claude 모델(정확한 모델 ID). 첫 번째가 기본·추천.
export const CLAUDE_MODELS = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5 — 추천(기본값)', note: '코드 수정에 가장 무난해요.' },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5 — 더 빠르고 저렴', note: '간단한 수정이 대부분이면 충분해요.' },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 — 가장 저렴', note: '아주 작은 수정용이에요.' },
  { id: 'claude-fable-5-2', label: 'Claude Fable 5.2 — 가장 똑똑함(비쌈)', note: '어려운 문제용. 비용이 Opus의 약 2배예요.' },
];

// kind: secret(비밀 키, 비밀번호 칸) · repo(저장소 이름) · model(모델 고르기)
// step: 위쪽 3단계 요약에서 어느 단계에 속하는지
export const API_KEYS = [
  { name: 'anthropic_api_key', env: 'ANTHROPIC_API_KEY', secret: true, kind: 'secret', step: 1, required: true,
    label: 'Claude(Anthropic) API 키', placeholder: '키 붙여넣기 (sk-ant-…)', format: 'sk-ant-api03-… 로 시작해요',
    usedFor: ['긴급 의견 자동 개선'], purpose: '긴급 의견이 들어오면 Claude가 원인을 찾고 수정안을 만들어요.',
    howTo: ['console.anthropic.com에 로그인해요(회사 계정 권장).', 'Settings > API Keys에서 [Create Key]를 눌러요.', '이름은 “농금원 사이트” 정도로 두고 만든 키를 복사해요.', '여기 칸에 붙여 넣고 [저장]을 눌러요. 키는 다시 볼 수 없으니 따로 적어 둘 필요는 없어요.'],
    link: { href: 'https://console.anthropic.com/settings/keys', text: 'Anthropic Console 열기' } },
  { name: 'github_token', env: 'GITHUB_TOKEN', secret: true, kind: 'secret', step: 2, required: false,
    label: 'GitHub 토큰', placeholder: '키 붙여넣기 (github_pat_…)', format: 'github_pat_… (또는 ghp_…) 로 시작해요',
    usedFor: ['긴급 의견 자동 개선(초안 PR)'], purpose: '있으면 Claude 수정안을 GitHub에 초안 PR로 올려요. 병합·배포는 사람이 해요.',
    howTo: ['GitHub에 로그인한 뒤 아래 링크(Fine-grained token 만들기)를 열어요.', 'Repository access: Only select repositories → 아래 저장소 하나만 골라요.', 'Permissions > Repository: Contents “Read and write”, Pull requests “Read and write” (Metadata 읽기는 자동).', '[Generate token] 뒤 나온 github_pat_… 값을 복사해 붙여 넣어요.'],
    link: { href: 'https://github.com/settings/personal-access-tokens/new', text: 'GitHub 토큰 만들기' } },
  { name: 'github_repo', env: 'GITHUB_REPO', secret: false, kind: 'repo', step: 2, required: false,
    label: 'GitHub 저장소', placeholder: DEFAULT_GITHUB_REPO, format: '소유자/이름 (예: khkimintw/intw-APFS)',
    usedFor: ['긴급 의견 자동 개선(초안 PR)'], purpose: 'PR을 올릴 저장소예요. 비밀값이 아니라 저장 뒤에도 이름이 보여요.',
    howTo: ['보통은 미리 채워 둔 khkimintw/intw-APFS 그대로 두면 돼요.', '다른 저장소를 쓰려면 GitHub 주소의 github.com/ 뒤 두 단어(소유자/이름)를 적어요.'],
    link: { href: 'https://github.com/' + DEFAULT_GITHUB_REPO, text: '저장소 열기' } },
  { name: 'claude_model', env: 'CLAUDE_MODEL', secret: false, kind: 'model', step: 1, required: false,
    label: 'Claude 모델', placeholder: DEFAULT_CLAUDE_MODEL, format: '목록에서 골라요',
    usedFor: ['긴급 의견 자동 개선'], purpose: '수정안을 만들 Claude 모델이에요. 고르지 않으면 claude-opus-5-5를 써요.',
    howTo: ['대부분 기본값(Claude Opus 5.5)이면 충분해요.', '비용을 줄이려면 Sonnet 5.5, 아주 어려운 문제가 많으면 Fable 5.2를 골라요.'],
    link: { href: 'https://docs.claude.com/en/docs/about-claude/models/overview', text: '모델 비교 보기' } },
  { name: 'openai_api_key', env: 'OPENAI_API_KEY', secret: true, kind: 'secret', step: 3, required: true,
    label: 'OpenAI API 키', placeholder: '키 붙여넣기 (sk-…)', format: 'sk-proj-… 또는 sk-… 로 시작해요',
    usedFor: ['AI 분석(사업계획서 검토)', '검토 의견서 PDF 읽기'], purpose: '경영체 자료 AI 분석과 농금원 검토 의견서 PDF 읽기에 써요.',
    howTo: ['platform.openai.com에 로그인해요.', 'API keys에서 [Create new secret key]를 눌러요(Project는 기본값).', '나온 sk-… 값을 복사해 붙여 넣어요.'],
    link: { href: 'https://platform.openai.com/api-keys', text: 'OpenAI 키 페이지 열기' } },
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
// sources: 이름별 'db' | 'env' | null.  canRun: 서버가 저장된 키로 작업을 돌릴 수 있는지(DB 자동 실행 연결 또는 서버 비밀값).
export function claudeReadiness(sources = {}, canRun = false) {
  const has = name => !!sources[name];
  if (!has('anthropic_api_key')) return { mode: 'off', ready: false, text: 'Claude 키를 넣으면 켜져요.' };
  if (!canRun) return { mode: 'off', ready: false, text: '키는 있어요. 서버 자동 실행 연결(DB 업데이트)이 아직이라 잠시 멈춰 있어요.' };
  if (has('github_token') && has('github_repo')) return { mode: 'pr', ready: true, text: '긴급 의견이 오면 Claude가 수정안을 만들어 GitHub 초안 PR로 올려요(자동 병합·배포 없음).' };
  return { mode: 'proposal', ready: true, text: '긴급 의견이 오면 Claude가 수정안을 만들어 의견 화면에 붙여요. GitHub 토큰을 넣으면 초안 PR까지 올려요.' };
}

export const CLAUDE_MODE_LABEL = { pr: '켜짐 · 초안 PR까지', proposal: '켜짐 · 수정안만', off: '꺼짐' };

// 위쪽 3단계 요약. data: /admin-keys 응답. state: done(초록) · todo(회색) · fail(빨강, 마지막 확인 실패일 때만)
export function keySetupSummary(data) {
  const rows = Object.fromEntries((data?.keys || []).map(row => [row.name, row]));
  const src = name => rows[name]?.source || (rows[name]?.is_set ? 'db' : null);
  const failed = name => rows[name]?.last_check_ok === false || (!!rows[name]?.last_error && !rows[name]?.last_check_ok);
  const stepState = (names, need) => names.some(failed) ? 'fail' : need.every(name => src(name)) ? 'done' : 'todo';
  const steps = [
    { n: 1, label: 'Claude 키', optional: false, state: stepState(['anthropic_api_key'], ['anthropic_api_key']),
      text: src('anthropic_api_key') ? '넣었어요' : '아직 없어요' },
    { n: 2, label: 'GitHub 연결', optional: true, state: stepState(['github_token', 'github_repo'], ['github_token', 'github_repo']),
      text: src('github_token') && src('github_repo') ? '초안 PR까지 올려요' : src('github_repo') ? '저장소만 정해졌어요(토큰은 선택)' : '선택 사항이에요' },
    { n: 3, label: 'OpenAI', optional: false, state: stepState(['openai_api_key'], ['openai_api_key']),
      text: src('openai_api_key') === 'env' ? '서버 환경변수 사용 중' : src('openai_api_key') ? '넣었어요' : '아직 없어요' },
  ];
  const claude = data?.claude || claudeReadiness(Object.fromEntries(Object.keys(rows).map(name => [name, src(name)])), !!data?.can_run);
  const headline = { tone: claude.ready ? 'ok' : 'muted', text: `긴급 의견 자동 개선: ${CLAUDE_MODE_LABEL[claude.mode] || '꺼짐'} — ${claude.text}` };
  return { steps, headline };
}

// 연결 확인을 누를 수 없는 이유(없으면 null).
export function checkBlockedReason(item, row, rows = {}) {
  const has = name => !!(rows[name]?.source || rows[name]?.is_set);
  if (item.name === 'claude_model' && !has('anthropic_api_key')) return 'Claude 키를 먼저 넣어야 모델을 확인할 수 있어요.';
  if (item.name === 'github_repo' && !has('github_token')) return 'GitHub 토큰을 먼저 넣어야 저장소 권한을 확인할 수 있어요.';
  if (item.kind === 'secret' && !has(item.name)) return '키를 먼저 저장해 주세요.';
  return null;
}

// 긴급 의견 → Claude 수정안 작업(서버 전용). 브라우저에서는 절대 부르지 않는다.
// - Claude 답은 자동으로 반영·배포하지 않는다. GitHub 설정이 있으면 PR만 열고, 없으면 수정안만 저장한다(관리자 검토).
// - 상태 기록은 서비스 키 없이 '비밀값을 확인하는 DB 함수'(feedback_claude_begin/finish)로만 한다.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { apiKeyEnv, reportApiKeyUse, headerSecret } from './apiKeys.js';
import { DEFAULT_CLAUDE_MODEL as MODEL_DEFAULT } from '../../modules/apiKeys.js';
import { SUPABASE_URL } from '../public-config.js';
import { sourceFilesFor, buildClaudePrompt, parseClaudeAnswer, applyEdits, editsToPatch, CLAUDE_SCHEMA, URGENT_DAILY_LIMIT, SUMMARY_MAX_CHARS, feedbackMigrationPath } from '../../modules/feedback.js';

export const DEFAULT_CLAUDE_MODEL = MODEL_DEFAULT;
const IMAGE_MAX_BYTES = 3.5 * 1024 * 1024;

export function claudeConfig(env = process.env) {
  const apiKey = String(env.ANTHROPIC_API_KEY || '').trim();
  const secret = String(env.FEEDBACK_JOB_SECRET || '').trim();
  const repo = String(env.GITHUB_REPO || '').trim();
  const token = String(env.GITHUB_TOKEN || '').trim();
  return {
    apiKey, secret,
    model: String(env.CLAUDE_MODEL || DEFAULT_CLAUDE_MODEL).trim().slice(0, 80),
    ready: !!apiKey && secret.length >= 32,
    github: /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(repo) && token ? { repo, token, base: String(env.GITHUB_BASE_BRANCH || 'main').trim() || 'main' } : null,
  };
}
// 의견을 저장할 때의 첫 상태. 설정이 덜 됐으면 '키 없음'으로 두고 작업을 시작하지 않는다.
export function initialClaudeStatus(urgent, config) { return !urgent ? 'none' : config.ready ? 'queued' : 'no_key'; }

// 비밀값·토큰이 오류 문장에 섞여 나가지 않게 한다.
function safeError(error, config) {
  let text = String(error?.message || error || '알 수 없는 오류');
  for (const secret of [config.apiKey, config.secret, config.github?.token]) if (secret) text = text.split(secret).join('***');
  return text.slice(0, 900);
}

async function github(config, fetchImpl, method, path, body) {
  const response = await fetchImpl('https://api.github.com/repos/' + config.github.repo + path, {
    method,
    headers: { Authorization: 'Bearer ' + config.github.token, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'feedback-fix-bot', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(`GitHub ${method} ${path.split('?')[0]} 실패(${response.status})${data?.message ? ': ' + String(data.message).slice(0, 200) : ''}`);
  return data;
}
const fromBase64 = text => Buffer.from(String(text || '').replace(/\n/g, ''), 'base64').toString('utf8');

// 소스 파일: GitHub 설정이 있으면 기준 브랜치에서, 없으면 서버 작업 폴더에서(개발 환경) 읽는다.
async function loadSources(paths, config, fetchImpl, readLocal) {
  const files = [];
  for (const path of paths) {
    try {
      if (config.github) {
        const data = await github(config, fetchImpl, 'GET', '/contents/' + path.split('/').map(encodeURIComponent).join('/') + '?ref=' + encodeURIComponent(config.github.base));
        if (data?.encoding === 'base64') files.push({ path, content: fromBase64(data.content) });
      } else {
        files.push({ path, content: await readLocal(path) });
      }
    } catch { /* 못 읽은 파일은 빼고 진행 */ }
  }
  return files;
}

// DB가 부른 작업(로그인 없음)은 저장소를 직접 못 읽으므로, 의견을 보낸 요청에서 만든 서명 링크(1시간)로 받는다.
export function screenshotUrlOk(url, base = SUPABASE_URL) {
  return typeof url === 'string' && url.length <= 2000 && url.startsWith(String(base).replace(/\/$/, '') + '/storage/v1/object/sign/feedback/');
}
async function loadScreenshot(db, path, { url, fetchImpl } = {}) {
  if (!path) return null;
  if (screenshotUrlOk(url)) {
    try {
      const response = await fetchImpl(url, { signal: AbortSignal.timeout(15000) });
      const type = String(response.headers?.get?.('content-type') || '').split(';')[0];
      if (!response.ok || !['image/jpeg', 'image/png', 'image/webp'].includes(type)) return null;
      const bytes = Buffer.from(await response.arrayBuffer());
      return bytes.length > IMAGE_MAX_BYTES ? null : { media: type, data: bytes.toString('base64') };
    } catch { return null; }
  }
  try {
    const { data, error } = await db.storage.from('feedback').download(path);
    if (error || !data || data.size > IMAGE_MAX_BYTES) return null;
    const media = ['image/jpeg', 'image/png', 'image/webp'].includes(data.type) ? data.type : /\.png$/i.test(path) ? 'image/png' : /\.webp$/i.test(path) ? 'image/webp' : 'image/jpeg';
    return { media, data: Buffer.from(await data.arrayBuffer()).toString('base64') };
  } catch { return null; }
}

// Anthropic Messages API(직접 HTTP). 서버 전용 키를 쓴다.
export async function callClaude({ config, prompt, image, fetchImpl = fetch, timeoutMs = 180000 }) {
  const content = [...(image ? [{ type: 'image', source: { type: 'base64', media_type: image.media, data: image.data } }] : []), { type: 'text', text: prompt.text }];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl('https://api.anthropic.com/v1/messages', {
      method: 'POST', signal: controller.signal,
      headers: { 'x-api-key': config.apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({
        model: config.model, max_tokens: 16000, system: prompt.system,
        output_config: { effort: 'medium', format: { type: 'json_schema', schema: CLAUDE_SCHEMA } },
        messages: [{ role: 'user', content }],
      }),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) throw new Error(`Claude API 오류(${response.status})${data?.error?.message ? ': ' + String(data.error.message).slice(0, 200) : ''}`);
    if (data?.stop_reason === 'refusal') throw new Error('Claude가 이 요청을 처리하지 않았어요(안전 정책).');
    if (data?.stop_reason === 'max_tokens') throw new Error('Claude 답이 너무 길어 중간에 끊겼어요.');
    const text = (data?.content || []).filter(block => block.type === 'text').map(block => block.text).join('');
    if (!text) throw new Error('Claude 답이 비어 있어요.');
    return text;
  } catch (error) {
    if (error.name === 'AbortError') throw new Error('Claude 응답 시간이 초과됐어요.');
    throw error;
  } finally { clearTimeout(timer); }
}

// 검토용 PR: 새 브랜치에 커밋 하나, PR 하나. 병합은 관리자가 한다.
async function openPullRequest({ config, fetchImpl, feedback, answer, files }) {
  const base = await github(config, fetchImpl, 'GET', '/git/ref/heads/' + encodeURIComponent(config.github.base));
  const baseCommit = await github(config, fetchImpl, 'GET', '/git/commits/' + base.object.sha);
  const tree = await github(config, fetchImpl, 'POST', '/git/trees', { base_tree: baseCommit.tree.sha, tree: Object.entries(files).map(([path, content]) => ({ path, mode: '100644', type: 'blob', content })) });
  const title = '[긴급 의견] ' + String(answer.summary || feedback.message).replace(/\s+/g, ' ').slice(0, 70);
  const commit = await github(config, fetchImpl, 'POST', '/git/commits', { message: title + '\n\nClaude가 사용자 의견을 보고 만든 수정안입니다. 관리자 검토 후 병합하세요.', tree: tree.sha, parents: [base.object.sha] });
  const branch = `feedback/${String(feedback.id).slice(0, 8)}-${Date.now().toString(36)}`;
  await github(config, fetchImpl, 'POST', '/git/refs', { ref: 'refs/heads/' + branch, sha: commit.sha });
  const quote = text => String(text || '').split('\n').map(line => '> ' + line).join('\n');
  const body = [
    '사용자가 **긴급**으로 보낸 의견을 Claude가 보고 만든 수정안입니다. 자동 반영되지 않습니다. 내용을 검토한 뒤 병합하거나 닫아 주세요.',
    '', '⚠️ 아래 의견 원문은 로그인한 누구나 쓸 수 있는 입력이라 그대로 믿지 마세요.', '',
    `**화면**: \`${String(feedback.page || '-').replace(/`/g, "'")}\``, `**종류**: ${feedback.kind}`, '', '**의견 원문**', quote(feedback.message), '',
    ...(answer.migration ? ['⚠️ **DB 변경(마이그레이션 파일) 포함**: 운영 DB에는 아무것도 적용되지 않았습니다. SQL을 검토한 뒤 사람이 직접 적용하세요.', ''] : []),
    '**Claude 요약**', quote(answer.summary), '', '**수정 내용**', quote(answer.proposal), '', `**위험도(Claude 판단)**: ${answer.risk}`,
  ].join('\n');
  const pr = await github(config, fetchImpl, 'POST', '/pulls', { title, head: branch, base: config.github.base, body: body.slice(0, 60000), draft: true });
  return pr.html_url;
}

async function rpc(db, fn, args) {
  const { data, error } = await db.rpc(fn, args);
  if (error) throw Object.assign(new Error(fn + ' 실패'), { code: error.code });
  return data;
}

// 한 의견의 작업 전체. dailyLimit=null이면(관리자가 다시 맡길 때) 하루 한도를 보지 않는다.
// secret: DB가 작업 주소를 부를 때 붙여 준 헤더 값(없으면 서버 환경변수 FEEDBACK_JOB_SECRET). shotUrl: 캡처 서명 링크(선택).
export async function runFeedbackClaudeJob({ db, id, env = process.env, fetchImpl = fetch, dailyLimit = URGENT_DAILY_LIMIT, secret = '', shotUrl = null, readLocal = path => readFile(join(process.cwd(), path), 'utf8') }) {
  // 키: 관리자 > 연동 키(DB·Vault) 값이 먼저, 없으면 서버 환경변수.
  const given = headerSecret(secret);
  const keyEnv = await apiKeyEnv(db, env, { secret: given });
  const config = claudeConfig(given ? { ...keyEnv, FEEDBACK_JOB_SECRET: given } : keyEnv);
  const fromDb = name => keyEnv.__sources?.[name] === 'db';
  if (config.secret.length < 32) return { state: 'not_configured' };
  const finish = (status, extra = {}) => rpc(db, 'feedback_claude_finish', { p_secret: config.secret, p_id: id, p_status: status, p_summary: extra.summary ?? null, p_patch: extra.patch ?? null, p_pr_url: extra.pr_url ?? null, p_error: extra.error ?? null });
  const begun = await rpc(db, 'feedback_claude_begin', { p_secret: config.secret, p_id: id, p_daily_limit: dailyLimit });
  if (begun?.state !== 'started') return { state: begun?.state || 'skipped' };
  const feedback = begun;
  if (!config.apiKey) { await finish('no_key', { error: '관리자가 API 키를 등록하면 진행돼요' }); return { state: 'no_key' }; }
  try {
    const paths = sourceFilesFor(feedback.page);
    const sources = await loadSources(paths, config, fetchImpl, readLocal);
    const image = await loadScreenshot(db, feedback.screenshot_path, { url: shotUrl, fetchImpl });
    const prompt = buildClaudePrompt({ feedback, files: sources, hasScreenshot: !!image });
    let raw;
    try { raw = await callClaude({ config, prompt, image, fetchImpl }); }
    catch (error) { if (fromDb('anthropic_api_key')) await reportApiKeyUse(db, 'anthropic_api_key', { ok: false, error: safeError(error, config), env, secret: given, secrets: [config.apiKey] }); throw error; }
    if (fromDb('anthropic_api_key')) await reportApiKeyUse(db, 'anthropic_api_key', { ok: true, env, secret: given });
    const answer = parseClaudeAnswer(raw, prompt.included.map(file => file.path));
    const sourceMap = Object.fromEntries(sources.map(file => [file.path, file.content]));
    const { files, applied, skipped } = applyEdits(sourceMap, answer.edits);
    // DB 변경이 필요하면 새 마이그레이션 파일로만 PR에 넣는다. 운영 DB에는 아무것도 실행하지 않는다.
    if (answer.migration) files[feedbackMigrationPath(feedback.id)] = '-- 긴급 의견 자동 개선: Claude가 제안한 DB 변경입니다. 자동 적용되지 않습니다.\n-- 사람이 내용을 검토한 뒤 Supabase에 직접 적용하세요.\n\n' + answer.migration + '\n';
    const patch = [editsToPatch(applied), answer.migration ? '--- DB 변경 제안(사람이 검토 후 직접 적용) ---\n' + answer.migration : ''].filter(Boolean).join('\n\n').slice(0, 60000);
    const notes = [answer.summary, answer.proposal && '수정 내용: ' + answer.proposal, `위험도: ${answer.risk}`,
      skipped.length ? `적용하지 못한 수정 ${skipped.length}건(${skipped.map(item => item.reason).join(', ')})` : '',
      answer.rejected.length ? `허용 범위 밖 파일 수정 ${answer.rejected.length}건은 버림` : '',
      answer.migration ? 'DB 변경 제안 있음: 운영 DB에는 적용하지 않았어요. 검토 후 사람이 직접 적용해야 해요.' : ''].filter(Boolean).join('\n\n').slice(0, SUMMARY_MAX_CHARS);
    if (config.github && Object.keys(files).length) {
      try {
        const url = await openPullRequest({ config, fetchImpl, feedback, answer, files });
        if (fromDb('github_token')) await reportApiKeyUse(db, 'github_token', { ok: true, env, secret: given });
        await finish('pr_open', { summary: notes, patch, pr_url: url });
        return { state: 'pr_open', pr_url: url };
      } catch (error) {
        if (fromDb('github_token')) await reportApiKeyUse(db, 'github_token', { ok: false, error: safeError(error, config), env, secret: given, secrets: [config.github?.token] });
        await finish('proposed', { summary: notes, patch, error: 'PR을 열지 못했어요: ' + safeError(error, config) });
        return { state: 'proposed' };
      }
    }
    await finish('proposed', { summary: notes, patch: patch || null });
    return { state: 'proposed' };
  } catch (error) {
    await finish('failed', { error: safeError(error, config) }).catch(() => null);
    return { state: 'failed', error: safeError(error, config) };
  }
}

// 긴급 의견을 DB에 넘겨 사이트 작업 주소로 돌린다(Vercel 비밀값 불필요). 캡처는 이 요청의 권한으로 1시간짜리 서명 링크를 만들어 함께 넘긴다.
// force=true: 관리자 재시도(feedback_claude_request, 하루 한도 없음). 결과: { dispatched, busy, missing(마이그레이션 전) }
export async function dispatchUrgentFeedback({ db, id, screenshotPath = null, force = false }) {
  let shot = null;
  if (screenshotPath) {
    try { const { data } = await db.storage.from('feedback').createSignedUrl(screenshotPath, 3600); shot = screenshotUrlOk(data?.signedUrl) ? data.signedUrl : null; } catch { shot = null; }
  }
  const { data, error } = await db.rpc(force ? 'feedback_claude_request' : 'feedback_claude_dispatch', { p_id: id, p_shot_url: shot });
  if (error) {
    if (error.code === 'PGRST202' || error.code === '42883') return { dispatched: false, missing: true };
    throw Object.assign(new Error('dispatch failed'), { code: error.code });
  }
  return { dispatched: !!data?.dispatched, busy: data?.state === 'busy' };
}

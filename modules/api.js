import { pseudoRequest } from './pseudoApi';
import { hasPseudoId } from './idGuard.js';

// 로그인 토큰은 1시간마다 바뀐다. 화면이 들고 있던 토큰이 막 만료됐으면(401) 새 토큰을 받아 한 번만 다시 보낸다.
const EXPIRED = new Set(['INVALID_SESSION', 'SESSION_EXPIRED']);
async function freshToken(current) {
  try {
    const { supabase } = await import('../lib/supabase');
    const { data } = await supabase.auth.getSession();
    let token = data?.session?.access_token;
    if (!token || token === current) token = (await supabase.auth.refreshSession())?.data?.session?.access_token;
    return token && token !== current ? token : null;
  } catch { return null; }
}

async function liveRequest(session, path, options = {}) {
  try { return await sendLive(session, path, options); }
  catch (problem) {
    // 읽기는 두 경우 모두, 쓰기는 서버가 아무것도 하기 전(로그인 확인 단계)에 막힌 경우만 다시 보낸다.
    const reading = !options.method || options.method === 'GET';
    if (options._retried || !(reading ? EXPIRED.has(problem.code) : problem.code === 'INVALID_SESSION')) throw problem;
    const token = await freshToken(session?.access_token);
    if (!token) throw problem;
    return sendLive({ ...session, access_token: token }, path, { ...options, _retried: true });
  }
}

async function sendLive(session, path, options = {}) {
  const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;
  if (!session?.access_token) throw new Error('로그인이 필요합니다. 다시 로그인해 주세요.');
  // '/pseudo-…' 엔드포인트는 원래 가상 경영체 id를 받는다(예: /pseudo-ai-status/p-company-…). 예전엔 이것까지 막혀 AI 결과 목록이 비어 보였다.
  if (!path.startsWith('/pseudo-') && hasPseudoId(path)) { const problem = new Error('가상 화면에서 고른 항목이라 실제 화면에서는 열 수 없어요. 목록에서 다시 골라 주세요.'); problem.code = 'PSEUDO_ID'; throw problem; }
  let response;
  try {
    response = await fetch(`/api/v1${path}`, {
      method: options.method || 'GET',
      headers: { Authorization: `Bearer ${session.access_token}`, ...(options.body && !isFormData ? { 'Content-Type': 'application/json' } : {}) },
      ...(options.body ? { body: isFormData ? options.body : JSON.stringify(options.body) } : {}),
      cache: 'no-store', signal: options.signal,
    });
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    throw new Error('서버에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.');
  }
  let result;
  try { result = await response.json(); } catch { throw new Error('서버 응답을 읽지 못했습니다. 잠시 후 다시 시도해 주세요.'); }
  if (!response.ok || result.error) { const problem = new Error(result.error?.message || '요청을 완료하지 못했습니다. 권한과 입력을 확인해 주세요.'); problem.code = result.error?.code || ''; throw problem; }
  return options.includeMeta ? result : result.data;
}

export async function apiRequest(session, path, options = {}) {
  if (session?.pseudoMode) return pseudoRequest(session, path, options);
  return liveRequest(session, path, options);
}

// Pseudo preview remains local except this explicit endpoint, which sends real mail
// only to the server-side allowlist of test inboxes.
export async function sendPseudoTestEmail(session, body) {
  return liveRequest(session, '/pseudo-emails', { method: 'POST', body });
}

// 가상 화면 안내 메일을 허용된 테스트 주소로 실제 발송(모집 메일이면 가상 응답 버튼 포함)
export function sendPseudoOutreachEmail(session, body) {
  return liveRequest(session, '/pseudo-outreach-email', { method: 'POST', body: { ...body, mode: 'pseudo' } });
}

// 가상 테스트 메일을 받을 수 있는 주소 규칙(내 계정 주소 · 회사 도메인 · 등록된 테스트 주소)
export function fetchPseudoMailRule(session) {
  return liveRequest(session, '/pseudo-outreach-email', { method: 'GET' });
}

// 가상 테스트 메일로 받은 분이 누른 응답(보낸 관리자 본인 것만)
export function fetchPseudoOutreachInbox(session) {
  return liveRequest(session, '/pseudo-outreach-inbox', { method: 'GET' });
}

export function requestPseudoAnalysis(session, body) {
  return liveRequest(session, '/pseudo-ai-analysis', { method: 'POST', body });
}

export function readAnalysisRuns(session, signal) {
  return liveRequest(session, '/ai-run-status' + (session.pseudoMode ? '?mode=pseudo' : ''), { signal });
}
export function readAnalysisStatus(session, companyId, signal, runId) {
  const id=encodeURIComponent(companyId);
  const endpoint=session.pseudoMode ? '/pseudo-ai-status/'+id : '/companies/'+id+'/analysis-status';
  return liveRequest(session,endpoint+(runId?'?runId='+encodeURIComponent(runId):'?summary=1'),{signal});
}

// 검토 의견서 PDF에서 투자사 의견 읽기. Pseudo 화면은 가상 경영체라 기업명을 함께 보낸다.
export function extractInvestorReview(session, company, pdf) {
  const form = new FormData();
  form.append('pdf', pdf);
  if (session.pseudoMode) { form.append('company_name', company.business_name); return liveRequest(session, '/pseudo-investor-review', { method: 'POST', body: form }); }
  return liveRequest(session, '/investor-review/' + encodeURIComponent(company.id), { method: 'POST', body: form });
}

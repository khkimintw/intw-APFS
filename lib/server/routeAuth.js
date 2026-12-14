// 별도 경로(app/api/v1/reports, settlement)용 인증. 공용 api.js의 authorize와 같은 방식(사용자 토큰으로 RLS 적용).
import { createClient } from '@supabase/supabase-js';
import { SUPABASE_URL, SUPABASE_KEY, SUPABASE_CONFIGURED } from '../public-config';
import { ApiError, assertActive, PROFILE_BASE_COLUMNS } from './contracts';

export async function authorizeRequest(request) {
  if (!SUPABASE_CONFIGURED) throw new ApiError(503, 'NOT_CONFIGURED', '서버 설정이 아직 끝나지 않았습니다.');
  const match = /^Bearer ([A-Za-z0-9_.-]{20,8192})$/.exec(request.headers.get('authorization') || '');
  if (!match) throw new ApiError(401, 'AUTH_REQUIRED', '로그인이 필요합니다.');
  const db = createClient(SUPABASE_URL, SUPABASE_KEY, { global: { headers: { Authorization: `Bearer ${match[1]}` } }, auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  const auth = await db.auth.getUser(match[1]).catch(() => { throw new ApiError(503, 'AUTH_UNAVAILABLE', '인증 서비스에 연결하지 못했습니다.'); });
  if (auth.error || !auth.data?.user) throw new ApiError(401, 'INVALID_SESSION', '로그인이 만료되었거나 유효하지 않습니다.');
  const { data: profile, error } = await db.from('profiles').select(PROFILE_BASE_COLUMNS.join(',')).eq('id', auth.data.user.id).maybeSingle();
  if (error || !profile) throw new ApiError(403, 'RLS_DENIED', '계정 정보를 확인하지 못했습니다.');
  assertActive(profile);
  return { db, profile };
}

export const jsonResponse = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Vary': 'Authorization' } });
export function errorResponse(error, fallback) {
  if (error instanceof ApiError) return jsonResponse(error.status, { error: { code: error.code, message: error.message } });
  return jsonResponse(500, { error: { code: 'INTERNAL_ERROR', message: fallback } });
}

// DB(pg_net)가 긴급 의견을 넘길 때 부른다. 로그인 없음 — 헤더 비밀값은 DB 함수가 확인한다(lib/server/keyJobs.js).
import { runFeedbackJobRequest } from '../../../../lib/server/keyJobs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 240;
export async function POST(request) { return runFeedbackJobRequest(request); }

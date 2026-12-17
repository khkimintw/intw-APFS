// DB(pg_net)가 관리자 > 연동 키 '연결 확인'을 넘길 때 부른다. 로그인 없음 — 헤더 비밀값은 DB 함수가 확인한다(lib/server/keyJobs.js).
import { runKeyCheckRequest } from '../../../../../lib/server/keyJobs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;
export async function POST(request) { return runKeyCheckRequest(request); }

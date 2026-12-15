// 모집 메일의 응답 버튼 → 받는 분 전용 응답 화면(로그인 없음).
import { respondPage } from '../../../lib/server/outreachAuto';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function GET(request, context) { return respondPage(request, (await context.params).token); }
export async function POST(request, context) { return respondPage(request, (await context.params).token); }

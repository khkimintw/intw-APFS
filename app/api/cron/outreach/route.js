// Supabase 예약 작업(pg_cron → pg_net)이 1분마다 확인 후 부른다: 안내 메일 알림 + 자동 발송.
import { runOutreachCron } from '../../../../lib/server/outreachAuto';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 240;
export async function POST(request) { return runOutreachCron(request); }

import { handleMonthlyReports } from '../../../../lib/server/monthlyReports';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;
export const GET = request => handleMonthlyReports(request, []);

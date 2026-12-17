import { handleMonthlyReports } from '../../../../../lib/server/monthlyReports';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;
const handle = async (request, context) => handleMonthlyReports(request, (await context.params).path || []);
export const GET = handle;
export const POST = handle;

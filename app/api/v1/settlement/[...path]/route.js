import { handleSettlement } from '../../../../../lib/server/settlement';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const handle = async (request, context) => handleSettlement(request, (await context.params).path || []);
export const GET = handle;
export const POST = handle;
export const PATCH = handle;

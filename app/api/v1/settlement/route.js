import { handleSettlement } from '../../../../lib/server/settlement';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = request => handleSettlement(request, []);

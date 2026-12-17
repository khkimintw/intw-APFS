import { handleTemplates } from '../../../../lib/server/templates';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const handle = request => handleTemplates(request, []);
export const GET = handle;
export const POST = handle;

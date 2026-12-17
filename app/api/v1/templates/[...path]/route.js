import { handleTemplates } from '../../../../../lib/server/templates';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const handle = async (request, context) => handleTemplates(request, (await context.params).path || []);
export const GET = handle;
export const PATCH = handle;
export const DELETE = handle;

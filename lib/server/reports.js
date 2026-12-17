// 관리일지 XLSX(암호 2026) 내려받기. 관리자만.
// 목록 API는 전화번호를 가려서 보내므로, 실제 번호가 들어가야 하는 관리일지는 서버에서 만들어 파일로만 내려준다.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import XlsxPopulate from 'xlsx-populate';
import { ApiError, assertAdmin, COMPANY_COLUMNS, SESSION_LIST_COLUMNS, IR_EVENT_COLUMNS } from './contracts';
import { authorizeRequest, errorResponse } from './routeAuth';
import { buildLogRows, writeManagementLog, managementLogFilename, LOG_TEMPLATE_PATH, LOG_TEMPLATE_URL } from '../../modules/managementLog.js';
import { koreaDate } from '../../modules/operationsDashboard.js';
import { activeTemplateBytes } from './templates';

const PRIVATE_COLUMNS = 'company_id,representative_name,representative_phone,representative_email,representative_birth_year,representative_gender,contact_name,contact_phone,contact_email,address,source_payload';
async function authorize(request) {
  const { db, profile } = await authorizeRequest(request);
  assertAdmin(profile);
  return db;
}
// Supabase는 한 번에 최대 1000행이라 나눠 읽는다.
async function readAll(build, { optional = false } = {}) {
  const rows = [];
  for (let from = 0; from < 20000; from += 1000) {
    const { data, error } = await build().range(from, from + 999);
    if (error) { if (optional) return rows; throw new ApiError(503, 'DATA_UNAVAILABLE', '관리일지에 넣을 기록을 읽지 못했습니다. 잠시 후 다시 시도해 주세요.'); }
    rows.push(...data);
    if (data.length < 1000) break;
  }
  return rows;
}
async function template(request) {
  try { return await readFile(path.join(process.cwd(), LOG_TEMPLATE_PATH)); }
  catch {
    const response = await fetch(new URL(LOG_TEMPLATE_URL, request.url)).catch(() => null);
    if (!response?.ok) throw new ApiError(503, 'TEMPLATE_UNAVAILABLE', '관리일지 양식을 읽지 못했습니다.');
    return Buffer.from(await response.arrayBuffer());
  }
}

export async function handleManagementLog(request) {
  try {
    const db = await authorize(request);
    const asOf = new URL(request.url).searchParams.get('as_of') || koreaDate();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf) || Number.isNaN(Date.parse(asOf))) throw new ApiError(400, 'INVALID_VALUE', '기준일을 확인해 주세요.');
    const url = new URL(request.url);
    const plain = url.searchParams.get('plain') === '1'; // 미리보기용(암호 없이). 관리자만 받을 수 있는 건 같다.
    const [companies, details, sessions, rounds, reviews, base] = await Promise.all([
      readAll(() => db.from('companies').select([...COMPANY_COLUMNS, 'archived_at'].join(',')).order('created_at')),
      readAll(() => db.from('company_admin_private').select(PRIVATE_COLUMNS).order('company_id')),
      readAll(() => db.from('consultation_sessions').select(SESSION_LIST_COLUMNS.join(',')).order('created_at')),
      readAll(() => db.from('ir_events').select(IR_EVENT_COLUMNS).order('starts_at')),
      readAll(() => db.from('review_opinion_runs').select('company_id,rows,status,created_at').order('created_at', { ascending: false }), { optional: true }),
      activeTemplateBytes(db, 'management_log').catch(() => null),
    ]);
    // 관리자가 올린 기준 관리일지(농금원에 낸 최신본)가 있으면 그 위에 쌓고, 없으면 빈 양식에 채운다.
    const file = base?.bytes || await template(request);
    const privateById = new Map(details.map(item => [item.company_id, item]));
    const merged = companies.map(company => ({ ...company, ...(privateById.get(company.id) || {}), id: company.id }));
    const rows = buildLogRows({ companies: merged, sessions, rounds, reviews, asOf });
    const report = {};
    const out = await writeManagementLog(XlsxPopulate, file, rows, { report, password: plain ? null : undefined });
    const name = managementLogFilename(asOf);
    return new Response(out, { status: 200, headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="management-log.xlsx"; filename*=UTF-8''${encodeURIComponent(name)}`,
      'Cache-Control': 'no-store', 'Vary': 'Authorization',
      'X-Row-Counts': [rows.raw.length, rows.coaching.length, rows.consulting.length, rows.ir.length].join(','),
      'X-Log-Report': encodeURIComponent(JSON.stringify({ base: base ? { name: base.name, since: base.since } : null, ...report })),
      'Access-Control-Expose-Headers': 'X-Row-Counts, X-Log-Report',
    } });
  } catch (error) {
    return errorResponse(error, '관리일지를 만들지 못했습니다. 잠시 후 다시 시도해 주세요.');
  }
}

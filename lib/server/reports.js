// 관리일지 XLSX(암호 2026) 내려받기. 관리자만.
// 목록 API는 전화번호를 가려서 보내므로, 실제 번호가 들어가야 하는 관리일지는 서버에서 만들어 파일로만 내려준다.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';
import XlsxPopulate from 'xlsx-populate';
import { SUPABASE_URL, SUPABASE_KEY, SUPABASE_CONFIGURED } from '../public-config';
import { ApiError, assertActive, assertAdmin, COMPANY_COLUMNS, SESSION_LIST_COLUMNS, IR_EVENT_COLUMNS, PROFILE_BASE_COLUMNS } from './contracts';
import { buildLogRows, writeManagementLog, managementLogFilename, LOG_TEMPLATE_PATH, LOG_TEMPLATE_URL } from '../../modules/managementLog.js';
import { koreaDate } from '../../modules/operationsDashboard.js';

const PRIVATE_COLUMNS = 'company_id,representative_name,representative_phone,representative_email,representative_birth_year,representative_gender,contact_name,contact_phone,contact_email,address,source_payload';
const json = (status, code, message) => new Response(JSON.stringify({ error: { code, message } }), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });

async function authorize(request) {
  if (!SUPABASE_CONFIGURED) throw new ApiError(503, 'NOT_CONFIGURED', '서버 설정이 아직 끝나지 않았습니다.');
  const match = /^Bearer ([A-Za-z0-9_.-]{20,8192})$/.exec(request.headers.get('authorization') || '');
  if (!match) throw new ApiError(401, 'AUTH_REQUIRED', '로그인이 필요합니다.');
  const db = createClient(SUPABASE_URL, SUPABASE_KEY, { global: { headers: { Authorization: `Bearer ${match[1]}` } }, auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  const auth = await db.auth.getUser(match[1]).catch(() => { throw new ApiError(503, 'AUTH_UNAVAILABLE', '인증 서비스에 연결하지 못했습니다.'); });
  if (auth.error || !auth.data?.user) throw new ApiError(401, 'INVALID_SESSION', '로그인이 만료되었거나 유효하지 않습니다.');
  const { data: profile, error } = await db.from('profiles').select(PROFILE_BASE_COLUMNS.join(',')).eq('id', auth.data.user.id).maybeSingle();
  if (error || !profile) throw new ApiError(403, 'RLS_DENIED', '계정 정보를 확인하지 못했습니다.');
  assertActive(profile); assertAdmin(profile);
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
    const [companies, details, sessions, rounds, reviews, file] = await Promise.all([
      readAll(() => db.from('companies').select(COMPANY_COLUMNS.join(',')).order('created_at')),
      readAll(() => db.from('company_admin_private').select(PRIVATE_COLUMNS).order('company_id')),
      readAll(() => db.from('consultation_sessions').select(SESSION_LIST_COLUMNS.join(',')).order('created_at')),
      readAll(() => db.from('ir_events').select(IR_EVENT_COLUMNS).order('starts_at')),
      readAll(() => db.from('review_opinion_runs').select('company_id,rows,status,created_at').order('created_at', { ascending: false }), { optional: true }),
      template(request),
    ]);
    const privateById = new Map(details.map(item => [item.company_id, item]));
    const merged = companies.map(company => ({ ...company, ...(privateById.get(company.id) || {}), id: company.id }));
    const rows = buildLogRows({ companies: merged, sessions, rounds, reviews, asOf });
    const out = await writeManagementLog(XlsxPopulate, file, rows);
    const name = managementLogFilename(asOf);
    return new Response(out, { status: 200, headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="management-log.xlsx"; filename*=UTF-8''${encodeURIComponent(name)}`,
      'Cache-Control': 'no-store', 'Vary': 'Authorization',
      'X-Row-Counts': [rows.raw.length, rows.coaching.length, rows.consulting.length, rows.ir.length].join(','),
    } });
  } catch (error) {
    if (error instanceof ApiError) return json(error.status, error.code, error.message);
    return json(500, 'INTERNAL_ERROR', '관리일지를 만들지 못했습니다. 잠시 후 다시 시도해 주세요.');
  }
}

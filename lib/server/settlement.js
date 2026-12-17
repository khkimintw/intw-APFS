// 분기 정산 마감일·제출 상태·컨설턴트 알림. 경로: /api/v1/settlement/...
//   GET  /settlement                      분기 목록, 제출 기록(관리자: 전체, 컨설턴트: 본인), 본인 명단 id
//   PATCH /settlement/periods/:id         { due_on, confirmed: true } 마감일 변경(관리자·컨설턴트, 화면 확인 필수)
//   POST /settlement/submissions          { period_id, consultant_id?, status: '제출'|'확인'|null } 제출·확인·취소
//   POST /settlement/reminders            로그인한 컨설턴트 본인 알림 만들기(메일 없음)
// 바뀐 내용은 DB 트리거가 활동 기록에 남긴다.
import { ApiError, assertId, isAdmin } from './contracts';
import { authorizeRequest, errorResponse, jsonResponse } from './routeAuth';
import { validDueOn } from '../../modules/settlementPeriods.js';

const PERIOD_COLUMNS = 'id,year,quarter,due_on,note,updated_at,updated_by';
const SUBMISSION_COLUMNS = 'id,period_id,consultant_id,status,submitted_at,submitted_by,confirmed_at,confirmed_by,note,updated_at';
const missingTable = error => ['42P01', 'PGRST205', 'PGRST202'].includes(error?.code) || /does not exist|schema cache/i.test(error?.message || '');
const dbFailure = error => {
  if (missingTable(error)) throw new ApiError(503, 'NOT_READY', '정산 마감일 기능은 DB 준비(마이그레이션) 후 쓸 수 있습니다.');
  if (error?.code === '42501') throw new ApiError(403, 'FORBIDDEN', '이 항목을 바꿀 권한이 없습니다.');
  throw new ApiError(503, 'DATA_UNAVAILABLE', '정산 정보를 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.');
};
const isConsultant = profile => profile.role === 'user' && profile.user_kind === 'consultant';
async function body(request) {
  try { const value = await request.json(); if (value && typeof value === 'object' && !Array.isArray(value)) return value; } catch { /* 아래 오류 */ }
  throw new ApiError(400, 'INVALID_BODY', 'JSON 객체가 필요합니다.');
}
async function rosterId(db, profile) {
  if (!isConsultant(profile)) return null;
  const { data, error } = await db.from('consultants').select('id').eq('profile_id', profile.id).maybeSingle();
  if (error) return null;
  return data?.id || null;
}

export async function handleSettlement(request, segments = []) {
  try {
    const { db, profile } = await authorizeRequest(request);
    const admin = isAdmin(profile);
    if (!admin && !isConsultant(profile)) throw new ApiError(403, 'FORBIDDEN', '관리자와 컨설턴트만 볼 수 있습니다.');
    const [resource, id] = segments;
    const method = request.method;

    if (!resource && method === 'GET') {
      const me = await rosterId(db, profile);
      const periods = await db.from('settlement_periods').select(PERIOD_COLUMNS).order('year').order('quarter');
      if (periods.error) {
        if (missingTable(periods.error)) return jsonResponse(200, { data: { ready: false, periods: [], submissions: [], rosterId: me } });
        dbFailure(periods.error);
      }
      let query = db.from('settlement_submissions').select(SUBMISSION_COLUMNS);
      if (!admin) query = me ? query.eq('consultant_id', me) : query.limit(0);
      const submissions = await query;
      if (submissions.error) dbFailure(submissions.error);
      return jsonResponse(200, { data: { ready: true, periods: periods.data, submissions: submissions.data, rosterId: me } });
    }

    if (resource === 'periods' && id && method === 'PATCH') {
      assertId(id);
      const input = await body(request);
      if (input.confirmed !== true) throw new ApiError(400, 'CONFIRM_REQUIRED', '마감일 변경을 한 번 더 확인해 주세요.');
      const { data: period, error } = await db.from('settlement_periods').select(PERIOD_COLUMNS).eq('id', id).maybeSingle();
      if (error) dbFailure(error);
      if (!period) throw new ApiError(404, 'NOT_FOUND', '분기를 찾지 못했습니다.');
      const problem = validDueOn(input.due_on, period);
      if (problem) throw new ApiError(400, 'INVALID_VALUE', problem);
      const update = { due_on: input.due_on };
      if (typeof input.note === 'string') update.note = input.note.trim().slice(0, 200) || null;
      const saved = await db.from('settlement_periods').update(update).eq('id', id).select(PERIOD_COLUMNS).maybeSingle();
      if (saved.error) dbFailure(saved.error);
      if (!saved.data) throw new ApiError(403, 'FORBIDDEN', '마감일을 바꿀 권한이 없습니다.');
      return jsonResponse(200, { data: saved.data });
    }

    if (resource === 'submissions' && !id && method === 'POST') {
      const input = await body(request);
      const periodId = assertId(input.period_id);
      const me = await rosterId(db, profile);
      const consultantId = admin ? assertId(input.consultant_id) : me;
      if (!consultantId) throw new ApiError(403, 'NO_ROSTER', '컨설턴트 명단과 연결된 계정이 아닙니다. 관리자에게 문의해 주세요.');
      if (input.status === null) {
        const removed = await db.from('settlement_submissions').delete().eq('period_id', periodId).eq('consultant_id', consultantId);
        if (removed.error) dbFailure(removed.error);
        return jsonResponse(200, { data: null });
      }
      if (!['제출', '확인'].includes(input.status)) throw new ApiError(400, 'INVALID_VALUE', '상태는 제출 또는 확인이어야 합니다.');
      if (input.status === '확인' && !admin) throw new ApiError(403, 'FORBIDDEN', '정산 확인은 관리자만 할 수 있습니다.');
      // 열 단위 권한(update: status, note)이라 upsert 대신 있으면 상태만 바꾸고 없으면 새로 만든다.
      const found = await db.from('settlement_submissions').select('id').eq('period_id', periodId).eq('consultant_id', consultantId).maybeSingle();
      if (found.error) dbFailure(found.error);
      const saved = found.data
        ? await db.from('settlement_submissions').update({ status: input.status }).eq('id', found.data.id).select(SUBMISSION_COLUMNS).maybeSingle()
        : await db.from('settlement_submissions').insert({ period_id: periodId, consultant_id: consultantId, status: input.status }).select(SUBMISSION_COLUMNS).maybeSingle();
      if (saved.error) dbFailure(saved.error);
      return jsonResponse(200, { data: saved.data });
    }

    // ── 단가 표(외부용·내부용 × 수도권·지방): 관리자만 ──
    if (resource === 'rates') {
      if (!admin) throw new ApiError(403, 'FORBIDDEN', '관리자만 볼 수 있습니다.');
      const RATE_COLUMNS = 'audience,kind,region,amount,updated_at';
      if (method === 'PUT') {
        const input = await body(request);
        const rows = Array.isArray(input.rows) ? input.rows.slice(0, 40) : [];
        for (const row of rows) {
          if (!['external', 'internal'].includes(row?.audience) || !['diagnosis', 'consulting', 'consultingRemote', 'irDeck', 'presentation'].includes(row.kind) || !['capital', 'local'].includes(row.region)) throw new ApiError(400, 'INVALID_VALUE', '단가 칸을 확인하세요.');
          const key = { audience: row.audience, kind: row.kind, region: row.region };
          if (row.amount === null || row.amount === '') { const r = await db.from('settlement_rates').delete().match(key); if (r.error) dbFailure(r.error); continue; }
          const amount = Math.round(Number(String(row.amount).replace(/[^\d]/g, '')));
          if (!Number.isFinite(amount) || amount < 0 || amount > 100000000) throw new ApiError(400, 'INVALID_VALUE', '금액을 숫자로 적어 주세요.');
          const r = await db.from('settlement_rates').upsert({ ...key, amount }, { onConflict: 'audience,kind,region' });
          if (r.error) dbFailure(r.error);
        }
      } else if (method !== 'GET') throw new ApiError(405, 'METHOD', '지원하지 않는 요청입니다.');
      const rates = await db.from('settlement_rates').select(RATE_COLUMNS);
      if (rates.error) { if (missingTable(rates.error)) return jsonResponse(200, { data: { ready: false, rows: [] } }); dbFailure(rates.error); }
      return jsonResponse(200, { data: { ready: true, rows: rates.data } });
    }

    // ── 내부용(컨설턴트 지급) 금액: 관리자만 ──
    if (resource === 'internal') {
      if (!admin) throw new ApiError(403, 'FORBIDDEN', '관리자만 볼 수 있습니다.');
      const sub = id, itemId = segments[2];
      const ITEM_COLUMNS = 'id,quarter,session_id,consultant_id,label,amount,note,updated_at';
      const money = (value, min = 0) => { const n = Math.round(Number(String(value ?? '').replace(/[^\d-]/g, ''))); if (!Number.isFinite(n) || n < min || n > 100000000 || String(value ?? '').trim() === '') throw new ApiError(400, 'INVALID_VALUE', '금액을 숫자로 적어 주세요.'); return n; };
      if (!sub && method === 'GET') {
        const quarter = new URL(request.url).searchParams.get('quarter') || '';
        let query = db.from('settlement_internal_items').select(ITEM_COLUMNS).order('created_at');
        if (/^\d{4}-Q[1-4]$/.test(quarter)) query = query.eq('quarter', quarter);
        const items = await query.limit(5000);
        if (items.error) { if (missingTable(items.error)) return jsonResponse(200, { data: { ready: false, items: [] } }); dbFailure(items.error); }
        return jsonResponse(200, { data: { ready: true, items: items.data } });
      }
      if (sub === 'items' && !itemId && method === 'POST') {
        const input = await body(request);
        if (!/^\d{4}-Q[1-4]$/.test(input.quarter || '')) throw new ApiError(400, 'INVALID_VALUE', '분기를 확인하세요.');
        const row = { quarter: input.quarter, amount: money(input.amount, -100000000), label: String(input.label || '').trim().slice(0, 80), note: String(input.note || '').trim().slice(0, 200) || null,
          session_id: input.session_id ? assertId(input.session_id) : null, consultant_id: input.consultant_id ? assertId(input.consultant_id) : null };
        if (!row.session_id && !row.consultant_id) throw new ApiError(400, 'INVALID_VALUE', '컨설턴트를 고르세요.');
        if (!row.session_id && !row.label) throw new ApiError(400, 'INVALID_VALUE', '항목 이름을 적어 주세요.');
        const saved = row.session_id
          ? await db.from('settlement_internal_items').upsert(row, { onConflict: 'session_id' }).select(ITEM_COLUMNS).maybeSingle()
          : await db.from('settlement_internal_items').insert(row).select(ITEM_COLUMNS).maybeSingle();
        if (saved.error) dbFailure(saved.error);
        return jsonResponse(200, { data: saved.data });
      }
      if (sub === 'items' && itemId && method === 'PATCH') {
        assertId(itemId);
        const input = await body(request), update = {};
        if (input.amount !== undefined) update.amount = money(input.amount, -100000000);
        if (input.label !== undefined) update.label = String(input.label || '').trim().slice(0, 80);
        if (input.note !== undefined) update.note = String(input.note || '').trim().slice(0, 200) || null;
        if (input.consultant_id) update.consultant_id = assertId(input.consultant_id);
        const saved = await db.from('settlement_internal_items').update(update).eq('id', itemId).select(ITEM_COLUMNS).maybeSingle();
        if (saved.error) dbFailure(saved.error);
        if (!saved.data) throw new ApiError(404, 'NOT_FOUND', '항목을 찾지 못했습니다.');
        return jsonResponse(200, { data: saved.data });
      }
      if (sub === 'items' && itemId && method === 'DELETE') {
        assertId(itemId);
        const removed = await db.from('settlement_internal_items').delete().eq('id', itemId);
        if (removed.error) dbFailure(removed.error);
        return jsonResponse(200, { data: null });
      }
    }

    if (resource === 'reminders' && method === 'POST') {
      if (!isConsultant(profile)) return jsonResponse(200, { data: { created: 0 } });
      const { data, error } = await db.rpc('settlement_reminders');
      if (error) { if (missingTable(error)) return jsonResponse(200, { data: { created: 0 } }); dbFailure(error); }
      return jsonResponse(200, { data: { created: Number(data) || 0 } });
    }
    throw new ApiError(404, 'NOT_FOUND', '요청한 기능을 찾지 못했습니다.');
  } catch (error) {
    return errorResponse(error, '정산 정보를 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.');
  }
}

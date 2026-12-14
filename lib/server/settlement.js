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

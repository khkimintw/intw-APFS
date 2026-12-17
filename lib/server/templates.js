// 양식 관리(관리자): 청구내역·관리일지·검토의견서 양식 파일을 버전으로 보관하고, 키마다 '사용 중' 하나를 고른다.
// 파일은 비공개 버킷 document-templates/{key}/… 에 브라우저가 직접 올리고, 여기서는 기록만 남긴다.
// 관리일지의 '사용 중' 파일은 빈 양식이 아니라 농금원에 낸 최신 관리일지(기준 파일)여도 된다 — 그 위에 새 기록을 쌓는다.
import { ApiError, assertAdmin } from './contracts';
import { authorizeRequest, errorResponse } from './routeAuth';

export const TEMPLATE_KEYS = ['settlement_claim', 'management_log', 'investor_review'];
export const TEMPLATE_BUCKET = 'document-templates';
const COLUMNS = 'id,key,file_name,storage_path,file_size,note,active,created_at,created_by';
const PATH_RE = /^(settlement_claim|management_log|investor_review)\/[a-z0-9]+-[a-z0-9]+\.(xlsx|pptx)$/;

/** 키의 '사용 중' 양식 바이트. 없거나 읽지 못하면 null(기본 양식을 쓴다). */
export async function activeTemplateBytes(db, key) {
  const { data, error } = await db.from('document_templates').select('storage_path,file_name,created_at').eq('key', key).eq('active', true).maybeSingle();
  if (error || !data) return null;
  const file = await db.storage.from(TEMPLATE_BUCKET).download(data.storage_path);
  if (file.error || !file.data) return null;
  return { bytes: Buffer.from(await file.data.arrayBuffer()), name: data.file_name, since: data.created_at };
}

async function json(request) { try { return await request.json(); } catch { throw new ApiError(400, 'INVALID_JSON', '요청 내용을 읽지 못했습니다.'); } }

export async function handleTemplates(request, segments = []) {
  try {
    const { db, profile } = await authorizeRequest(request);
    assertAdmin(profile);
    const method = request.method;
    const [id] = segments;
    if (id === 'file' && method === 'GET') {
      const key = new URL(request.url).searchParams.get('key');
      if (!TEMPLATE_KEYS.includes(key)) throw new ApiError(400, 'INVALID_VALUE', '양식 종류를 확인해 주세요.');
      const versionId = new URL(request.url).searchParams.get('id');
      let path = null, name = null;
      if (versionId) {
        const { data } = await db.from('document_templates').select('storage_path,file_name').eq('id', versionId).eq('key', key).maybeSingle();
        if (data) { path = data.storage_path; name = data.file_name; }
      } else {
        const { data } = await db.from('document_templates').select('storage_path,file_name').eq('key', key).eq('active', true).maybeSingle();
        if (data) { path = data.storage_path; name = data.file_name; }
      }
      if (!path) return new Response(null, { status: 204 });
      const file = await db.storage.from(TEMPLATE_BUCKET).download(path);
      if (file.error) throw new ApiError(503, 'TEMPLATE_UNAVAILABLE', '양식 파일을 읽지 못했습니다.');
      return new Response(file.data, { status: 200, headers: { 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(name || ''), 'Cache-Control': 'no-store' } });
    }
    if (!id && method === 'GET') {
      const { data, error } = await db.from('document_templates').select(COLUMNS).order('created_at', { ascending: false }).limit(300);
      if (error) throw new ApiError(503, 'DATA_UNAVAILABLE', '양식 목록을 읽지 못했습니다.');
      return Response.json({ data });
    }
    if (!id && method === 'POST') {
      const body = await json(request);
      if (!TEMPLATE_KEYS.includes(body.key)) throw new ApiError(400, 'INVALID_VALUE', '양식 종류를 확인해 주세요.');
      if (!PATH_RE.test(String(body.storage_path || '')) || !String(body.storage_path).startsWith(body.key + '/')) throw new ApiError(400, 'INVALID_VALUE', '파일 경로를 확인해 주세요.');
      const row = { key: body.key, storage_path: body.storage_path, file_name: String(body.file_name || '양식').slice(0, 200), file_size: Number(body.file_size) || null,
        note: String(body.note || '').slice(0, 500) || null, created_by: profile.id, active: false };
      const inserted = await db.from('document_templates').insert(row).select(COLUMNS).single();
      if (inserted.error) throw new ApiError(400, 'SAVE_FAILED', '양식을 저장하지 못했습니다.');
      if (body.activate !== false) await activate(db, inserted.data);
      return Response.json({ data: { ...inserted.data, active: body.activate !== false } }, { status: 201 });
    }
    if (id && id !== 'file') {
      const { data: current } = await db.from('document_templates').select(COLUMNS).eq('id', id).maybeSingle();
      if (!current) throw new ApiError(404, 'NOT_FOUND', '양식을 찾을 수 없습니다.');
      if (method === 'PATCH') {
        const body = await json(request);
        if ('note' in body) await db.from('document_templates').update({ note: String(body.note || '').slice(0, 500) || null }).eq('id', id);
        if (body.active === true) await activate(db, current);
        if (body.active === false) await db.from('document_templates').update({ active: false }).eq('id', id);
        return Response.json({ data: { id } });
      }
      if (method === 'DELETE') {
        await db.storage.from(TEMPLATE_BUCKET).remove([current.storage_path]);
        const { error } = await db.from('document_templates').delete().eq('id', id);
        if (error) throw new ApiError(400, 'DELETE_FAILED', '양식을 지우지 못했습니다.');
        return Response.json({ data: { id } });
      }
    }
    throw new ApiError(405, 'METHOD_NOT_ALLOWED', '지원하지 않는 요청입니다.');
  } catch (error) {
    return errorResponse(error, '양식 요청을 처리하지 못했습니다.');
  }
}

async function activate(db, row) {
  // 부분 고유 인덱스(key where active) 때문에 먼저 끈 뒤 켠다.
  await db.from('document_templates').update({ active: false }).eq('key', row.key).eq('active', true);
  const { error } = await db.from('document_templates').update({ active: true }).eq('id', row.id);
  if (error) throw new ApiError(400, 'SAVE_FAILED', '사용할 양식으로 바꾸지 못했습니다.');
}

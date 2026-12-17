// 자료·산출물의 Google Drive 링크(버전 관리).
// 무거운 파일은 인트윈 Drive에 올리고 링크만 남긴다. 같은 대상(source)의 링크는 V1, V2 … 로 쌓이고 화면은 최신만 보여 준다.
//  - 실제 화면: public.company_document_links (담당 컨설턴트·헤드·관리자 쓰기, 지우기는 관리자·올린 사람)
//  - 가상 화면: 가상 데이터의 docLinks 묶음(관리자끼리 공유)
import { supabase } from '../lib/supabase';
import { readPseudoData, writePseudoData } from './pseudoApi';
import { pseudoNotifyUpload } from './pseudoAvailability';

export const LINK_COLUMNS = 'id,company_id,category,title,url,drive_file_id,source,basis,needs_review,note,source_kind,source_ref,version,created_by,updated_by,created_at,updated_at';
export const OUTPUT_CATEGORIES = ['ai_report', 'review_opinion'];
export const SHARE_GUIDE = "Drive에서 공유를 '링크가 있는 모든 사용자(전체공유)'·보기 권한으로 바꾼 뒤 링크를 붙여 넣어 주세요. 공유가 안 된 링크는 다른 사람과 사수래 AI가 열 수 없어요.";

const isPseudo = session => !!session?.pseudoMode;
function db() {
  if (!supabase) throw new Error('저장소 설정을 확인하세요.');
  return supabase.from('company_document_links');
}

/** https 링크인지, Drive 폴더 링크가 아닌지 확인. 반환: 구글 Drive 파일 id(없으면 null) */
export function checkDriveUrl(url) {
  const value = String(url || '').trim();
  if (!/^https:\/\/\S+$/i.test(value)) throw new Error('https://로 시작하는 링크를 넣어 주세요.');
  if (/drive\.google\.com\/drive\/(u\/\d+\/)?folders\//.test(value)) throw new Error('폴더 링크는 안 돼요. 파일 하나의 링크를 넣어 주세요.');
  return value.match(/\/d\/([A-Za-z0-9_-]{10,})/)?.[1] || value.match(/[?&]id=([A-Za-z0-9_-]{10,})/)?.[1] || null;
}
export const isDriveUrl = url => /^https:\/\/(drive|docs)\.google\.com\//i.test(String(url || ''));

/** 같은 대상끼리 묶어 최신 버전과 이전 버전으로 나눈다. key = source_kind:source_ref (없으면 링크 id) */
export function groupVersions(links) {
  const groups = new Map();
  for (const link of links) {
    const key = link.source_kind && link.source_ref ? `${link.source_kind}:${link.source_ref}` : `link:${link.id}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(link);
  }
  for (const list of groups.values()) list.sort((a, b) => (b.version || 1) - (a.version || 1) || String(b.created_at).localeCompare(String(a.created_at)));
  return groups;
}
export const latestFor = (links, kind, ref) => groupVersions(links.filter(link => link.source_kind === kind && link.source_ref === String(ref))).values().next().value || [];

function pseudoRows() { return readPseudoData().docLinks || []; }
function savePseudoRows(rows) { const data = readPseudoData(); writePseudoData({ ...data, docLinks: rows }); }

/** 링크 목록. companyId 없으면 전체(관리자 화면). kinds로 source_kind를 거를 수 있다. */
export async function listLinks(session, { companyId, kinds } = {}) {
  if (isPseudo(session)) {
    return pseudoRows().filter(link => (!companyId || link.company_id === companyId) && (!kinds || kinds.includes(link.source_kind)));
  }
  let query = db().select(LINK_COLUMNS).order('created_at', { ascending: false }).limit(3000);
  if (companyId) query = query.eq('company_id', companyId);
  if (kinds) query = query.in('source_kind', kinds);
  const { data, error } = await query;
  if (error) throw new Error('링크를 불러오지 못했어요. 권한을 확인해 주세요.');
  return data || [];
}

/** 새 링크(또는 같은 대상의 새 버전)를 넣는다. */
export async function addLink(session, { companyId, category, title, url, sourceKind = null, sourceRef = null, note = null, userId = null }) {
  if (!companyId) throw new Error('경영체를 먼저 골라 주세요.');
  if (!String(title || '').trim()) throw new Error('이름을 넣어 주세요.');
  const driveId = checkDriveUrl(url);
  const existing = sourceKind && sourceRef ? (await listLinks(session, { companyId })).filter(link => link.source_kind === sourceKind && link.source_ref === String(sourceRef)) : [];
  const version = existing.reduce((max, link) => Math.max(max, link.version || 1), 0) + 1;
  const row = { company_id: companyId, category, title: String(title).trim().slice(0, 300), url: String(url).trim(), drive_file_id: driveId, source: 'manual', basis: 'manual',
    needs_review: false, note: note ? String(note).slice(0, 500) : null, source_kind: sourceKind, source_ref: sourceRef ? String(sourceRef) : null, version };
  if (isPseudo(session)) {
    const rows = pseudoRows();
    if (rows.some(link => link.company_id === companyId && link.url === row.url)) throw new Error('이미 등록된 링크예요.');
    const now = new Date().toISOString();
    const saved = { ...row, id: 'p-link-' + crypto.randomUUID(), created_by: userId, created_at: now, updated_at: now };
    const data = readPseudoData();
    const next = { ...data, docLinks: [saved, ...rows] };
    pseudoNotifyUpload(next, { companyId, actorId: userId, category, fileName: saved.title, link: true, version });
    writePseudoData(next);
    return saved;
  }
  const { data, error } = await db().insert(row).select(LINK_COLUMNS).single();
  if (error) throw new Error(error.code === '23505' ? '이미 등록된 링크예요.' : '링크를 저장하지 못했어요. 담당 경영체인지 확인해 주세요.');
  return data;
}

export async function updateLink(session, id, patch) {
  const next = { ...patch };
  if ('url' in next) next.drive_file_id = checkDriveUrl(next.url);
  if (isPseudo(session)) {
    savePseudoRows(pseudoRows().map(link => link.id === id ? { ...link, ...next, updated_at: new Date().toISOString() } : link));
    return;
  }
  const { error } = await db().update(next).eq('id', id);
  if (error) throw new Error(error.code === '23505' ? '이미 등록된 링크예요.' : '링크를 고치지 못했어요. 담당 경영체인지 확인해 주세요.');
}

export async function deleteLink(session, id) {
  if (isPseudo(session)) { savePseudoRows(pseudoRows().filter(link => link.id !== id)); return; }
  const { error, count } = await db().delete({ count: 'exact' }).eq('id', id);
  if (error || count === 0) throw new Error('링크를 지우지 못했어요. 관리자나 링크를 올린 사람만 지울 수 있어요.');
}

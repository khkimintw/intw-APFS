import { supabase } from '../lib/supabase';

export const COMPANY_DOCUMENT_CATEGORIES = [
  { id: 'ir_materials', label: 'IR 자료' },
  { id: 'business_plan', label: '사업계획서' },
  { id: 'diagnosis_report', label: '기업진단보고서' },
  { id: 'consulting_report_1', label: '컨설팅 보고서 · 1회차' },
  { id: 'consulting_report_2', label: '컨설팅 보고서 · 2회차' },
  { id: 'consulting_report_3', label: '컨설팅 보고서 · 3회차' },
  { id: 'performance_confirmation', label: '수행 확인서' },
  { id: 'other', label: '기타 자료' },
];
const BUCKET = 'company-documents';
const MAX_FILE_BYTES = 50 * 1024 * 1024;
const ALLOWED_EXTENSIONS = new Set(['pdf','hwp','hwpx','doc','docx','ppt','pptx','xls','xlsx','csv','txt']);

function requireStorage() {
  if (!supabase) throw new Error('자료 저장소 설정을 확인하세요.');
  return supabase.storage.from(BUCKET);
}
function safeName(value) {
  return String(value || '').normalize('NFKC').replace(/[\\/]/g, '_').replace(/[^a-zA-Z0-9가-힣._-]/g, '_').slice(-120) || 'document';
}
export function validateCompanyDocument(file) {
  const ext = (String(file?.name || '').match(/\.([a-z0-9]+)$/i) || [])[1]?.toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(ext)) throw new Error('PDF, HWP, HWPX, Word, PowerPoint, Excel, CSV, TXT 파일만 올릴 수 있습니다.');
  if (!file?.size) throw new Error('빈 파일은 올릴 수 없습니다.');
  if (file.size > MAX_FILE_BYTES) throw new Error('파일은 50MB 이하로 선택하세요.');
}
export async function listCompanyDocuments(companyId) {
  const bucket = requireStorage();
  const groups = await Promise.all(COMPANY_DOCUMENT_CATEGORIES.map(async category => {
    const { data, error } = await bucket.list(companyId + '/' + category.id, { limit: 100, offset: 0, sortBy: { column: 'created_at', order: 'desc' } });
    if (error) throw new Error('자료 목록을 불러오지 못했습니다. 회사 접근 권한을 확인하세요.');
    return (data || []).filter(item => item.id && item.name).map(item => ({
      id: item.id, name: item.name.replace(/^[0-9a-f-]{36}__/i, ''),
      path: companyId + '/' + category.id + '/' + item.name, category: category.id,
      size: Number(item.metadata?.size || 0), created_at: item.created_at || item.updated_at || null,
      owner_id: item.owner_id || item.owner || null,
    }));
  }));
  return groups.flat().sort((a,b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
}
export async function uploadCompanyDocument(companyId, category, file) {
  validateCompanyDocument(file);
  if (!COMPANY_DOCUMENT_CATEGORIES.some(item => item.id === category)) throw new Error('자료 구분을 확인하세요.');
  const path = companyId + '/' + category + '/' + crypto.randomUUID() + '__' + safeName(file.name);
  const { error } = await requireStorage().upload(path, file, { cacheControl: '3600', upsert: false, contentType: file.type || 'application/octet-stream' });
  if (error) throw new Error('자료를 저장하지 못했습니다. 파일 크기와 권한을 확인하세요.');
  return path;
}
export async function downloadCompanyDocument(path) {
  const { data, error } = await requireStorage().download(path);
  if (error || !data) throw new Error('자료를 내려받지 못했습니다. 파일 권한 또는 저장 상태를 확인하세요.');
  return data;
}
// 바로 지우지 않고 {회사}/trash/{시각}/{구분}/{파일} 로 옮긴다. 관리자는 활동 기록에서 원래 자리로 되돌릴 수 있다.
export function trashPathFor(path) {
  const [companyId, ...rest] = String(path).split('/');
  return companyId + '/trash/' + Date.now() + '/' + rest.join('/');
}
export async function deleteCompanyDocument(path) {
  const { error } = await requireStorage().move(path, trashPathFor(path));
  if (error) throw new Error('자료를 빼지 못했습니다. 관리자에게 권한을 확인해 주세요.');
}
// 파일만 삭제: Drive 링크 버전이 붙은 파일을 저장소에서 아예 지운다(휴지통 아님 → 용량이 줄어든다). 링크 버전은 그대로 남는다.
// 권한이 없으면 저장소가 오류 없이 빈 결과를 돌려주므로 지운 개수로 확인한다.
export async function removeCompanyDocumentFile(path) {
  const { data, error } = await requireStorage().remove([path]);
  if (error || !data?.length) throw new Error('파일을 지우지 못했어요. Drive 링크 버전이 있는 파일만 담당자가 지울 수 있고, 링크가 없으면 관리자나 올린 사람만 지울 수 있어요.');
}
// 자료 구분을 바꾼다 = 같은 회사 폴더 안에서 구분 폴더로 옮긴다. 활동 기록에서 되돌릴 수 있다.
export async function moveCompanyDocument(path, category) {
  if (!COMPANY_DOCUMENT_CATEGORIES.some(item => item.id === category)) throw new Error('자료 구분을 확인하세요.');
  const [companyId, , ...rest] = String(path).split('/');
  const { error } = await requireStorage().move(path, companyId + '/' + category + '/' + rest.join('/'));
  if (error) throw new Error('자료 구분을 바꾸지 못했습니다. 같은 이름의 파일이 있거나 권한이 없을 수 있어요.');
}
export function companyDocumentCategoryLabel(category) {
  return COMPANY_DOCUMENT_CATEGORIES.find(item => item.id === category)?.label || '기타 자료';
}
// 외부 링크 자료 (관리일지 시트의 Google Drive 첨부 등) — public.company_document_links
const LINK_COLUMNS = 'id,company_id,category,title,url,source,basis,needs_review,note,created_at,updated_at';
function requireDb() {
  if (!supabase) throw new Error('자료 저장소 설정을 확인하세요.');
  return supabase.from('company_document_links');
}
export async function listCompanyDocumentLinks(companyId) {
  const { data, error } = await requireDb().select(LINK_COLUMNS).eq('company_id', companyId).not('category', 'in', '(ai_report,review_opinion)').order('category').order('title');
  if (error) throw new Error('링크 자료를 불러오지 못했습니다. 회사 접근 권한을 확인하세요.');
  return (data || []).map(link => ({ ...link, link: true, name: link.title, path: 'link:' + link.id }));
}
export function validateDocumentLink(title, url) {
  if (!String(title || '').trim()) throw new Error('자료 이름을 입력하세요.');
  if (!/^https:\/\/\S+$/i.test(String(url || '').trim())) throw new Error('https://로 시작하는 링크를 입력하세요.');
}
export async function addCompanyDocumentLink(companyId, { category, title, url }) {
  validateDocumentLink(title, url);
  if (!COMPANY_DOCUMENT_CATEGORIES.some(item => item.id === category)) throw new Error('자료 구분을 확인하세요.');
  const { error } = await requireDb().insert({ company_id: companyId, category, title: title.trim(), url: url.trim(), source: 'manual', basis: 'manual' });
  if (error) throw new Error(error.code === '23505' ? '이미 등록된 링크입니다.' : '링크를 저장하지 못했습니다. 담당 기업인지 확인하세요.');
}
export async function updateCompanyDocumentLink(id, patch) {
  if (patch.category && !COMPANY_DOCUMENT_CATEGORIES.some(item => item.id === patch.category)) throw new Error('자료 구분을 확인하세요.');
  const { error } = await requireDb().update(patch).eq('id', id);
  if (error) throw new Error('링크 정보를 바꾸지 못했습니다. 담당 기업인지 확인하세요.');
}
export async function deleteCompanyDocumentLink(id) {
  const { error } = await requireDb().delete().eq('id', id);
  if (error) throw new Error('링크를 삭제하지 못했습니다. 관리자에게 권한을 확인해 주세요.');
}

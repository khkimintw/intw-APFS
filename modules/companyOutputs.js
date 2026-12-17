// 경영체 산출물(사수래 AI 보고서·검토의견서) 읽기·내려받기·지우기.
//  - 실제 화면: 서버 /companies/:id/outputs (관리자·담당 컨설턴트·헤드)
//  - 가상 화면: AI 보고서는 서버의 가상 실행 기록 + 체험(15초) 기록, 검토의견서는 이 브라우저(IndexedDB)
import { supabase } from '../lib/supabase';
import { apiRequest, readAnalysisStatus } from './api';
import { removeStored } from './reviewRuns';

const REVIEW_DB = 'apfs-investor-reviews';

function reviewStore(mode, work) {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(REVIEW_DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore('runs', { keyPath: ['account', 'id'] });
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction('runs', mode);
      const out = work(tx.objectStore('runs'));
      tx.oncomplete = () => { db.close(); resolve(out?.result); };
      tx.onabort = () => { db.close(); reject(tx.error); };
    };
  });
}
const pseudoReviews = account => reviewStore('readonly', store => store.getAll(IDBKeyRange.bound([account, ''], [account, '￿'])));

/** {ai: [{id,status,started_at,finished_at,simulated?,report?}], reviews: [{id,created_at,ppt_name,pdf_name,has_ppt,has_pdf,error,edited,created_by}]} */
export async function listOutputs(session, company, profile) {
  if (session?.pseudoMode) {
    const [status, local, reviews] = await Promise.all([
      readAnalysisStatus(session, company.id).catch(() => ({ history: [] })),
      apiRequest(session, '/pseudo-ai-runs').catch(() => []),
      pseudoReviews(profile?.id || '').catch(() => []),
    ]);
    const ai = [...(status?.history || []), ...(Array.isArray(local) ? local : []).filter(run => run.company_id === company.id)]
      .sort((a, b) => String(b.started_at).localeCompare(String(a.started_at)));
    return {
      ai,
      reviews: reviews.filter(entry => entry.companyId === company.id).map(entry => ({ id: entry.id, created_at: entry.finished || entry.time, ppt_name: entry.ppt ? entry.filename : null, pdf_name: entry.pdf?.name || null,
        has_ppt: !!entry.ppt, has_pdf: !!entry.pdf, error: entry.error || null, edited: !!entry.edited, created_by: profile?.id, pseudo: true }))
        .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))),
    };
  }
  const data = await apiRequest(session, `/companies/${encodeURIComponent(company.id)}/outputs`);
  return { ai: data?.ai || [], reviews: (data?.reviews || []).map(row => ({ ...row, has_ppt: !!row.ppt_path, has_pdf: !!row.pdf_path })) };
}

/** AI 보고서 내용(JSON). */
export async function aiReport(session, company, run) {
  if (run.report) return run.report;
  const data = await readAnalysisStatus(session, company.id, undefined, run.id);
  if (!data?.report) throw new Error('보고서를 찾지 못했어요.');
  return data.report;
}

/** 검토의견서 PPT·PDF 파일 받기 → {blob, name} */
export async function reviewFile(session, company, review, which, profile) {
  if (review.pseudo) {
    const entry = await reviewStore('readonly', store => store.get([profile?.id || '', review.id]));
    const blob = which === 'pdf' ? entry?.pdf : entry?.ppt;
    if (!blob) throw new Error('이 브라우저에 파일이 없어요.');
    return { blob, name: which === 'pdf' ? (entry.pdf.name || 'review.pdf') : entry.filename };
  }
  const out = await apiRequest(session, `/companies/${encodeURIComponent(company.id)}/review-file?run=${encodeURIComponent(review.id)}&file=${which}`);
  if (!out?.url) throw new Error('저장된 파일을 찾지 못했어요.');
  const response = await fetch(out.url);
  if (!response.ok) throw new Error('파일을 내려받지 못했어요.');
  return { blob: await response.blob(), name: out.name };
}

export async function deleteAiRun(session, run) {
  if (run.simulated || String(run.id).startsWith('p-')) {
    await apiRequest(session, '/pseudo-ai-runs/' + encodeURIComponent(run.id), { method: 'DELETE' });
    return;
  }
  if (!supabase) throw new Error('저장소 설정을 확인하세요.');
  const { error, count } = await supabase.from('company_ai_report_runs').delete({ count: 'exact' }).eq('id', run.id);
  if (error || !count) throw new Error('보고서를 지우지 못했어요. 관리자나 분석을 요청한 사람만 지울 수 있어요.');
}

export async function deleteReview(session, review, profile) {
  if (review.pseudo) { await reviewStore('readwrite', store => store.delete([profile?.id || '', review.id])); return; }
  if (!supabase) throw new Error('저장소 설정을 확인하세요.');
  const { error, count } = await supabase.from('review_opinion_runs').delete({ count: 'exact' }).eq('id', review.id);
  if (error || !count) throw new Error('검토의견서를 지우지 못했어요. 관리자만 지울 수 있어요.');
  await removeStored(session, review.ppt_path);
  await removeStored(session, review.pdf_path);
}

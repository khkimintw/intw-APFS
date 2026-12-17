'use client';
import { useEffect, useMemo, useState } from 'react';
import { extractInvestorReview, apiRequest } from '../modules/api';
import { downloadBlob } from '../modules/exportXlsx';
import { REVIEW_SAMPLE_URL, fillReviewTemplate, interestOf, isReviewEligible, loadDefaultTemplate, reviewSummary, reviewValues, wantsFollowup } from '../modules/investorReview';
import { koreaTimestamp } from '../modules/operationsDashboard';
import { AIRunProgress } from './AIProgress';
import { saveRun, replacePpt, fetchRunFile } from '../modules/reviewRuns';

const ESTIMATE_MS = 35000;
const SOURCE_LABEL = { text: '자동 읽기', ai: 'AI 읽기' };
const SOURCE_HINT = { text: 'ASSIST 검토의견서 표를 글자 위치 그대로 읽었어요(AI 사용 안 함).', ai: 'ASSIST 양식이 아니라 AI가 읽었어요. 원문과 꼭 비교해 주세요.' };
const PREVIEW_TEXT = [['market', 'MARKET'], ['product', 'PRODUCT(TECH)'], ['team', 'COMPANY'], ['comment', '종합의견']];
const FOLLOWUP_OPTIONS = ['희망', '미희망'];
const FIELDS = [['investor', '소속(투자사)', 'input'], ['interest', '투자관심도(1~5)', 'input'], ['followup', '후속 미팅', 'input'],
  ['reviewer', '성명', 'input'], ['title', '직함', 'input'], ['phone', '연락처', 'input'], ['email', '이메일', 'input'],
  ['market', 'MARKET', 'textarea'], ['product', 'PRODUCT (TECH)', 'textarea'], ['team', 'COMPANY', 'textarea'], ['comment', '종합의견', 'textarea'], ['request', '보완 요청', 'textarea']];
const SECTIONS = [['MARKET', 'MARKET (투자자별 검토 결과)'], ['PRODUCT', 'PRODUCT (TECH) (투자자별 검토 결과)'], ['TEAM', 'COMPANY (투자자별 검토 결과)'], ['OVERALL', '종합의견 (투자자별 검토 결과)']];

async function historyRequest(account, entry) {
  const db = await new Promise((resolve, reject) => {
    const req = indexedDB.open('apfs-investor-reviews', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('runs', { keyPath: ['account', 'id'] });
    req.onerror = () => reject(req.error);
    req.onsuccess = () => resolve(req.result);
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('runs', entry ? 'readwrite' : 'readonly');
      const store = tx.objectStore('runs');
      const req = entry ? store.put({ ...entry, account }) : store.getAll(IDBKeyRange.bound([account, ''], [account, '￿']));
      tx.oncomplete = () => resolve(req.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}

// 실제 PPT 양식(public/templates · 농금원 실사용 검토의견서)과 같은 순서로 그린 축소 미리보기
function SlideThumbs({ values, rows }) {
  const head = title => <><b className="thumb-title">검토의견서</b><span className="thumb-line">{values.YEAR}년 농림수산식품경영체 {values.ROUND} 사업설명회(IR) · 기업명 {values.COMPANY}</span>{title && <i className="thumb-band">{title}</i>}</>;
  const leads = rows.map((row, i) => ({ row, n: i + 1 })).filter(({ row }) => wantsFollowup(row.followup));
  const slides = [
    <div className="thumb-cover" key="cover"><span className="thumb-tag">{values.YEAR}년 농림수산식품경영체<br />{values.ROUND} 사업설명회(IR)</span>
      <small>{values.IR_DATE}</small><strong>검토의견서</strong><i className="thumb-bar" /><span className="thumb-meta">기업명 l {values.COMPANY}</span></div>,
    <div className="thumb-body" key="guide">{head('')}<p className="thumb-guide">평가 항목 안내 · MARKET · PRODUCT (TECH) · COMPANY · 종합의견 · 투자관심도(1~5) · 후속 미팅 의향</p></div>,
    ...SECTIONS.map(([key, title]) => <div className="thumb-body" key={key}>{head(title)}
      <table><tbody>{rows.map((_, i) => <tr key={i}><td>{i + 1}</td><td>{values[`${key}_${i + 1}`]}</td></tr>)}</tbody></table></div>),
    <div className="thumb-body" key="interest">{head('투자 관심도')}
      <div className="thumb-kpis"><span>참여 투자자 수<em>{values.INVESTOR_COUNT}명</em></span><span>최고점수<em>{values.MAX_SCORE}</em></span><span>최저점수<em>{values.MIN_SCORE}</em></span><span>평균점수<em>{values.AVG_SCORE}</em></span></div>
      <table><thead><tr><th>소속</th><th>성명</th><th>관심도</th><th>의견번호</th></tr></thead><tbody>
        {leads.length ? leads.map(({ row, n }) => <tr key={n}><td>{row.investor || '-'}</td><td>{row.reviewer || '-'}</td><td>{values['INTEREST_' + n]}</td><td>{n}</td></tr>) : <tr><td>-</td><td>-</td><td>-</td><td>-</td></tr>}
      </tbody></table></div>,
  ];
  return <ol className="review-thumbs">{slides.map((slide, i) => <li key={i}><div className="review-thumb">{slide}</div><small>{i + 1}장</small></li>)}</ol>;
}

export default function InvestorReview({ companies, rounds = [], session, account, peopleById = {} }) {
  const pseudo = Boolean(session?.pseudoMode);
  const eligible = useMemo(() => companies.filter(company => isReviewEligible(company, new Date(), rounds)), [companies, rounds]);
  const [companyId, setCompanyId] = useState('');
  const [pdf, setPdf] = useState(null);
  const [template, setTemplate] = useState(null);
  const [result, setResult] = useState(null);
  const [draft, setDraft] = useState(null);
  const [history, setHistory] = useState([]);
  const [run, setRun] = useState(null);
  const [error, setError] = useState('');
  const [dragging, setDragging] = useState(false);
  // PDF를 읽은 뒤 PPT를 만들기 전 확인·수정하는 단계
  const [preview, setPreview] = useState(null);
  const [mismatchOk, setMismatchOk] = useState(false);
  const busy = Boolean(run);
  const company = eligible.find(item => item.id === companyId);
  const consultantOf = target => peopleById[target?.consultant_id]?.display_name || '';
  const [notice, setNotice] = useState('');
  // 가상 화면은 이 브라우저(IndexedDB), 실제 화면은 서버에 저장해 어느 PC에서나 같은 이력을 본다.
  const refresh = async () => {
    if (pseudo) { const rows = await historyRequest(account); setHistory(rows.sort((a, b) => b.time.localeCompare(a.time))); return; }
    const rows = await apiRequest(session, '/review-runs');
    setHistory((rows || []).map(row => ({ ...row, id: row.id, time: row.created_at, finished: row.created_at, company: row.company_name, companyId: row.company_id, filename: row.ppt_name, ppt: !!row.ppt_path, pdf: row.pdf_path ? { name: row.pdf_name } : null, error: row.error, server: true })));
  };
  // 예전에 이 브라우저에만 저장된 이력을 서버로 한 번 옮긴다(실패해도 로컬 이력은 그대로 둔다).
  async function migrateLocal() {
    if (pseudo) return;
    let moved = 0;
    try {
      const local = await historyRequest(account);
      for (const entry of local.filter(item => !item.migrated)) {
        try { await saveRun(session, entry); await historyRequest(account, { ...entry, migrated: true }); moved++; } catch { /* 다음 접속 때 다시 시도 */ }
      }
    } catch { /* 이 브라우저에 로컬 이력이 없으면 건너뜀 */ }
    if (moved) { setNotice(`이 브라우저에 있던 이전 이력 ${moved}건을 서버로 옮겼어요.`); await refresh().catch(() => {}); }
  }
  useEffect(() => { refresh().catch(() => setError('이력을 읽지 못했어요. 새로고침해 주세요.')).finally(() => migrateLocal()); }, [account]); // eslint-disable-line react-hooks/exhaustive-deps
  const saveHistory = async entry => { if (pseudo) await historyRequest(account, entry); else await saveRun(session, entry); await refresh(); };
  async function fileOf(row, which) {
    if (!row.server) return row[which];
    const { blob, name } = await fetchRunFile(session, row.id, which);
    return which === 'pdf' ? new File([blob], name || row.pdf?.name || 'review.pdf', { type: 'application/pdf' }) : blob;
  }
  async function save(row, which) { try { const file = await fileOf(row, which); downloadBlob(file, which === 'pdf' ? row.pdf.name : row.filename); } catch (problem) { setError(problem.message); } }
  async function openRow(row) {
    try {
      const target = companies.find(item => item.id === row.companyId) || { business_name: row.company };
      if (row.server) {
        const ppt = await fileOf(row, 'ppt');
        const values = reviewValues({ company: target, rows: row.rows || [], meta: row.meta || {}, consultant: consultantOf(target) });
        setResult({ ...row, ppt, values, rows: row.rows || [], meta: row.meta || {} });
      } else setResult(row);
      setDraft(null); setCompanyId(eligible.some(item => item.id === row.companyId) ? row.companyId : '');
    } catch (problem) { setError(problem.message); }
  }
  async function retryRow(row) { try { const file = await fileOf(row, 'pdf'); setCompanyId(row.companyId); selectPdf(file); setResult(null); } catch (problem) { setError(problem.message); } }

  function selectPdf(file) {
    setError(''); setPreview(null); setMismatchOk(false);
    if (!file) { setPdf(null); return; }
    if (!/\.pdf$/i.test(file.name) || file.size > 4000000) { setPdf(null); setError('4MB 이하 PDF 파일을 선택하세요.'); return; }
    setPdf(file);
  }

  async function build(target, rows, meta) {
    const values = reviewValues({ company: target, rows, meta, consultant: consultantOf(target) });
    const source = template ? await template.arrayBuffer() : await loadDefaultTemplate();
    const { blob, slides } = await fillReviewTemplate(source, values, rows.length);
    return { values, ppt: blob, slides };
  }

  // 1단계: PDF 읽기 → 미리보기 표(고칠 수 있음)
  async function readPdf() {
    if (!company || !pdf || busy) return;
    const started = { id: crypto.randomUUID(), time: new Date().toISOString(), company: company.business_name, companyId, pdf, filename: company.business_name + '_검토의견서.pptx' };
    setRun({ status: 'running', started_at: started.time, simulate_ms: ESTIMATE_MS, phase: 'read' });
    setError(''); setResult(null); setDraft(null); setPreview(null); setMismatchOk(false);
    try {
      const data = await extractInvestorReview(session, company, pdf);
      const rows = (data.rows || []).map(row => ({ ...row }));
      if (!rows.length) throw new Error('PDF에서 투자사 의견을 찾지 못했어요. 기업과 PDF가 맞는지 확인해 주세요.');
      setPreview({ ...started, rows, meta: { ...(data.meta || {}) }, source: data.source || 'ai', mismatch: data.company_mismatch || null });
    } catch (err) {
      // 서버의 'INVALID_ID'는 화면에 남아 있던 옛 선택값 때문이므로, 무슨 일인지와 해결 방법을 알려 준다.
      const message = /대상 ID/.test(err.message || '') ? '선택한 기업 정보를 다시 불러와야 해요. 화면을 새로고침한 뒤 기업을 다시 골라 주세요.' : err.message;
      setError(message);
      await saveHistory({ ...started, error: message }).catch(() => {});
    } finally { setRun(null); }
  }

  // 2단계: 확인한 값으로 PPT 만들기
  async function generate() {
    if (!preview || busy) return;
    if (preview.mismatch && !mismatchOk) { setError('PDF의 경영체명이 고른 기업과 달라요. 같은 기업이 맞으면 확인 칸을 체크해 주세요.'); return; }
    const target = companies.find(item => item.id === preview.companyId) || { business_name: preview.company };
    const rows = preview.rows.filter(row => row.investor || row.comment || row.market);
    if (!rows.length) { setError('투자사를 한 곳 이상 남겨 주세요.'); return; }
    setRun({ status: 'running', started_at: new Date().toISOString(), simulate_ms: 4000, phase: 'build' });
    setError('');
    const started = { ...preview };
    delete started.rows; delete started.mismatch;
    try {
      const meta = { ...preview.meta, source: preview.source };
      const built = await build(target, rows, meta);
      const done = { ...started, rows, meta, ...built, finished: new Date().toISOString() };
      setResult(done); setPreview(null);
      await saveHistory(done).catch(() => setError('PPT는 만들었지만 이력을 저장하지 못했어요. 방금 만든 PPT는 아래에서 바로 내려받을 수 있어요.'));
    } catch (err) {
      setError('PPT를 만들지 못했어요: ' + err.message);
    } finally { setRun(null); }
  }

  const editPreview = (i, field, value) => setPreview(current => ({ ...current, rows: current.rows.map((row, j) => j === i ? { ...row, [field]: value } : row) }));
  const editPreviewMeta = (field, value) => setPreview(current => ({ ...current, meta: { ...current.meta, [field]: value } }));
  const previewSummary = preview ? reviewSummary(preview.rows) : null;

  // 읽은 값을 고친 뒤 PDF를 다시 읽지 않고 PPT만 새로 만든다.
  async function rebuild() {
    if (!result || !draft) return;
    const target = companies.find(item => item.id === result.companyId) || { business_name: result.company };
    setError('');
    try {
      const rows = draft.filter(row => row.investor || row.comment);
      if (!rows.length) throw new Error('투자사를 한 곳 이상 남겨 주세요.');
      const built = await build(target, rows, result.meta);
      const next = { ...result, rows, ...built, finished: new Date().toISOString(), edited: true };
      setResult(next); setDraft(null);
      if (pseudo) await saveHistory(next).catch(() => {});
      else { const stored = history.find(item => item.id === next.id); if (stored) { await replacePpt(session, stored, next).catch(() => setError('수정한 PPT를 서버에 저장하지 못했어요. 방금 만든 PPT는 바로 내려받을 수 있어요.')); await refresh().catch(() => {}); } else await saveHistory(next).catch(() => {}); }
    } catch (err) { setError(err.message); }
  }

  const editRow = (i, field, value) => setDraft(rows => rows.map((row, j) => j === i ? { ...row, [field]: value } : row));
  const summary = result ? reviewSummary(result.rows) : null;
  const status = busy ? ['running', run?.phase === 'read' ? '읽는 중' : '만드는 중'] : result ? ['done', '완료'] : preview ? ['running', '확인 대기'] : error ? ['failed', '실패'] : ['idle', '대기'];

  return <div className="investor-review">
    <div className="investor-review-grid">
      <section className="surface review-input">
        <h2>검토 의견서 PPT 만들기</h2>
        <p className="review-lead">ASSIST에서 인쇄(PDF로 저장)한 <b>IR 투자자 검토의견서</b>를 올리면 투자사별 MARKET·PRODUCT·COMPANY·종합의견, 투자관심도, 후속 미팅 의향을 읽어요. 읽은 값을 표에서 확인·수정한 뒤 농금원 검토의견서 PPT로 만들어요.</p>
        <fieldset disabled={busy}>
          <label className="review-step"><span><b>1</b>기업 고르기</span>
            <select value={companyId} onChange={e => { setCompanyId(e.target.value); setResult(null); setDraft(null); setError(''); setPreview(null); setMismatchOk(false); }}>
              <option value="">IR 발표를 마친 기업 선택</option>
              {eligible.map(item => <option key={item.id} value={item.id}>{item.business_name}{item.ir_round ? ` · ${item.ir_round}회차` : ''}</option>)}
            </select>
            {!eligible.length && <small>IR 발표를 마친 기업이 아직 없어요.</small>}
          </label>
          <div className="review-step"><span><b>2</b>PDF 끌어다 놓기</span>
            <label className={'review-drop' + (dragging ? ' over' : '')} onDragOver={e => { e.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={e => { e.preventDefault(); setDragging(false); if (!busy) selectPdf(e.dataTransfer.files[0]); }}>
              <span className="review-drop-icon" aria-hidden="true">⇪</span>
              <span>검토 의견서 PDF를 여기에 놓거나 <u>파일 선택</u></span>
              <small>4MB 이하 PDF · ASSIST 화면에서 인쇄 → PDF로 저장한 파일</small>
              <input type="file" accept=".pdf,application/pdf" onChange={e => { if (e.target.files.length) selectPdf(e.target.files[0]); e.target.value = ''; }} />
            </label>
            {pdf && <span className="review-file"><span aria-hidden="true">📄</span>{pdf.name}<button type="button" aria-label="선택한 PDF 지우기" onClick={() => selectPdf(null)}>×</button></span>}
            {pseudo && <a className="text-button review-sample" href={REVIEW_SAMPLE_URL} download="은하수양봉_검토의견서_샘플.pdf">테스트용 샘플 PDF 받기 (ASSIST 양식 · 은하수양봉 · 가상 데이터)</a>}
          </div>
          <div className="review-step"><span><b>3</b>{preview ? '확인하고 PPT 만들기' : 'PDF 읽기'}</span>
            {preview
              ? <button className="primary review-go" disabled={busy || (preview.mismatch && !mismatchOk)} onClick={generate}>{busy ? 'PPT 만드는 중…' : `이 값으로 PPT 만들기 (투자사 ${preview.rows.length}곳)`}</button>
              : <button className="primary review-go" disabled={!company || !pdf || busy} onClick={readPdf}>{busy ? 'PDF 읽는 중…' : 'PDF 읽기'}</button>}
            {preview && <button type="button" className="text-button" disabled={busy} onClick={() => { setPreview(null); setMismatchOk(false); setPdf(null); }}>다른 PDF 다시 올리기</button>}
            <small className="review-hint">{preview ? '아래 표에서 PDF 원문과 비교해 틀린 값을 고친 뒤 PPT를 만드세요. 만든 뒤에도 값을 고쳐 다시 만들 수 있어요.' : 'ASSIST 양식은 AI 없이 몇 초 만에 읽어요. 다른 양식은 AI(관리자 > 연동 키의 OpenAI 키)로 30초 안팎 걸려요.'}</small>
          </div>
          <details className="review-template">
            <summary>PPT 양식 {template ? `· ${template.name}` : '· 농금원 검토의견서 양식 사용 중'}</summary>
            <p>기본 양식은 농금원 실사용 검토의견서(표지·평가 안내·MARKET·PRODUCT·COMPANY·종합의견·투자 관심도, 7장)예요. 투자사가 10곳을 넘으면 표에 줄을 늘리고, 의견이 길어 한 장을 넘치면 글자를 줄이거나 같은 모양의 슬라이드를 이어 붙여요(제목에 ‘(계속)’). 다른 양식을 쓰려면 PPTX 안에 {'{{COMPANY}}'}, {'{{ROUND}}'}, {'{{MARKET_1}}'}, {'{{OVERALL_1}}'}, {'{{LEAD_ORG_1}}'} 처럼 칸 이름을 적어 두세요.</p>
            <div className="review-template-actions">
              <label className="ghost-button">다른 양식 올리기<input type="file" accept=".pptx" hidden onChange={e => { setTemplate(e.target.files[0] || null); e.target.value = ''; }} /></label>
              {template ? <button type="button" className="text-button" onClick={() => setTemplate(null)}>기본 양식으로 되돌리기</button> : <a className="text-button" href="/templates/investor-review-template.pptx" download="검토의견서_양식.pptx">기본 양식 받기</a>}
            </div>
          </details>
        </fieldset>
        {error && <p className="review-error" role="alert">{error}</p>}
      </section>

      <section className="surface review-result" aria-busy={busy}>
        <div className="review-result-head"><h2>결과</h2><span className={'review-badge ' + status[0]}>{status[1]}</span></div>
        {busy ? <AIRunProgress run={run} estimate={run.phase === 'read' ? ESTIMATE_MS : 4000} note={run.phase === 'read' ? 'PDF를 읽는 중이에요 · ASSIST 양식은 몇 초, 다른 양식은 AI로 30초 안팎 · 끝날 때까지 이 화면을 열어 두세요.' : '확인한 값으로 PPT 칸을 채우는 중이에요.'} />
          : preview ? <div className="review-empty"><p><b>PDF를 읽었어요 · {SOURCE_LABEL[preview.source] || preview.source}</b><br />투자사 {previewSummary.count}곳 · 평균 투자관심도 {previewSummary.average} · 후속 미팅 희망 {previewSummary.followupYes}명. 아래 표에서 값을 확인한 뒤 <b>이 값으로 PPT 만들기</b>를 누르세요.</p></div>
          : result ? <>
            <SlideThumbs values={result.values} rows={result.rows} />
            <p className="review-note">농금원 검토의견서 양식으로 {result.slides}장을 만들었어요. 투자사 {summary.count}곳 · 평균 관심도 {summary.average} · 후속 미팅 희망 {summary.followupYes}곳{(result.source || result.meta?.source) ? ` · ${SOURCE_LABEL[result.source || result.meta?.source] || ''}` : ''}{result.edited ? ' · 값 수정 반영' : ''}</p>
            <div className="review-file-row">
              <div><b>{result.filename}</b><small>{koreaTimestamp(result.finished)}</small></div>
              <button className="primary" onClick={() => downloadBlob(result.ppt, result.filename)}>PPT 내려받기</button>
              <button className="ghost-button" onClick={() => setDraft(draft ? null : result.rows.map(row => ({ ...row })))}>{draft ? '수정 닫기' : '값 고치고 다시 만들기'}</button>
            </div>
            {draft ? <div className="review-edit">
              {draft.map((row, i) => <fieldset key={i}><legend>{i + 1}. {row.investor || '투자사'}{row.page ? <small> · PDF {row.page}쪽</small> : null}</legend>
                {FIELDS.map(([field, label, kind]) => <label key={field} className={kind === 'textarea' ? 'wide' : ''}>{label}
                  {kind === 'textarea' ? <textarea rows={field === 'request' ? 2 : 3} value={row[field] || ''} onChange={e => editRow(i, field, e.target.value)} /> : <input value={row[field] || ''} onChange={e => editRow(i, field, e.target.value)} />}</label>)}
                <button type="button" className="text-button danger" onClick={() => { if (window.confirm('이 투자사 의견을 목록에서 뺄까요? 작성한 내용이 함께 지워집니다.')) setDraft(rows => rows.filter((_, j) => j !== i)); }}>이 투자사 빼기</button>
              </fieldset>)}
              <button className="primary" onClick={rebuild}>고친 값으로 다시 만들기</button>
            </div>
              : <details className="review-read"><summary>PDF에서 읽은 값 보기</summary>
                <table><thead><tr><th>#</th><th>투자사</th><th>관심도</th><th>후속 미팅</th><th>쪽</th></tr></thead><tbody>
                  {result.rows.map((row, i) => <tr key={i}><td>{i + 1}</td><td>{row.investor}</td><td>{interestOf(row) ?? (row.score || '—')}</td><td>{row.followup}</td><td>{row.page || '—'}</td></tr>)}
                </tbody></table></details>}
          </>
            : <div className="review-empty"><div className="review-thumbs ghost">{[1, 2, 3].map(n => <span key={n}><i />{n}장</span>)}</div>
              <p>기업과 PDF를 고르고 <b>PDF 읽기</b>를 누르면 읽은 값을 표로 보여 줘요. 확인한 뒤 PPT를 만들면 이곳에 슬라이드 미리보기가 나와요.</p></div>}
      </section>
    </div>

    {preview && <section className="surface review-preview" aria-label="PDF에서 읽은 값 확인">
      <div className="review-result-head"><h2>읽은 값 확인</h2><span className={'review-badge ' + (preview.source === 'text' ? 'done' : 'running')} title={SOURCE_HINT[preview.source] || ''}>{SOURCE_LABEL[preview.source] || preview.source}</span>
        <small className="review-note">{SOURCE_HINT[preview.source] || ''}</small></div>
      {preview.mismatch && <div className="review-mismatch" role="alert">
        <p>PDF의 경영체명은 <b>{preview.mismatch.pdf}</b>, 고른 기업은 <b>{preview.mismatch.selected}</b>예요. 다른 기업의 의견서를 올렸는지 확인해 주세요.</p>
        <label><input type="checkbox" checked={mismatchOk} onChange={e => { setMismatchOk(e.target.checked); setError(''); }} /> 같은 기업이 맞아요(이름 표기만 달라요). 이대로 PPT를 만들게요.</label>
      </div>}
      <div className="review-preview-meta">
        <label>PDF 경영체명<input value={preview.meta.company || ''} readOnly /></label>
        <label>회차<input value={preview.meta.round || ''} placeholder="예: 정기 10차" onChange={e => editPreviewMeta('round', e.target.value)} /></label>
        <label>발표일<input value={preview.meta.ir_date || ''} placeholder="예: 2026. 11. 26." onChange={e => editPreviewMeta('ir_date', e.target.value)} /></label>
      </div>
      <div className="table-wrap review-preview-wrap"><table className="review-preview-table">
        <thead><tr><th>#</th><th>투자운용사 · 작성자</th><th>관심도</th><th>후속 미팅</th>{PREVIEW_TEXT.map(([field, label]) => <th key={field}>{label}</th>)}<th /></tr></thead>
        <tbody>
          {preview.rows.map((row, i) => <tr key={i}>
            <td>{i + 1}{row.page ? <small>PDF {row.page}쪽</small> : null}</td>
            <td className="review-preview-who"><input aria-label={`${i + 1}번 투자운용사`} value={row.investor || ''} onChange={e => editPreview(i, 'investor', e.target.value)} />
              <input aria-label={`${i + 1}번 작성자`} value={row.reviewer || ''} placeholder="작성자" onChange={e => editPreview(i, 'reviewer', e.target.value)} />
              {row.email && <small>{row.email}</small>}</td>
            <td><select aria-label={`${i + 1}번 투자관심도`} value={interestOf(row) ?? ''} onChange={e => editPreview(i, 'interest', e.target.value)}>
              <option value="">—</option>{[1, 2, 3, 4, 5].map(n => <option key={n} value={n}>{n}</option>)}</select></td>
            <td><select aria-label={`${i + 1}번 후속 미팅`} value={row.followup || ''} onChange={e => editPreview(i, 'followup', e.target.value)}>
              <option value="">—</option>{[...new Set([...FOLLOWUP_OPTIONS, row.followup].filter(Boolean))].map(value => <option key={value} value={value}>{value}</option>)}</select></td>
            {PREVIEW_TEXT.map(([field, label]) => <td key={field}><textarea aria-label={`${i + 1}번 ${label}`} rows={5} value={row[field] || ''} onChange={e => editPreview(i, field, e.target.value)} /></td>)}
            <td><button type="button" className="text-button danger" aria-label={`${i + 1}번 투자사 빼기`} onClick={() => { if (window.confirm('이 투자사 의견을 목록에서 뺄까요?')) setPreview(current => ({ ...current, rows: current.rows.filter((_, j) => j !== i) })); }}>빼기</button></td>
          </tr>)}
        </tbody>
        <tfoot><tr><td colSpan={2}>투자사 {previewSummary.count}곳</td><td>평균 {previewSummary.average}</td><td>희망 {previewSummary.followupYes}명</td><td colSpan={PREVIEW_TEXT.length + 1}>최고 {previewSummary.max} · 최저 {previewSummary.min}</td></tr></tfoot>
      </table></div>
      <div className="review-preview-actions">
        <button className="primary" disabled={busy || (preview.mismatch && !mismatchOk)} onClick={generate}>이 값으로 PPT 만들기</button>
        <button type="button" className="ghost-button" disabled={busy} onClick={() => { setPreview(null); setMismatchOk(false); setPdf(null); }}>다른 PDF 다시 올리기</button>
      </div>
    </section>}
    <section className="surface"><h2>만든 이력</h2><p className="review-note">{pseudo ? '가상 화면에서는 이 브라우저에만 저장돼요.' : '서버에 저장돼서 다른 PC에서도 같은 이력을 볼 수 있어요.'}</p>{notice && <p className="alert info" role="status">{notice}</p>}
      <div className="table-wrap"><table className="review-history"><thead><tr><th>시각</th><th>경영체</th><th>올린 PDF</th><th>상태</th><th>작업</th></tr></thead><tbody>
        {history.map(row => <tr key={row.id}><td>{koreaTimestamp(row.finished || row.time)}</td><td>{row.company}</td>
          <td>{row.pdf ? <button className="text-button" onClick={() => save(row, 'pdf')}>{row.pdf.name}</button> : '—'}</td>
          <td><span className={'review-badge ' + (row.ppt ? 'done' : 'failed')} title={row.error || ''}>{row.ppt ? '완료' : '실패'}</span></td>
          <td>{row.ppt ? <span className="review-history-actions"><button className="text-button" onClick={() => save(row, 'ppt')}>내려받기</button>
            {(row.values || (row.server && row.rows)) && <button className="text-button" onClick={() => openRow(row)}>열기</button>}</span>
            : <button className="text-button" disabled={busy || !row.pdf || !eligible.some(item => item.id === row.companyId)} onClick={() => retryRow(row)}>다시 시도</button>}</td></tr>)}
        {!history.length && <tr><td colSpan={5} className="review-note">아직 만든 이력이 없어요.</td></tr>}
      </tbody></table></div>
    </section>
  </div>;
}

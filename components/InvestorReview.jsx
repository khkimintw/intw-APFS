'use client';
import { useEffect, useMemo, useState } from 'react';
import { extractInvestorReview } from '../modules/api';
import { downloadBlob } from '../modules/exportXlsx';
import { REVIEW_SAMPLE_URL, fillReviewTemplate, isReviewEligible, loadDefaultTemplate, reviewSummary, reviewValues, wantsFollowup } from '../modules/investorReview';
import { koreaTimestamp } from '../modules/operationsDashboard';
import { AIRunProgress } from './AIProgress';

const ESTIMATE_MS = 35000;
const FIELDS = [['investor', '투자사', 'input'], ['score', '점수', 'input'], ['followup', '후속 미팅', 'input'], ['comment', '종합 의견', 'textarea'], ['request', '보완 요청', 'textarea']];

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

// 실제 PPT 양식(public/templates)과 같은 배치로 그린 축소 미리보기
function SlideThumbs({ values, rows }) {
  const pages = [];
  for (let i = 0; i < rows.length; i += 2) pages.push(rows.slice(i, i + 2).map((row, j) => ({ row, n: i + j + 1 })));
  const slides = [
    <div className="thumb-cover" key="cover"><div className="thumb-panel"><i /><b>IR 투자사<br />검토 의견서</b></div>
      <div className="thumb-cover-body"><small>{values.ROUND} 농식품 투자 IR</small><strong>{values.COMPANY}</strong><span>발표일 {values.IR_DATE}</span><span>담당 {values.CONSULTANT}</span></div></div>,
    <div className="thumb-body" key="summary"><b className="thumb-title">투자사 평가 요약</b>
      <div className="thumb-kpis"><span><em>{values.INVESTOR_COUNT}곳</em>참여 투자사</span><span><em>{values.AVG_SCORE}</em>평균 점수</span><span><em>{values.FOLLOWUP_YES}곳</em>후속 미팅 희망</span></div>
      <table><tbody>{rows.map((row, i) => <tr key={i}><td>{row.investor || '—'}</td><td>{row.score || '—'}</td><td className={wantsFollowup(row.followup) ? 'yes' : ''}>{row.followup || '—'}</td></tr>)}</tbody></table></div>,
    ...pages.map((page, p) => <div className="thumb-body" key={'c' + p}><b className="thumb-title">투자사별 의견</b>
      <div className="thumb-cards">{page.map(({ row, n }) => <div key={n}><b>{row.investor || '투자사 미기재'}</b><span className="thumb-score">{row.score || '—'} · {row.followup || '—'}</span>
        <p>{values['COMMENT_' + n]}</p></div>)}</div></div>),
    <div className="thumb-body" key="next"><b className="thumb-title">다음 단계</b><ol><li>보완 요청 자료 준비</li><li>후속 미팅 희망 투자사 연락</li><li>담당 컨설턴트와 일정 조율</li></ol></div>,
  ];
  return <ol className="review-thumbs">{slides.map((slide, i) => <li key={i}><div className="review-thumb">{slide}</div><small>{i + 1}장</small></li>)}</ol>;
}

export default function InvestorReview({ companies, session, account, peopleById = {} }) {
  const pseudo = Boolean(session?.pseudoMode);
  const eligible = useMemo(() => companies.filter(company => isReviewEligible(company)), [companies]);
  const [companyId, setCompanyId] = useState('');
  const [pdf, setPdf] = useState(null);
  const [template, setTemplate] = useState(null);
  const [result, setResult] = useState(null);
  const [draft, setDraft] = useState(null);
  const [history, setHistory] = useState([]);
  const [run, setRun] = useState(null);
  const [error, setError] = useState('');
  const [dragging, setDragging] = useState(false);
  const busy = Boolean(run);
  const company = eligible.find(item => item.id === companyId);
  const consultantOf = target => peopleById[target?.assigned_consultant_id]?.display_name || '';
  const refresh = () => historyRequest(account).then(rows => setHistory(rows.sort((a, b) => b.time.localeCompare(a.time))));
  useEffect(() => { refresh().catch(() => setError('이 브라우저에 저장된 이력을 읽지 못했습니다.')); }, [account]); // eslint-disable-line react-hooks/exhaustive-deps

  function selectPdf(file) {
    setError('');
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

  async function generate() {
    if (!company || !pdf || busy) return;
    const started = { id: crypto.randomUUID(), time: new Date().toISOString(), company: company.business_name, companyId, pdf, filename: company.business_name + '_검토의견서.pptx' };
    setRun({ status: 'running', started_at: started.time, simulate_ms: ESTIMATE_MS });
    setError(''); setResult(null); setDraft(null);
    try {
      const { rows, meta } = await extractInvestorReview(session, company, pdf);
      const built = await build(company, rows, meta);
      const done = { ...started, rows, meta, ...built, finished: new Date().toISOString() };
      setResult(done);
      await historyRequest(account, done).then(refresh).catch(() => setError('PPT는 만들었지만 이 브라우저에 이력을 저장하지 못했습니다.'));
    } catch (err) {
      setError(err.message);
      await historyRequest(account, { ...started, error: err.message }).then(refresh).catch(() => {});
    } finally { setRun(null); }
  }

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
      await historyRequest(account, next).then(refresh).catch(() => {});
    } catch (err) { setError(err.message); }
  }

  const editRow = (i, field, value) => setDraft(rows => rows.map((row, j) => j === i ? { ...row, [field]: value } : row));
  const summary = result ? reviewSummary(result.rows) : null;
  const status = busy ? ['running', '만드는 중'] : result ? ['done', '완료'] : error ? ['failed', '실패'] : ['idle', '대기'];

  return <div className="investor-review">
    <div className="investor-review-grid">
      <section className="surface review-input">
        <h2>검토 의견서 PPT 만들기</h2>
        <p className="review-lead">농금원에서 받은 검토 의견서 PDF를 올리면 투자사·점수·후속 미팅 의향·코멘트를 읽어 PPT 양식 칸에 채워요.</p>
        <fieldset disabled={busy}>
          <label className="review-step"><span><b>1</b>기업 고르기</span>
            <select value={companyId} onChange={e => { setCompanyId(e.target.value); setResult(null); setDraft(null); }}>
              <option value="">IR 발표를 마친 기업 선택</option>
              {eligible.map(item => <option key={item.id} value={item.id}>{item.business_name}{item.ir_round ? ` · ${item.ir_round}회차` : ''}</option>)}
            </select>
            {!eligible.length && <small>IR 발표를 마친 기업이 아직 없어요.</small>}
          </label>
          <div className="review-step"><span><b>2</b>PDF 끌어다 놓기</span>
            <label className={'review-drop' + (dragging ? ' over' : '')} onDragOver={e => { e.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={e => { e.preventDefault(); setDragging(false); if (!busy) selectPdf(e.dataTransfer.files[0]); }}>
              <span className="review-drop-icon" aria-hidden="true">⇪</span>
              <span>검토 의견서 PDF를 여기에 놓거나 <u>파일 선택</u></span>
              <small>4MB 이하 PDF</small>
              <input type="file" accept=".pdf,application/pdf" onChange={e => { if (e.target.files.length) selectPdf(e.target.files[0]); e.target.value = ''; }} />
            </label>
            {pdf && <span className="review-file"><span aria-hidden="true">📄</span>{pdf.name}<button type="button" aria-label="선택한 PDF 지우기" onClick={() => selectPdf(null)}>×</button></span>}
            {pseudo && <a className="text-button review-sample" href={REVIEW_SAMPLE_URL} download="은하수양봉_검토의견서_샘플.pdf">테스트용 샘플 PDF 받기 (은하수양봉 · 가상 데이터)</a>}
          </div>
          <div className="review-step"><span><b>3</b>PPT 만들기</span>
            <button className="primary review-go" disabled={!company || !pdf || busy} onClick={generate}>{busy ? 'PPT 만드는 중…' : 'PPT 만들기'}</button>
            <small className="review-hint">자동으로 읽은 값은 틀릴 수 있어요. 미리보기에서 PDF 원문과 비교하고, 필요하면 값을 고쳐 다시 만들거나 PPT를 내려받아 직접 수정하세요.</small>
          </div>
          <details className="review-template">
            <summary>PPT 양식 {template ? `· ${template.name}` : '· 인트윈 기본 양식 사용 중'}</summary>
            <p>기본 양식은 표지·평가 요약·투자사별 의견·다음 단계로 구성되고 투자사 8곳까지 들어가요. 다른 양식을 쓰려면 PPTX 안에 {'{{COMPANY}}'}, {'{{INVESTOR_1}}'}, {'{{SCORE_1}}'}, {'{{FOLLOWUP_1}}'}, {'{{COMMENT_1}}'} 처럼 칸 이름을 적어 두세요.</p>
            <div className="review-template-actions">
              <label className="ghost-button">다른 양식 올리기<input type="file" accept=".pptx" hidden onChange={e => { setTemplate(e.target.files[0] || null); e.target.value = ''; }} /></label>
              {template ? <button type="button" className="text-button" onClick={() => setTemplate(null)}>기본 양식으로 되돌리기</button> : <a className="text-button" href="/templates/investor-review-template.pptx" download="검토의견서_기본양식.pptx">기본 양식 받기</a>}
            </div>
          </details>
        </fieldset>
        {error && <p className="review-error" role="alert">{error}</p>}
      </section>

      <section className="surface review-result" aria-busy={busy}>
        <div className="review-result-head"><h2>결과</h2><span className={'review-badge ' + status[0]}>{status[1]}</span></div>
        {busy ? <AIRunProgress run={run} estimate={ESTIMATE_MS} note="PDF를 읽고 PPT 칸에 채우는 중이에요 · 예상 약 0:35 · 끝날 때까지 이 화면을 열어 두세요." />
          : result ? <>
            <SlideThumbs values={result.values} rows={result.rows} />
            <p className="review-note">인트윈 검토 의견서 양식으로 {result.slides}장을 만들었어요. 투자사 {summary.count}곳 · 평균 {summary.average} · 후속 미팅 희망 {summary.followupYes}곳{result.edited ? ' · 값 수정 반영' : ''}</p>
            <div className="review-file-row">
              <div><b>{result.filename}</b><small>{koreaTimestamp(result.finished)}</small></div>
              <button className="primary" onClick={() => downloadBlob(result.ppt, result.filename)}>PPT 내려받기</button>
              <button className="ghost-button" onClick={() => setDraft(draft ? null : result.rows.map(row => ({ ...row })))}>{draft ? '수정 닫기' : '값 고치고 다시 만들기'}</button>
            </div>
            {draft ? <div className="review-edit">
              {draft.map((row, i) => <fieldset key={i}><legend>{i + 1}. {row.investor || '투자사'}{row.page ? <small> · PDF {row.page}쪽</small> : null}</legend>
                {FIELDS.map(([field, label, kind]) => <label key={field} className={kind === 'textarea' ? 'wide' : ''}>{label}
                  {kind === 'textarea' ? <textarea rows={field === 'comment' ? 4 : 2} value={row[field] || ''} onChange={e => editRow(i, field, e.target.value)} /> : <input value={row[field] || ''} onChange={e => editRow(i, field, e.target.value)} />}</label>)}
                <button type="button" className="text-button danger" onClick={() => setDraft(rows => rows.filter((_, j) => j !== i))}>이 투자사 빼기</button>
              </fieldset>)}
              <button className="primary" onClick={rebuild}>고친 값으로 다시 만들기</button>
            </div>
              : <details className="review-read"><summary>PDF에서 읽은 값 보기</summary>
                <table><thead><tr><th>투자사</th><th>점수</th><th>후속 미팅</th><th>쪽</th></tr></thead><tbody>
                  {result.rows.map((row, i) => <tr key={i}><td>{row.investor}</td><td>{row.score}</td><td>{row.followup}</td><td>{row.page || '—'}</td></tr>)}
                </tbody></table></details>}
          </>
            : <div className="review-empty"><div className="review-thumbs ghost">{[1, 2, 3].map(n => <span key={n}><i />{n}장</span>)}</div>
              <p>기업과 PDF를 고르고 <b>PPT 만들기</b>를 누르면 이곳에 슬라이드 미리보기가 나와요. 보통 30초 안팎 걸려요.</p></div>}
      </section>
    </div>

    <section className="surface"><h2>만든 이력</h2><p className="review-note">이 브라우저에만 저장돼요. 다른 PC에서는 보이지 않아요.</p>
      <div className="table-wrap"><table className="review-history"><thead><tr><th>시각</th><th>경영체</th><th>올린 PDF</th><th>상태</th><th>작업</th></tr></thead><tbody>
        {history.map(row => <tr key={row.id}><td>{koreaTimestamp(row.finished || row.time)}</td><td>{row.company}</td>
          <td><button className="text-button" onClick={() => downloadBlob(row.pdf, row.pdf.name)}>{row.pdf.name}</button></td>
          <td><span className={'review-badge ' + (row.ppt ? 'done' : 'failed')} title={row.error || ''}>{row.ppt ? '완료' : '실패'}</span></td>
          <td>{row.ppt ? <span className="review-history-actions"><button className="text-button" onClick={() => downloadBlob(row.ppt, row.filename)}>내려받기</button>
            {row.values && <button className="text-button" onClick={() => { setResult(row); setDraft(null); setCompanyId(eligible.some(item => item.id === row.companyId) ? row.companyId : ''); }}>열기</button>}</span>
            : <button className="text-button" disabled={busy || !eligible.some(item => item.id === row.companyId)} onClick={() => { setCompanyId(row.companyId); selectPdf(row.pdf); setResult(null); }}>다시 시도</button>}</td></tr>)}
        {!history.length && <tr><td colSpan={5} className="review-note">아직 만든 이력이 없어요.</td></tr>}
      </tbody></table></div>
    </section>
  </div>;
}

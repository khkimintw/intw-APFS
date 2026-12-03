'use client';
import {useEffect,useState} from 'react';
import {apiRequest} from '../modules/api';
import {downloadBlob} from '../modules/exportXlsx';
import {fillReviewTemplate,isReviewEligible} from '../modules/investorReview';
import {koreaTimestamp} from '../modules/operationsDashboard';

const labels={investor:'투자사',score:'점수',followup:'후속 미팅 의향',comment:'코멘트'};

async function historyRequest(account, entry) {
  const db=await new Promise((resolve,reject)=>{
    const req=indexedDB.open('apfs-investor-reviews',1);
    req.onupgradeneeded=()=>req.result.createObjectStore('runs',{keyPath:['account','id']});
    req.onerror=()=>reject(req.error);
    req.onsuccess=()=>resolve(req.result);
  });
  try {
    return await new Promise((resolve,reject)=>{
      const tx=db.transaction('runs',entry?'readwrite':'readonly');
      const store=tx.objectStore('runs');
      const req=entry?store.put({...entry,account}):store.getAll(IDBKeyRange.bound([account,''],[account,'\uffff']));
      tx.oncomplete=()=>resolve(req.result);
      tx.onabort=()=>reject(tx.error);
    });
  } finally {db.close();}
}

export default function InvestorReview({companies,session,account}) {
  const eligible=companies.filter(company=>isReviewEligible(company));
  const [companyId,setCompanyId]=useState('');
  const [pdf,setPdf]=useState(null);
  const [template,setTemplate]=useState(null);
  const [result,setResult]=useState(null);
  const [history,setHistory]=useState([]);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const company=eligible.find(item=>item.id===companyId);
  const refresh=()=>historyRequest(account).then(rows=>setHistory(rows.sort((a,b)=>b.time.localeCompare(a.time))));
  useEffect(()=>{refresh().catch(()=>setError('이 브라우저에서 만든 이력을 읽지 못했습니다.'));},[account]);
  function selectPdf(file) {
    setResult(null);
    setError('');
    if (!file || !/\.pdf$/i.test(file.name) || file.size>4000000) {
      setPdf(null);
      setError('4MB 이하 PDF 파일을 선택하세요.');
      return;
    }
    setPdf(file);
  }
  async function generate() {
    if (!company||!pdf||!template||busy) return;
    setBusy(true);
    setError('');
    setResult(null);
    const run={id:crypto.randomUUID(),time:new Date().toISOString(),company:company.business_name,
      companyId,pdf,filename:company.business_name+'_검토의견서.pptx'};
    try {
      const form=new FormData();
      form.append('pdf',pdf);
      const rows=await apiRequest(session,'/investor-review/'+companyId,{method:'POST',body:form});
      if (!rows.length) throw new Error('확인할 투자사 의견이 없습니다.');
      const ppt=await fillReviewTemplate(await template.arrayBuffer(),company.business_name,rows);
      const completed={...run,rows,ppt};
      setResult(completed);
      await historyRequest(account,completed).then(refresh).catch(()=>setError('PPT는 생성됐지만 이 브라우저에 이력을 저장하지 못했습니다.'));
    } catch (err) {
      setError(err.message);
      await historyRequest(account,{...run,error:err.message}).then(refresh).catch(()=>{});
    } finally {setBusy(false);}
  }
  return <div className="investor-review">
    <div className="investor-review-grid">
      <section className="surface">
        <h2>기업과 파일 선택</h2>
        <fieldset disabled={busy}>
          <label>경영체<select value={companyId} onChange={e=>{setCompanyId(e.target.value);setResult(null);}}><option value="">IR 발표 기록이 있는 기업 선택</option>{eligible.map(item=><option key={item.id} value={item.id}>{item.business_name}</option>)}</select></label>
          <label className="review-drop" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();if(!busy)selectPdf(e.dataTransfer.files[0]);}}>
            농금원에서 내려받은 PDF를 끌어오거나 선택
            <input type="file" accept=".pdf,application/pdf" onChange={e=>{if(e.target.files.length)selectPdf(e.target.files[0]);e.target.value='';}}/>
            {pdf&&<strong>{pdf.name}</strong>}
          </label>
          <label>기존 PPTX 템플릿<input type="file" accept=".pptx" onChange={e=>{setTemplate(e.target.files[0]||null);setResult(null);}}/></label>
          <details><summary>템플릿 입력 칸 설정</summary><p>기업명 칸은 {'{{COMPANY}}'}로 표시하세요. 투자사, 점수, 후속 미팅 의향, 코멘트는 {'{{INVESTOR_1}}, {{SCORE_1}}, {{FOLLOWUP_1}}, {{COMMENT_1}}'}로 표시하고 투자사마다 번호를 늘리세요.</p></details>
          <button className="primary" disabled={!company||!pdf||!template||busy} onClick={generate}>{busy?'PPT 만드는 중…':'PPT 만들기'}</button>
        </fieldset>
        {error&&<p role="alert">{error}</p>}
      </section>
      <section className="surface" aria-busy={busy}>
        <h2>결과 미리보기</h2>
        {busy?<progress aria-label="PDF 추출 및 PPT 생성 중"/>:result?<><div className="review-previews">{result.rows.map((row,i)=><article key={i}>
          <h3>{row.investor||'투자사 미기재'}</h3>
          <dl>{Object.entries(labels).filter(([field])=>field!=='investor').map(([field,label])=><div key={field}><dt>{label}</dt><dd>{row[field]||'미기재'}</dd></div>)}</dl>
          {row.page&&<small>PDF {row.page}쪽</small>}
        </article>)}</div><p>PDF 원문과 비교한 뒤 PPT를 내려받아 PowerPoint에서 필요에 따라 수정하세요.</p><button className="primary" onClick={()=>downloadBlob(result.ppt,result.filename)}>PPT 내려받기</button></>:<p>PDF에서 추출한 투자사별 의견을 이곳에서 확인할 수 있습니다.</p>}
      </section>
    </div>
    <section className="surface"><h2>만든 이력</h2><p>이 브라우저에 저장된 이력입니다.</p>
      <div className="table-wrap"><table><thead><tr><th>시각</th><th>경영체</th><th>올린 PDF</th><th>상태</th><th>작업</th></tr></thead><tbody>
        {history.map(row=><tr key={row.id}><td>{koreaTimestamp(row.time)}</td><td>{row.company}</td>
          <td><button className="text-button" onClick={()=>downloadBlob(row.pdf,row.pdf.name)}>{row.pdf.name}</button></td>
          <td>{row.ppt?'완료':'실패'}</td><td>{row.ppt?<button className="text-button" onClick={()=>downloadBlob(row.ppt,row.filename)}>PPT 내려받기</button>:<button className="text-button" disabled={busy||!eligible.some(item=>item.id===row.companyId)} onClick={()=>{setCompanyId(row.companyId);selectPdf(row.pdf);}}>다시 준비</button>}</td></tr>)}
        {!history.length&&<tr><td colSpan={5}>만든 이력이 없습니다.</td></tr>}
      </tbody></table></div>
    </section>
  </div>;
}

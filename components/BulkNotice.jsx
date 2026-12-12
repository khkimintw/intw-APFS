'use client';
import { koreaTimestamp } from '../modules/operationsDashboard';
import { useRef, useState } from 'react';
import { formatDateTime } from '../modules/format';

const email = company => [company.contact_email,company.representative_email].map(value=>String(value||'').trim()).find(value=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value));

export default function BulkNotice({ task, companies, onSend, onClose, pseudo, extra }) {
  const [selected,setSelected]=useState(()=>new Set(companies.filter(email).map(c=>c.id)));
  const [subject,setSubject]=useState('[농금원] '+task.subject);
  const [body,setBody]=useState(task.body || '');
  const [link,setLink]=useState('');
  const [state,setState]=useState({});
  const running=useRef(false);
  const [busy,setBusy]=useState(false);
  const [review,setReview]=useState(false);
  const pending=companies.filter(c=>selected.has(c.id)&&email(c)&&!state[c.id]);
  const validLink=task.id!=='survey'||/^https:\/\/\S+$/i.test(link);
  const success=Object.values(state).filter(item=>item.sent).length;
  const failed=Object.keys(state).length-success;
  function toggle(id){setSelected(previous=>{const next=new Set(previous);if(next.has(id))next.delete(id);else next.add(id);return next;});}
  async function send(event){
    event.preventDefault();
    if(running.current||!pending.length||!subject.trim()||!validLink||(!body.trim()&&task.id!=='survey'))return;
    if(!review){setReview(true);return;}
    running.current=true;setBusy(true);
    try{
      for(const company of pending){
        try{
          const message=[`안녕하세요. ${company.business_name} 담당자님.`,body.trim()||'농금원 지원사업에 대한 만족도 조사에 참여해 주세요.',task.id==='survey'?link.trim():'',extra?extra(company):'',task.id==='ir'&&company.ir_material_due_at?'자료 제출 마감 · '+koreaTimestamp(company.ir_material_due_at)+' (한국 시간)':'','감사합니다.'].filter(Boolean).join('\n\n');
          const title = subject.includes(task.subject) ? subject.trim() : `[농금원] ${task.subject} · ${subject.trim()}`.slice(0,300);
          const result=await onSend(company,{recipient:email(company),subject:title,body:message,freshNotice:true});
          setState(old=>({...old,[company.id]:{sent:true,at:result.sent_at}}));
        }catch(error){setState(old=>({...old,[company.id]:{sent:false,error:error.message}}));}
      }
    }finally{running.current=false;setBusy(false);setReview(false);}
  }
  return <div className="modal-backdrop"><form className="edit-modal bulk-notice" role="dialog" aria-modal="true" aria-labelledby="bulk-notice-title" onSubmit={send}>
    <div className="section-head"><h2 id="bulk-notice-title">{task.subject}</h2><button type="button" className="icon-button" disabled={busy} aria-label="닫기" onClick={onClose}>×</button></div>
    {pseudo&&<p className="alert info">Pseudo에서는 승인된 테스트 수신 주소에만 실제 발송됩니다.</p>}
    <fieldset disabled={busy||review}><legend>발송 내용</legend>
      <label>제목<input required maxLength={300} value={subject} onChange={e=>setSubject(e.target.value)}/></label>
      {task.id==='survey'&&<label>만족도 조사 링크<input type="url" required value={link} onChange={e=>setLink(e.target.value)} placeholder="https://"/></label>}
      <label>본문<textarea rows={4} required={task.id!=='survey'} maxLength={7000} value={body} onChange={e=>setBody(e.target.value)}/></label>
    </fieldset>
    <div className="bulk-recipient-list">{companies.map(c=><label key={c.id}><input type="checkbox" checked={selected.has(c.id)} disabled={!email(c)||!!state[c.id]||review||busy} onChange={()=>toggle(c.id)}/>
      <span><b>{c.business_name}</b><small>{email(c)||'이메일 미등록'}{extra?' · '+extra(c):''}</small>{state[c.id]&&<small role="status">{state[c.id].sent?'발송 접수 · '+formatDateTime(state[c.id].at):state[c.id].error}</small>}</span></label>)}</div>
    <p role="status">{review?`선택한 ${pending.length}곳에 각각 메일을 보냅니다. 수신처와 내용을 확인해 주세요.`:`선택 ${pending.length}곳 · 발송 접수 ${success}건 · 실패 ${failed}건`}</p>
    <div className="modal-actions"><button type="button" disabled={busy} onClick={()=>review?setReview(false):onClose()}>{review?'돌아가기':'닫기'}</button>
      <button type="submit" className="primary" disabled={busy||!pending.length||!validLink}>{busy?'발송 중…':review?`${pending.length}곳 발송하기`:'발송 내용 확인'}</button></div>
  </form></div>;
}

'use client';
// 보고 현황 › [업로드] 오른쪽 패널. 기업당 보고서 1개, 올릴 때마다 새 버전으로 쌓이고 이전 버전은 남는다.
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest } from '../../modules/api';
import { addReportVersion } from '../../modules/reportVersionFiles';
import { REPORT_KINDS, ROUND_CHOICES, roundLabel } from '../../modules/reportVersions';
import './consultant.css';

const when = value => {
  if (!value) return '';
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(value)).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
};
const size = bytes => (!bytes ? '' : bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))}KB` : `${Math.round((bytes / 1024 / 1024) * 10) / 10}MB`);
const ROUNDS = ROUND_CHOICES.slice(0, 3);

export default function ReportUploadPanel({ company, session, rawSession, onClose, onUploaded, onToast }) {
  const [versions, setVersions] = useState(null), [error, setError] = useState(''), [kind, setKind] = useState('consulting'), [round, setRound] = useState(1), [file, setFile] = useState(null), [busy, setBusy] = useState(false);
  const fileInput = useRef(null), closeButton = useRef(null);
  const pseudo = !!session?.pseudoMode, locked = company.status === '포기';
  const load = useCallback(async () => {
    try {
      const list = await apiRequest(session, `/companies/${company.id}/report-versions`) || [];
      setVersions(list); setError('');
      const last = list.find(item => item.kind === 'consulting');
      setRound(Math.min(3, (Number(last?.round_completed) || 0) + 1));
    } catch (problem) { setError(problem.message); setVersions([]); }
  }, [session, company.id]);
  useEffect(() => { setVersions(null); setFile(null); load(); }, [load]);
  useEffect(() => { closeButton.current?.focus(); }, [company.id]);
  useEffect(() => { const onKey = event => { if (event.key === 'Escape' && !busy) onClose(); }; window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey); }, [busy, onClose]);
  const list = (versions || []).filter(item => item.kind === kind);

  async function submit(event) {
    event.preventDefault();
    if (!file || busy || locked) return;
    setBusy(true); setError('');
    try {
      await addReportVersion({ request: apiRequest, session, rawSession, companyId: company.id, kind, round, file });
      setFile(null); if (fileInput.current) fileInput.current.value = '';
      await load(); await onUploaded?.();
      onToast?.(kind === 'consulting' ? `${company.business_name} 컨설팅 보고서를 ${roundLabel(round)}로 올렸어요.` : `${company.business_name} 기업진단 보고서를 올렸어요.`);
    } catch (problem) { setError(problem.message); }
    finally { setBusy(false); }
  }
  async function download(version) {
    if (pseudo) { onToast?.('가상 미리보기는 파일 이름과 크기만 기록하고 파일 내용은 저장하지 않아요.'); return; }
    try {
      const out = await apiRequest(session, `/report-versions/${version.id}/download`);
      if (!out?.url) throw new Error('내려받을 파일을 찾지 못했어요.');
      const link = document.createElement('a'); link.href = out.url; link.target = '_blank'; link.rel = 'noreferrer'; document.body.appendChild(link); link.click(); link.remove();
    } catch (problem) { setError(problem.message); }
  }

  return <>
    <button type="button" className="cw-scrim" aria-label="패널 닫기" onClick={() => { if (!busy) onClose(); }} />
    <aside className="cw-panel" role="dialog" aria-modal="true" aria-labelledby="cw-upload-title">
      <header><div><small>보고서 올리기</small><h2 id="cw-upload-title">{company.business_name}</h2></div>
        <button type="button" ref={closeButton} className="icon-button" aria-label="닫기" disabled={busy} onClick={onClose}>×</button></header>
      <form className="cw-panel-body" onSubmit={submit}>
        <div className="batch-segment" role="group" aria-label="보고서 종류">{REPORT_KINDS.slice().reverse().map(([id, label]) => <button type="button" key={id} aria-pressed={kind === id} onClick={() => { setKind(id); setError(''); }}>{label}</button>)}</div>
        {locked ? <p className="alert info">포기 처리된 기업이라 보고서를 올릴 수 없어요.</p> : <>
          {kind === 'consulting' && <fieldset className="round-choice"><legend>진행 완료한 회차</legend>
            {ROUNDS.map(([value, label]) => <label key={value} className={round === value ? 'on' : ''}><input type="radio" name="cw-round" value={value} checked={round === value} onChange={() => setRound(value)} /> {label} 완료</label>)}</fieldset>}
          <label className="cw-file">파일 (PDF, DOCX · HWP도 가능 · 30MB 이하)
            <input ref={fileInput} type="file" accept=".pdf,.docx,.doc,.hwp,.hwpx" onChange={event => setFile(event.target.files?.[0] || null)} /></label>
          <p className="fine-print">{kind === 'consulting' ? '컨설팅 보고서는 같은 파일에 1차 → 2차 → 3차로 이어서 써요. 올리면 새 버전이 되고 이전 버전은 아래에 남아요.' : '기업진단 보고서는 1개예요. 다시 올리면 새 버전이 되고 이전 버전은 남아요.'}</p>
          {error && <p className="alert error" role="alert">{error}</p>}
          <button className="primary full" disabled={!file || busy || versions === null}>{busy ? '올리는 중…' : kind === 'consulting' ? `${roundLabel(round)}로 올리기` : '올리기'}</button>
        </>}
        <section className="cw-versions" aria-labelledby="cw-versions-title">
          <h3 id="cw-versions-title">올린 버전 {versions ? <span className="pill">{list.length}개</span> : null}</h3>
          {versions === null ? <p className="cw-empty" role="status">불러오는 중…</p> : list.length ? <ol>{list.map((item, index) => <li key={item.id} className={index === 0 ? 'latest' : ''}>
            <span><b>{kind === 'consulting' ? roundLabel(item.round_completed) : index === 0 ? '최신 버전' : '이전 버전'}</b>{index === 0 && kind === 'consulting' && <em className="pill green">최신</em>}
              <small>{item.file_name}{item.file_size ? ` · ${size(item.file_size)}` : ''}</small>
              <small>{when(item.created_at)}{item.uploaded_by_name ? ` · ${item.uploaded_by_name}` : ''}</small></span>
            <button type="button" className="text-button" onClick={() => download(item)}>다운로드</button>
          </li>)}</ol> : <p className="cw-empty">아직 올린 파일이 없어요.</p>}
        </section>
      </form>
    </aside>
  </>;
}

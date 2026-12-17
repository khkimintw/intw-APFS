'use client';
import { useCallback, useEffect, useState } from 'react';
import { PersonName } from './people/PersonName';
import { apiRequest } from '../modules/api';
import { addReportVersion } from '../modules/reportVersionFiles';
import { ROUND_CHOICES, REPORT_KINDS, roundLabel } from '../modules/reportVersions';
import { ShrinkCheck, prepareUploads, savedText, useShrinkOption } from './UploadShrink';
import { formatDateTime } from '../modules/format';

const when = value => formatDateTime(value);
const size = bytes => (bytes ? `${Math.round((bytes / 1024 / 1024) * 10) / 10}MB` : '');

// 기업진단 보고서 1개 + 컨설팅 보고서 1개. 올릴 때마다 새 버전이 쌓이고, 예전 버전도 내려받을 수 있다.
export default function ReportVersions({ company, session, rawSession, editor, admin = false, legacySessions = [], onDownloadLegacy, onToast }) {
  const [versions, setVersions] = useState(null), [error, setError] = useState(''), [dialog, setDialog] = useState(null), [file, setFile] = useState(null), [round, setRound] = useState(1), [busy, setBusy] = useState(false), [openKind, setOpenKind] = useState('');
  const pseudo = !!session?.pseudoMode;
  const load = useCallback(async () => {
    try { setVersions(await apiRequest(session, `/companies/${company.id}/report-versions`)); setError(''); }
    catch (problem) { setError(problem.message); setVersions([]); }
  }, [session, company.id]);
  useEffect(() => { setVersions(null); load(); }, [load]);
  const of = kind => (versions || []).filter(item => item.kind === kind);
  const legacy = legacySessions.filter(item => item.report_file_name);
  const locked = company.status === '포기';

  function openDialog(kind) {
    const last = of('consulting')[0];
    setFile(null); setError(''); setRound(kind === 'consulting' ? Math.min(5, (last?.round_completed || 0) + 1) : 1); setDialog(kind);
  }
  const shrink = useShrinkOption(session);
  async function submit(event) {
    event.preventDefault();
    if (!file || busy) return;
    setBusy(true); setError('');
    try {
      const { files: [ready], saved } = await prepareUploads([file], shrink.enabled);
      await addReportVersion({ request: apiRequest, session, rawSession, companyId: company.id, kind: dialog, round, file: ready });
      setDialog(null); await load();
      onToast?.((dialog === 'consulting' ? `컨설팅 보고서(${round}차까지)를 새 버전으로 올렸어요.` : '기업진단 보고서를 새 버전으로 올렸어요.') + savedText(saved));
    } catch (problem) { setError(problem.message); }
    finally { setBusy(false); }
  }
  async function removeVersion(version, label) {
    if (!window.confirm(`${label} '${version.file_name}'을(를) 지울까요? 되돌릴 수 없어요. (진행 단계는 그대로 둬요)`)) return;
    try { await apiRequest(session, `/report-versions/${version.id}`, { method: 'DELETE' }); onToast?.(`${label}를 지웠어요.`); await load(); }
    catch (problem) { setError(problem.message); }
  }
  async function download(version) {
    if (pseudo) { onToast?.('가상 미리보기는 파일 이름과 크기만 기록하고 파일 내용은 저장하지 않아요.'); return; }
    try {
      const out = await apiRequest(session, `/report-versions/${version.id}/download`);
      if (!out?.url) throw new Error('내려받을 파일을 찾지 못했어요.');
      const link = document.createElement('a'); link.href = out.url; link.target = '_blank'; link.rel = 'noreferrer'; document.body.appendChild(link); link.click(); link.remove();
    } catch (problem) { setError(problem.message); }
  }
  const block = ([kind, title]) => {
    const list = of(kind), latest = list[0], older = list.slice(1);
    const legacyKind = legacy.filter(item => item.kind === kind);
    return <article className="report-doc" key={kind}>
      <div className="rd-head"><div><h4>{title}</h4>
        <p className="muted">{latest ? <>{kind === 'consulting' && <b>{roundLabel(latest.round_completed)} · </b>}최근 {when(latest.created_at)}{latest.uploaded_by_name ? <> · <PersonName type="profile" id={latest.uploaded_by} name={latest.uploaded_by_name} /></> : ''}</> : '아직 올린 파일이 없어요.'}</p></div>
        {editor && !locked && <button type="button" className="primary" onClick={() => openDialog(kind)} disabled={versions === null}>{latest ? '새 버전 올리기' : '올리기'}</button>}</div>
      {latest && <div className="report-file-row"><span>{latest.file_name}{latest.file_size ? ` · ${size(latest.file_size)}` : ''}</span><button type="button" className="text-button" onClick={() => download(latest)}>다운로드</button>{admin && <button type="button" className="text-button danger-text" onClick={() => removeVersion(latest, title)}>삭제</button>}</div>}
      {(older.length > 0 || legacyKind.length > 0) && <button type="button" className="text-button" aria-expanded={openKind === kind} onClick={() => setOpenKind(openKind === kind ? '' : kind)}>이전 버전·이력 {older.length + legacyKind.length}건 {openKind === kind ? '접기' : '보기'}</button>}
      {openKind === kind && <ul className="version-list">
        {older.map(item => <li key={item.id}><span><b>{kind === 'consulting' ? roundLabel(item.round_completed) : '이전 버전'}</b> · {item.file_name}<small>{when(item.created_at)}{item.uploaded_by_name ? <> · <PersonName type="profile" id={item.uploaded_by} name={item.uploaded_by_name} /></> : ''}</small></span><button type="button" className="text-button" onClick={() => download(item)}>다운로드</button>{admin && <button type="button" className="text-button danger-text" onClick={() => removeVersion(item, '이전 버전')}>삭제</button>}</li>)}
        {legacyKind.map(item => <li key={item.id} className="legacy"><span><b>예전 회차 파일 · {item.kind === 'diagnosis' ? '진단' : `컨설팅 ${item.round_number}회`}</b> · {item.report_file_name}<small>{when(item.report_file_uploaded_at)}</small></span>{onDownloadLegacy && <button type="button" className="text-button" onClick={() => onDownloadLegacy(item)}>다운로드</button>}</li>)}
      </ul>}
    </article>;
  };
  return <section className="report-versions" aria-labelledby="report-versions-title">
    <div className="section-head compact"><div><h3 id="report-versions-title">보고서</h3><p>기업진단 보고서 1개, 컨설팅 보고서 1개를 두고 새로 올리면 새 버전으로 쌓여요. 컨설팅 보고서는 같은 양식에 1차 → 2차 → 3차로 이어서 작성해요.</p></div></div>
    {error && !dialog && <p className="alert error" role="alert">{error}</p>}
    {versions === null ? <p className="empty" role="status">불러오는 중…</p> : <div className="report-docs">{REPORT_KINDS.map(block)}</div>}
    {dialog && <div className="modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !busy) setDialog(null); }} onKeyDown={event => { if (event.key === 'Escape' && !busy) setDialog(null); }}>
      <form className="edit-modal" role="dialog" aria-modal="true" aria-labelledby="rv-dialog-title" onSubmit={submit}>
        <h2 id="rv-dialog-title">{dialog === 'consulting' ? '컨설팅 보고서 올리기' : '기업진단 보고서 올리기'}</h2>
        <p className="muted">{company.business_name} · 올리면 새 버전으로 쌓이고, 이전 버전은 그대로 남아요.</p>
        {dialog === 'consulting' && <fieldset className="round-choice"><legend>어디까지 진행했나요?</legend>
          {ROUND_CHOICES.slice(0, 5).map(([value, label]) => <label key={value} className={round === value ? 'on' : ''}><input type="radio" name="round" value={value} checked={round === value} onChange={() => setRound(value)} /> {label} 완료</label>)}</fieldset>}
        <label>파일 (PDF, HWP, HWPX, DOC, DOCX, XLS, XLSX · 30MB 이하)<input type="file" accept=".pdf,.hwp,.hwpx,.doc,.docx,.xls,.xlsx" onChange={event => setFile(event.target.files?.[0] || null)} autoFocus /></label>
        <ShrinkCheck option={shrink} disabled={busy}/>
        {error && <p className="alert error" role="alert">{error}</p>}
        <div className="modal-actions"><button type="button" onClick={() => setDialog(null)} disabled={busy}>취소</button><button className="primary" disabled={!file || busy}>{busy ? (shrink.enabled ? '줄이고 올리는 중…' : '올리는 중…') : '올리기'}</button></div>
      </form>
    </div>}
  </section>;
}

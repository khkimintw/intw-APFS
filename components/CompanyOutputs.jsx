'use client';
// 기업 상세 › 산출물: 사수래 AI 보고서·검토의견서를 버전(V1, V2 …)으로 모아 보고, 미리보기·내려받기·Drive 링크·삭제.
// Drive 링크는 담당 컨설턴트·헤드도 넣고 고칠 수 있다(잠금 풀기 → 새 버전). 지우기는 관리자(또는 만든 사람).
import { useCallback, useEffect, useMemo, useState } from 'react';
import { downloadBlob } from '../modules/exportXlsx';
import { downloadPdfReport, downloadWordReport, reportMarkdown } from '../modules/aiReportExport';
import { aiReport, deleteAiRun, deleteReview, listOutputs, reviewFile } from '../modules/companyOutputs';
import { SHARE_GUIDE, addLink, deleteLink, latestFor, listLinks } from '../modules/fileLinks';
import { isAdmin } from '../modules/workflow';
import { formatDateTime } from '../modules/format';
import './companyDocuments.css';
import './companyOutputs.css';

const fmt = value => formatDateTime(value, '—');
const STATE = { queued: '분석 대기', running: '만드는 중', completed: '완료', failed: '실패' };

function LinkCell({ versions, unlocked, onUnlock, onSave, onDelete, canDelete, busy, canEdit }) {
  const [url, setUrl] = useState('');
  const [shared, setShared] = useState(false);
  const latest = versions[0];
  const older = versions.slice(1);
  return <div className="co-link">
    {latest ? <a className="doc-drive-chip" href={latest.url} target="_blank" rel="noopener noreferrer" title={latest.url}>Drive V{latest.version || 1}</a> : <span className="co-nolink">링크 없음</span>}
    {canEdit && !unlocked && <button type="button" className="text-button co-lock" onClick={onUnlock} title="잠금을 풀고 링크를 새 버전으로 넣어요">{latest ? '🔒 링크 고치기' : '+ Drive 링크'}</button>}
    {older.length > 0 && <details className="doc-older"><summary>이전 {older.length}</summary><div>{older.map(link => <span key={link.id}><a href={link.url} target="_blank" rel="noopener noreferrer">V{link.version || 1} · {fmt(link.created_at)}</a>
      {unlocked && canDelete(link) && <button type="button" className="text-button danger" disabled={busy} onClick={() => onDelete(link)}>지우기</button>}</span>)}</div></details>}
    {unlocked && <form className="cd-replace co-form" onSubmit={event => { event.preventDefault(); onSave(url, shared).then(ok => { if (ok) { setUrl(''); setShared(false); } }); }}>
      <input type="url" value={url} onChange={event => setUrl(event.target.value)} placeholder="https://drive.google.com/file/d/…" required autoFocus aria-label="Drive 링크"/>
      <label className="cd-check"><input type="checkbox" checked={shared} onChange={event => setShared(event.target.checked)}/> 전체공유로 바꿨어요</label>
      <button type="submit" className="primary small" disabled={busy || !shared}>{latest ? `V${(latest.version || 1) + 1}로 넣기` : 'V1로 넣기'}</button>
      {latest && canDelete(latest) && <button type="button" className="ghost-button small danger-button" disabled={busy} onClick={() => onDelete(latest)}>V{latest.version || 1} 지우기</button>}
      <button type="button" className="ghost-button small" onClick={onUnlock}>잠그기</button>
    </form>}
  </div>;
}

export default function CompanyOutputs({ company, session, profile }) {
  const pseudo = !!session?.pseudoMode;
  const admin = isAdmin(profile);
  const canEdit = pseudo || admin || profile?.user_kind === 'consultant';
  const [data, setData] = useState(null);
  const [links, setLinks] = useState([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [unlocked, setUnlocked] = useState('');
  const base = String(company.business_name || 'company').replace(/[\\/:*?"<>|]/g, '_').slice(0, 60);

  const refresh = useCallback(async () => {
    try {
      const [outputs, linkRows] = await Promise.all([listOutputs(session, company, profile), listLinks(session, { companyId: company.id, kinds: ['ai_report', 'review_opinion'] }).catch(() => [])]);
      setData(outputs); setLinks(linkRows);
    } catch (error) { setMessage(error.message); setData({ ai: [], reviews: [] }); }
  }, [company.id, session?.pseudoMode, profile?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { refresh(); const again = () => refresh(); window.addEventListener('apfs-analysis-changed', again); return () => window.removeEventListener('apfs-analysis-changed', again); }, [refresh]);

  // 오래된 것부터 V1, V2 … 번호를 붙인다(화면은 최신이 위).
  const ai = useMemo(() => { const list = (data?.ai || []).filter(run => run.status === 'completed' || run.status === 'failed'); const done = [...list].filter(run => run.status === 'completed').reverse(); return list.map(run => ({ ...run, v: run.status === 'completed' ? done.indexOf(run) + 1 : null })); }, [data]);
  const reviews = useMemo(() => { const list = data?.reviews || []; const ordered = [...list].reverse(); return list.map(row => ({ ...row, v: ordered.indexOf(row) + 1 })); }, [data]);

  async function act(work, done) {
    if (busy) return false;
    setBusy(true); setMessage('');
    try { await work(); if (done) setMessage(done); return true; }
    catch (error) { setMessage(error.message || '처리하지 못했어요.'); return false; }
    finally { setBusy(false); }
  }
  const canDeleteLink = link => pseudo || admin || (!!link.created_by && link.created_by === profile?.id);
  const saveLink = (kind, ref, title) => async (url, shared) => {
    if (!shared) { setMessage('Drive에서 전체공유로 바꿨는지 확인하고 체크해 주세요.'); return false; }
    return act(async () => { await addLink(session, { companyId: company.id, category: kind, title, url, sourceKind: kind, sourceRef: ref, userId: profile?.id }); setUnlocked(''); await refresh(); }, 'Drive 링크를 새 버전으로 넣었어요.');
  };
  const removeLink = link => { if (!window.confirm(`Drive 링크 V${link.version || 1}을(를) 지울까요? Drive 원본 파일은 그대로 남아요.`)) return; act(async () => { await deleteLink(session, link.id); await refresh(); }, '링크를 지웠어요.'); };

  const aiDownload = (run, format) => act(async () => {
    const report = await aiReport(session, company, run);
    const name = `${base}_사수래AI_V${run.v || 1}`;
    if (format === 'pdf') await downloadPdfReport(report, name);
    else if (format === 'word') await downloadWordReport(report, name);
    else downloadBlob(new Blob([reportMarkdown(report)], { type: 'text/markdown;charset=utf-8' }), name + '.md');
  });
  const removeRun = run => { if (!window.confirm(`사수래 AI 보고서${run.v ? ' V' + run.v : ''}(${fmt(run.finished_at || run.started_at)})를 지울까요? 되돌릴 수 없어요.`)) return; act(async () => { await deleteAiRun(session, run); await refresh(); window.dispatchEvent(new Event('apfs-analysis-changed')); }, '보고서를 지웠어요.'); };
  const reviewOpen = (row, which) => act(async () => { const { blob, name } = await reviewFile(session, company, row, which, profile); downloadBlob(blob, name || `${base}_검토의견서.${which === 'pdf' ? 'pdf' : 'pptx'}`); });
  const removeReview = row => { if (!window.confirm(`검토의견서 V${row.v}(${fmt(row.created_at)})를 지울까요? PPT·원본 PDF도 함께 지워지고 되돌릴 수 없어요.`)) return; act(async () => { await deleteReview(session, row, profile); await refresh(); }, '검토의견서를 지웠어요.'); };

  if (!data) return <section className="surface co"><div className="progress-box compact-progress" role="status"><progress aria-label="산출물 불러오는 중"/><span>산출물 불러오는 중…</span></div></section>;
  return <section className="surface co" aria-busy={busy} aria-labelledby="company-outputs-title">
    <header className="cd-head"><div><span className="cd-eyebrow">OUTPUTS</span><h2 id="company-outputs-title">산출물</h2>
      <p>사수래 AI 보고서와 검토의견서를 버전별로 모아 봐요. 미리보기 후 내려받고, 인트윈 Drive에 올린 파일 링크를 붙여 두면 누구나 같은 최신본을 열 수 있어요. 링크는 잠금을 풀어야 고칠 수 있어요.</p></div>
      <dl className="cd-stats"><div><dt>AI 보고서</dt><dd>{ai.filter(run => run.status === 'completed').length}</dd></div><div><dt>검토의견서</dt><dd>{reviews.length}</dd></div><div><dt>Drive 링크</dt><dd>{links.length}</dd></div></dl></header>
    {message && <p className="form-message" role="status">{message}</p>}
    <details className="co-guide"><summary>Drive 링크 넣는 법 · 전체공유 필수</summary><p>{SHARE_GUIDE}</p></details>

    <div className="cd-list-head"><div className="cd-step"><span className="cd-step-no">01</span><b>사수래 AI 보고서</b></div><span className="co-hint">‘사수래 AI 보고서’ 탭에서 새로 분석하면 여기에 새 버전이 쌓여요.</span></div>
    {ai.length ? <ul className="co-list">{ai.map(run => { const versions = latestFor(links, 'ai_report', run.id); const key = 'ai:' + run.id; return <li key={run.id} className={'co-row' + (run.status === 'failed' ? ' failed' : '')}>
      <span className="co-v">{run.v ? 'V' + run.v : '—'}</span>
      <div className="co-meta"><b>사수래 AI 검토 보고서{run.simulated ? ' (체험)' : ''}</b><span><time>{fmt(run.finished_at || run.started_at)}</time><em className={'report-state ' + run.status}>{STATE[run.status] || run.status}</em>{run.status === 'failed' && run.error && <em>{run.error}</em>}</span>
        {run.status === 'completed' && <LinkCell versions={versions} unlocked={unlocked === key} onUnlock={() => setUnlocked(unlocked === key ? '' : key)} onSave={saveLink('ai_report', run.id, `${base}_사수래AI_V${run.v}`)} onDelete={removeLink} canDelete={canDeleteLink} busy={busy} canEdit={canEdit}/>}
      </div>
      <div className="co-actions">{run.status === 'completed' && <>
        <button type="button" className="ghost-button" disabled={busy} onClick={() => aiDownload(run, 'pdf')}>미리보기·PDF</button>
        <details className="report-download"><summary className="ghost-button">다른 형식</summary><div><button type="button" disabled={busy} onClick={event => { event.currentTarget.closest('details').open = false; aiDownload(run, 'word'); }}>Word</button><button type="button" disabled={busy} onClick={event => { event.currentTarget.closest('details').open = false; aiDownload(run, 'md'); }}>Markdown</button></div></details></>}
        {(admin || pseudo || run.actor_id === profile?.id) && <button type="button" className="ghost-button danger-button" disabled={busy} onClick={() => removeRun(run)}>삭제</button>}
      </div></li>; })}</ul> : <p className="empty-state">아직 사수래 AI 보고서가 없어요.</p>}

    <div className="cd-list-head"><div className="cd-step"><span className="cd-step-no">02</span><b>검토의견서</b></div>{admin && <a className="co-hint" href="/?s=review">검토 의견서 화면에서 새로 만들기 ›</a>}</div>
    {reviews.length ? <ul className="co-list">{reviews.map(row => { const versions = latestFor(links, 'review_opinion', row.id); const key = 'rv:' + row.id; return <li key={row.id} className={'co-row' + (row.error && !row.has_ppt ? ' failed' : '')}>
      <span className="co-v">V{row.v}</span>
      <div className="co-meta"><b>{row.ppt_name || '검토의견서'}{row.edited ? ' · 수정본' : ''}</b><span><time>{fmt(row.created_at)}</time>{row.pdf_name && <em>원본 {row.pdf_name}</em>}{row.error && !row.has_ppt && <em className="report-state failed">{row.error}</em>}</span>
        {row.has_ppt && <LinkCell versions={versions} unlocked={unlocked === key} onUnlock={() => setUnlocked(unlocked === key ? '' : key)} onSave={saveLink('review_opinion', row.id, `${base}_검토의견서_V${row.v}`)} onDelete={removeLink} canDelete={canDeleteLink} busy={busy} canEdit={canEdit}/>}
      </div>
      <div className="co-actions">
        {row.has_ppt && <button type="button" className="ghost-button" disabled={busy} onClick={() => reviewOpen(row, 'ppt')}>PPT 미리보기</button>}
        {row.has_pdf && <button type="button" className="ghost-button" disabled={busy} onClick={() => reviewOpen(row, 'pdf')}>원본 PDF</button>}
        {(admin || pseudo) && <button type="button" className="ghost-button danger-button" disabled={busy} onClick={() => removeReview(row)}>삭제</button>}
      </div></li>; })}</ul> : <p className="empty-state">아직 검토의견서가 없어요.{admin ? ' ‘검토 의견서’ 화면에서 PDF를 넣어 만들 수 있어요.' : ''}</p>}
  </section>;
}

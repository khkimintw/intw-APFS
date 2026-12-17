'use client';
// 월간 보고서 발송(관리자): 그 달 기업진단·컨설팅 보고서를 골라 ZIP 2개로 묶고, 농금원에 메일 한 통으로 보낸다.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PersonName } from '../people/PersonName';
import { loadMonthlyReports, saveMonthlySettings, sendMonthlyReports, uploadExtraFile, removeExtraFile, buildMonthlyZips } from '../../modules/monthlyReportApi';
import { KINDS, planZip, monthLabel, duplicateWarning, reminderDue, formatBytes, sizeProblem, renderTemplate, templateVars, settingsInput, recipientsProblem, parseEmails, TEMPLATE_TOKENS, DEFAULT_TEMPLATE, sentFor } from '../../modules/monthlyReports';
import { downloadBlob } from '../../modules/exportXlsx';
import './monthly.css';

const Pill = ({ tone, children }) => <span className={`pill ${tone || ''}`}>{children}</span>;
const STATUS = { sent: ['green', '보냄'], failed: ['red', '실패'], pending: ['amber', '보내는 중'] };
const when = value => (value ? new Date(value).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
const initialOrder = lists => Object.fromEntries(KINDS.map(kind => [kind.id, (lists?.[kind.id] || []).map(row => ({ key: row.key, include: row.include }))]));

export default function MonthlyReportMail({ session, senderName = '', onToast }) {
  const [month, setMonth] = useState('');
  const [data, setData] = useState(null), [loading, setLoading] = useState(true), [error, setError] = useState('');
  const [order, setOrder] = useState({ diagnosis: [], consulting: [] }), [extras, setExtras] = useState([]);
  const [mail, setMail] = useState({ to: '', cc: '', subject: DEFAULT_TEMPLATE.subject, body: DEFAULT_TEMPLATE.body, due_day: 5 });
  const [busy, setBusy] = useState(''), [message, setMessage] = useState(''), [confirm, setConfirm] = useState(null), [again, setAgain] = useState(false);
  const pseudo = !!session?.pseudoMode;
  const extrasRef = useRef(extras); extrasRef.current = extras;

  const load = useCallback(async target => {
    setLoading(true); setError('');
    try {
      const next = await loadMonthlyReports(session, target);
      setData(next);
      if (next.ready) {
        setMonth(next.month); setOrder(initialOrder(next.lists)); setExtras([]);
        const s = next.settings;
        setMail({ to: (s.to_emails || []).join(', '), cc: (s.cc_emails || []).join(', '), subject: s.subject, body: s.body, due_day: s.due_day });
      }
    } catch (problem) { setError(problem.message || '목록을 불러오지 못했습니다.'); }
    finally { setLoading(false); }
  }, [session]);
  useEffect(() => { load(''); }, [load]);

  const rowsByKey = useMemo(() => {
    const map = new Map();
    for (const kind of KINDS) for (const row of data?.lists?.[kind.id] || []) map.set(row.key, row);
    for (const item of extras) map.set(`extra:${item.id}`, { key: `extra:${item.id}`, kind: item.kind, company: item.label, consultant: '직접 올림', reportDate: '', source: 'extra', originalName: item.originalName, size: item.size, warnings: [], extra: item });
    return map;
  }, [data, extras]);
  const plans = useMemo(() => {
    if (!data?.ready) return [];
    return KINDS.map(kind => { try { return planZip({ kind: kind.id, month: data.month, rows: data.lists[kind.id], entries: order[kind.id], extras }); } catch (problem) { return { kind: kind.id, files: [], skipped: [], bytes: 0, zipName: '', problem: problem.message }; } });
  }, [data, order, extras]);
  const nameOf = useMemo(() => new Map(plans.flatMap(plan => plan.files.map(file => [file.key, file.name]))), [plans]);
  const counts = { diagnosis: plans[0]?.files.length || 0, consulting: plans[1]?.files.length || 0 };
  const totalBytes = plans.reduce((sum, plan) => sum + plan.bytes, 0);
  const settings = settingsInput(mail);
  const vars = data?.ready ? templateVars({ month: data.month, diagnosisCount: counts.diagnosis, consultingCount: counts.consulting, sender: senderName }) : {};
  const preview = data?.ready ? { subject: renderTemplate(mail.subject, vars), body: renderTemplate(mail.body, vars) } : null;
  const dup = data?.ready ? duplicateWarning(data.history, data.month) : '';
  const due = data?.ready ? reminderDue(data.today, data.history, data.settings?.due_day) : null;

  const update = (kind, index, patch) => setOrder(current => ({ ...current, [kind]: current[kind].map((item, i) => (i === index ? { ...item, ...patch } : item)) }));
  const move = (kind, index, delta) => setOrder(current => {
    const list = [...current[kind]], target = index + delta;
    if (target < 0 || target >= list.length) return current;
    [list[index], list[target]] = [list[target], list[index]];
    return { ...current, [kind]: list };
  });
  async function addFiles(kind, files) {
    if (!files?.length || busy) return;
    setBusy('upload'); setMessage('');
    try {
      for (const file of files) {
        const extra = await uploadExtraFile(session, data.month, kind, file);
        setExtras(current => [...current, extra]);
        setOrder(current => ({ ...current, [kind]: [...current[kind], { key: `extra:${extra.id}`, include: true }] }));
      }
    } catch (problem) { setMessage(problem.message || '파일을 올리지 못했습니다.'); }
    finally { setBusy(''); }
  }
  async function removeExtra(kind, key) {
    const item = extrasRef.current.find(extra => `extra:${extra.id}` === key);
    if (!item || !window.confirm(`직접 올린 파일 '${item.originalName}'을 목록에서 지울까요? 저장소에서도 지웁니다.`)) return;
    await removeExtraFile(session, item);
    setExtras(current => current.filter(extra => extra.id !== item.id));
    setOrder(current => ({ ...current, [kind]: current[kind].filter(entry => entry.key !== key) }));
  }
  async function saveMail() {
    if (settings.problem || busy) return;
    setBusy('save'); setMessage('');
    try { await saveMonthlySettings(session, mail); setMessage('받는 사람과 문안을 저장했습니다. 다음 달에도 그대로 씁니다.'); }
    catch (problem) { setMessage(problem.message || '저장하지 못했습니다.'); }
    finally { setBusy(''); }
  }
  async function downloadZips() {
    if (busy) return;
    setBusy('zip'); setMessage('');
    try {
      const zips = await buildMonthlyZips(session, { month: data.month, lists: data.lists, selection: order, extras }, (done, total) => setMessage(`파일 받는 중… ${done}/${total}`));
      if (!zips.length) { setMessage('ZIP에 넣을 보고서가 없습니다.'); return; }
      for (const zip of zips) { downloadBlob(zip.blob, zip.name); await new Promise(resolve => setTimeout(resolve, 400)); }
      setMessage(`${zips.map(zip => `${zip.name}(${zip.count}건, ${formatBytes(zip.bytes.length)})`).join(' · ')} 내려받았습니다.`);
    } catch (problem) { setMessage(problem.message || 'ZIP을 만들지 못했습니다.'); }
    finally { setBusy(''); }
  }
  function openConfirm() {
    const to = parseEmails(mail.to), cc = parseEmails(mail.cc);
    const problem = settings.problem || recipientsProblem(to, cc) || sizeProblem(totalBytes) || (!counts.diagnosis && !counts.consulting ? '보낼 보고서가 없습니다.' : '');
    if (problem) { setMessage(problem); return; }
    setAgain(false); setConfirm({ to, cc });
  }
  async function send() {
    if (busy) return;
    setBusy('send'); setMessage('');
    try {
      const result = await sendMonthlyReports(session, { month: data.month, selection: order, extras, to: confirm.to, cc: confirm.cc, subject: mail.subject, body: mail.body, due_day: mail.due_day, confirmed: true, again }, senderName);
      setConfirm(null);
      onToast?.(result.message || '보냈습니다.');
      setMessage(result.message || '보냈습니다.');
      const next = await loadMonthlyReports(session, data.month); setData(next);
    } catch (problem) { setMessage(problem.message || '보내지 못했습니다.'); setConfirm(null); }
    finally { setBusy(''); }
  }

  if (loading && !data) return <section className="surface"><p>월간 보고서 목록을 불러오는 중…</p></section>;
  if (error) return <section className="surface"><div className="alert error">{error}</div><button type="button" className="ghost-button" onClick={() => load(month)}>다시 불러오기</button></section>;
  if (!data?.ready) return <section className="surface"><div className="alert info">월간 보고서 발송은 DB 준비(마이그레이션) 뒤에 쓸 수 있습니다.</div></section>;

  return <div className="monthly-report">
    {pseudo && <div className="alert info">가상 화면입니다. 목록·파일 이름·ZIP은 실제와 같은 방식으로 만들지만, 파일은 가짜 PDF이고 메일은 보내지 않고 기록만 남깁니다.</div>}
    {due && <div className="alert error" role="status">{monthLabel(due.month)} 보고서를 아직 농금원에 보내지 않았습니다(매달 {data.settings?.due_day || 5}일까지).{due.month !== data.month && <> <button type="button" className="text-button" onClick={() => load(due.month)}>{monthLabel(due.month)} 보기</button></>}</div>}

    <section className="surface">
      <div className="section-head"><div>
        <h2>{monthLabel(data.month)} 보고서</h2>
        <p>그 달에 방문한(회차 날짜 기준, 정산과 같음) 경영체의 가장 최근 보고서를 넣습니다. 그 달에 올렸지만 방문이 없는 보고서는 기본으로 빠져 있어요.</p>
      </div>
        <label className="monthly-month">보낼 달 <input type="month" value={month} onChange={event => { setMonth(event.target.value); if (event.target.value) load(event.target.value); }} disabled={!!busy || loading}/></label>
      </div>
      {dup && <div className="alert error">{dup}</div>}
      {KINDS.map((kind, kindIndex) => {
        const plan = plans[kindIndex], list = order[kind.id] || [];
        return <div key={kind.id} className="monthly-kind">
          <div className="monthly-kind-head">
            <h3>{kind.zipNo}. {kind.label} <Pill tone="blue">{plan?.files.length || 0}건</Pill> <small className="mono">{plan?.zipName}</small></h3>
            <label className="ghost-button small monthly-upload">PDF 직접 추가<input type="file" accept="application/pdf,.pdf" multiple hidden disabled={!!busy} onChange={event => { addFiles(kind.id, [...event.target.files]); event.target.value = ''; }}/></label>
          </div>
          {plan?.problem && <div className="alert error">{plan.problem}</div>}
          <div className="table-wrap"><table className="view-table">
            <thead><tr><th scope="col">넣기</th><th scope="col">번호</th><th scope="col">경영체(파일 이름에 쓸 이름)</th><th scope="col">컨설턴트</th><th scope="col">날짜</th><th scope="col">ZIP 안 파일 이름</th><th scope="col">확인할 점</th><th scope="col"><span className="sr-only">순서</span></th></tr></thead>
            <tbody>{list.map((entry, index) => {
              const row = rowsByKey.get(entry.key); if (!row) return null;
              const name = nameOf.get(entry.key), noFile = row.source === 'none';
              return <tr key={entry.key} className={entry.include ? '' : 'monthly-off'}>
                <td><input type="checkbox" checked={entry.include && !noFile} disabled={noFile} aria-label={`${row.company} 넣기`} onChange={event => update(kind.id, index, { include: event.target.checked })}/></td>
                <td>{name ? name.split('.')[0] : '—'}</td>
                <td><input className="monthly-label" value={entry.label ?? row.company} aria-label={`${row.company} 파일 이름에 쓸 이름`} onChange={event => update(kind.id, index, { label: event.target.value })}/>
                  <small>{row.source === 'extra' ? '직접 올린 파일' : row.reason === 'upload' ? '이 달 업로드(방문 없음)' : `이 달 방문${row.rounds?.length && kind.id === 'consulting' ? ' ' + row.rounds.map(r => r + '차').join('·') : ''}`}</small></td>
                <td>{row.consultant || '—'}</td>
                <td>{row.reportDate || '—'}</td>
                <td>{name ? <b>{name}</b> : <small>안 넣음</small>}<small title={row.originalName}>원본: {row.originalName || '없음'}{row.size ? ` · ${formatBytes(row.size)}` : ''}</small></td>
                <td>{row.warnings.length ? row.warnings.map(text => <Pill key={text} tone={noFile ? 'red' : 'amber'}>{text}</Pill>) : <Pill tone="green">괜찮음</Pill>}</td>
                <td className="monthly-order">
                  <button type="button" className="text-button" aria-label="위로" disabled={index === 0} onClick={() => move(kind.id, index, -1)}>▲</button>
                  <button type="button" className="text-button" aria-label="아래로" disabled={index === list.length - 1} onClick={() => move(kind.id, index, 1)}>▼</button>
                  {row.source === 'extra' && <button type="button" className="text-button danger" onClick={() => removeExtra(kind.id, entry.key)}>지우기</button>}
                </td>
              </tr>;
            })}
            {!list.length && <tr><td colSpan={8}>이 달에 해당하는 {kind.label}가 없습니다. 필요하면 PDF를 직접 추가하세요.</td></tr>}</tbody>
          </table></div>
        </div>;
      })}
      <p className="fine-print">파일 이름: <span className="mono">{'{번호}. {경영체명}_{기업진단보고서|컨설팅보고서}.pdf'}</span> (주식회사·농업회사법인 같은 법인 표기는 뺍니다) · 합계 약 {formatBytes(totalBytes)}{sizeProblem(totalBytes) && <b className="monthly-bad"> · {sizeProblem(totalBytes)}</b>}</p>
    </section>

    <section className="surface">
      <div className="section-head"><div><h2>메일</h2><p>받는 사람·문안은 저장해 두고 매달 씁니다. 회신 주소: {data.replyTo || '설정 없음'}{!pseudo && !data.sendReady && ' · 메일 발송 설정(Resend)이 아직 없습니다'}</p></div></div>
      <div className="form-grid">
        <label>받는 사람(쉼표로 여러 명)<input value={mail.to} onChange={event => setMail({ ...mail, to: event.target.value })} placeholder="name@example.org"/></label>
        <label>참조(CC)<input value={mail.cc} onChange={event => setMail({ ...mail, cc: event.target.value })}/></label>
        <label className="span-two">제목<input value={mail.subject} onChange={event => setMail({ ...mail, subject: event.target.value })}/></label>
        <label className="span-two">본문<textarea rows={11} value={mail.body} onChange={event => setMail({ ...mail, body: event.target.value })}/></label>
        <label>안 보냈을 때 알림(매달 며칠)<input type="number" min={1} max={28} value={mail.due_day} onChange={event => setMail({ ...mail, due_day: event.target.value === '' ? '' : Number(event.target.value) })}/></label>
        <div className="monthly-tokens"><small>쓸 수 있는 칸:</small> {TEMPLATE_TOKENS.map(token => <button key={token} type="button" className="pill" onClick={() => setMail({ ...mail, body: mail.body + `{{${token}}}` })}>{`{{${token}}}`}</button>)}
          <button type="button" className="text-button" onClick={() => { if (window.confirm('제목·본문을 기본 문안으로 되돌릴까요? 지금 고친 내용은 사라집니다.')) setMail({ ...mail, subject: DEFAULT_TEMPLATE.subject, body: DEFAULT_TEMPLATE.body }); }}>기본 문안으로</button></div>
      </div>
      {settings.problem && <div className="alert error">{settings.problem}</div>}
      {preview && <div className="monthly-preview" aria-label="미리보기"><b>{preview.subject}</b><pre>{preview.body}</pre>
        <small>첨부: {plans.filter(plan => plan.files.length).map(plan => `${plan.zipName} (${plan.files.length}건)`).join(', ') || '없음'}</small></div>}
      <div className="modal-actions">
        <button type="button" className="ghost-button" disabled={!!busy || !!settings.problem} onClick={saveMail}>{busy === 'save' ? '저장 중…' : '받는 사람·문안 저장'}</button>
        <button type="button" className="ghost-button" disabled={!!busy || (!counts.diagnosis && !counts.consulting)} onClick={downloadZips}>{busy === 'zip' ? 'ZIP 만드는 중…' : '두 ZIP 내려받기'}</button>
        <button type="button" className="primary" disabled={!!busy || (!pseudo && !data.sendReady)} onClick={openConfirm}>{busy === 'send' ? '보내는 중…' : '메일 보내기'}</button>
      </div>
      {message && <p className="form-message" role="status">{message}</p>}
    </section>

    <section className="surface">
      <div className="section-head"><div><h2>보낸 기록</h2><p>최근 60건 · {sentFor(data.history, data.month).length ? `${monthLabel(data.month)} 보냄` : `${monthLabel(data.month)} 아직 안 보냄`}</p></div></div>
      <div className="table-wrap"><table className="view-table">
        <thead><tr><th scope="col">달</th><th scope="col">상태</th><th scope="col">받는 사람</th><th scope="col">기업진단</th><th scope="col">컨설팅</th><th scope="col">크기</th><th scope="col">보낸 사람</th><th scope="col">시각</th></tr></thead>
        <tbody>{data.history.map(row => <tr key={row.id}>
          <td><button type="button" className="text-button" onClick={() => load(row.month)}>{monthLabel(row.month)}</button></td>
          <td><Pill tone={STATUS[row.status]?.[0]}>{STATUS[row.status]?.[1] || row.status}{row.pseudo ? '(가상)' : ''}</Pill>{row.error_message && <small>{row.error_message}</small>}</td>
          <td>{[...(row.to_emails || []), ...(row.cc_emails || []).map(email => 'CC ' + email)].join(', ')}</td>
          <td title={(row.files || []).find(item => item.kind === 'diagnosis')?.files?.map(file => file.name).join('\n')}>{row.diagnosis_count}건</td>
          <td title={(row.files || []).find(item => item.kind === 'consulting')?.files?.map(file => file.name).join('\n')}>{row.consulting_count}건</td>
          <td>{row.total_bytes ? formatBytes(row.total_bytes) : '—'}</td>
          <td><PersonName type="profile" id={row.sent_by} name={row.sent_by_name} /></td>
          <td>{when(row.sent_at || row.created_at)}</td>
        </tr>)}
        {!data.history.length && <tr><td colSpan={8}>아직 보낸 기록이 없습니다.</td></tr>}</tbody>
      </table></div>
    </section>

    {confirm && <div className="modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !busy) setConfirm(null); }}>
      <div className="edit-modal" role="dialog" aria-modal="true" aria-labelledby="monthly-confirm-title">
        <h2 id="monthly-confirm-title">{monthLabel(data.month)} 보고서를 보낼까요?</h2>
        <ul className="monthly-confirm">
          <li>받는 사람: <b>{confirm.to.join(', ')}</b></li>
          {!!confirm.cc.length && <li>참조: {confirm.cc.join(', ')}</li>}
          <li>제목: {preview.subject}</li>
          {plans.filter(plan => plan.files.length).map(plan => <li key={plan.kind}>{plan.zipName}: {plan.files.length}건 · 약 {formatBytes(plan.bytes)}</li>)}
          <li>합계 약 {formatBytes(totalBytes)}</li>
        </ul>
        {pseudo && <p className="alert info">가상 화면이라 실제로 보내지 않고 기록만 남깁니다.</p>}
        {dup && <label className="monthly-again"><input type="checkbox" checked={again} onChange={event => setAgain(event.target.checked)}/> {dup} 그래도 다시 보냅니다.</label>}
        <div className="modal-actions">
          <button type="button" className="text-button" disabled={!!busy} onClick={() => setConfirm(null)}>취소</button>
          <button type="button" className="primary" disabled={!!busy || (!!dup && !again)} onClick={send}>{busy === 'send' ? '보내는 중…' : '네, 보냅니다'}</button>
        </div>
      </div>
    </div>}
  </div>;
}

'use client';
// 월간 보고서 발송(관리자): 그 달 기업진단·컨설팅 보고서를 골라 ZIP 2개로 묶고, 농금원에 메일 한 통으로 보낸다.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PersonName } from '../people/PersonName';
import { loadMonthlyReports, saveMonthlySettings, sendMonthlyReports, uploadExtraFile, removeExtraFile, buildMonthlyZips, saveReportToCompany, reportFileBytes } from '../../modules/monthlyReportApi';
import {
  KINDS, planZip, monthLabel, duplicateWarning, reminderDue, formatBytes, sizeProblem, renderTemplate, templateVars, settingsInput, recipientsProblem, parseEmails,
  TEMPLATE_TOKENS, TEMPLATE_HELP, DEFAULT_TEMPLATE, sentFor, isEmail, templateSegments, insertToken, unknownTokens, matchCompany, kindFromFileName, shortCompanyName,
  mergeOrder, FILE_RULE_TEXT, MAX_RECIPIENTS, kindOf,
} from '../../modules/monthlyReports';
import { downloadBlob } from '../../modules/exportXlsx';
import { apiRequest } from '../../modules/api';
import { stageAfterMonthly } from '../../modules/stageFlow';
import './monthly.css';

const Pill = ({ tone, children, title }) => <span className={`pill ${tone || ''}`} title={title}>{children}</span>;
const STATUS = { sent: ['green', '보냄'], failed: ['red', '실패'], pending: ['amber', '보내는 중'] };
const when = value => (value ? new Date(value).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
const initialOrder = lists => Object.fromEntries(KINDS.map(kind => [kind.id, (lists?.[kind.id] || []).map(row => ({ key: row.key, include: row.include }))]));
const EMPTY_PINS = { diagnosis: [], consulting: [] };
const EXTRA = '__extra', SKIP = '__skip';
const HOW = { exact: ['green', '이름 같음'], contains: ['blue', '이름 포함'], similar: ['amber', '비슷함 · 확인'], none: ['red', '못 찾음'] };
const saving = item => item.save && item.target && item.target !== SKIP && item.status !== 'done';

/** 끌어 놓은 항목에서 파일을 모은다(폴더면 안쪽까지). entries는 drop 순간에 읽어 둬야 한다. */
async function filesFromEntries(entries, fallback) {
  if (!entries.length) return fallback;
  const out = [];
  async function walk(entry) {
    if (entry.isFile) { out.push(await new Promise((resolve, reject) => entry.file(resolve, reject))); return; }
    if (!entry.isDirectory) return;
    const reader = entry.createReader();
    for (;;) {
      const batch = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
      if (!batch.length) break;
      for (const child of batch) await walk(child);
    }
  }
  for (const entry of entries) await walk(entry);
  return out;
}

/** 이메일 여러 개: ; , 줄바꿈(Enter)으로 나눠 칩으로 보여 준다. 틀린 주소는 빨간 칩. */
function EmailChips({ id, label, hint, values, onChange, disabled }) {
  const [text, setText] = useState('');
  const inputRef = useRef(null);
  const commit = raw => { const add = parseEmails(raw); if (add.length) onChange(parseEmails([...values, ...add])); setText(''); };
  const bad = values.filter(email => !isEmail(email));
  return <div className="monthly-field">
    <label htmlFor={id}>{label}</label>
    <div className={`monthly-chips ${bad.length ? 'has-bad' : ''}`} onClick={() => inputRef.current?.focus()}>
      {values.map(email => <span key={email} className={`monthly-chip ${isEmail(email) ? '' : 'bad'}`} title={isEmail(email) ? email : '주소 형식이 틀렸습니다'}>
        {email}<button type="button" aria-label={`${email} 빼기`} disabled={disabled} onClick={event => { event.stopPropagation(); onChange(values.filter(item => item !== email)); }}>×</button>
      </span>)}
      <input id={id} ref={inputRef} value={text} disabled={disabled} placeholder={values.length ? '' : 'name@example.org; other@example.org'}
        onChange={event => { const value = event.target.value; if (/[;,\n]/.test(value)) commit(value); else setText(value); }}
        onKeyDown={event => {
          if (event.key === 'Enter' && text.trim()) { event.preventDefault(); commit(text); }
          else if (event.key === 'Backspace' && !text && values.length) onChange(values.slice(0, -1));
        }}
        onBlur={() => { if (text.trim()) commit(text); }}
        onPaste={event => { const pasted = event.clipboardData.getData('text'); if (/[;,\n\s]/.test(pasted.trim())) { event.preventDefault(); commit(text + ';' + pasted); } }}/>
    </div>
    <small className={bad.length ? 'monthly-bad' : ''}>{bad.length ? `주소 형식이 틀렸습니다: ${bad.join(', ')} (× 눌러 빼고 다시 입력)` : `${values.length}명 · ${hint}`}</small>
  </div>;
}

/** 미리보기: 바뀐 칸은 파랗게, 모르는 칸은 빨갛게 */
const Segments = ({ text, vars }) => templateSegments(text, vars).map((part, index) => part.type === 'text' ? <span key={index}>{part.text}</span>
  : <mark key={index} className={part.type === 'var' ? 'monthly-var' : 'monthly-unknown'} title={part.type === 'var' ? `{{${part.token}}}` : '모르는 칸: 메일에 그대로 나갑니다'}>{part.text}</mark>);

export default function MonthlyReportMail({ session, senderName = '', onToast, onOpenCompany }) {
  const [finishedIds, setFinishedIds] = useState([]);
  const [month, setMonth] = useState('');
  const [data, setData] = useState(null), [loading, setLoading] = useState(true), [error, setError] = useState('');
  const [order, setOrder] = useState({ diagnosis: [], consulting: [] }), [extras, setExtras] = useState([]), [pins, setPins] = useState(EMPTY_PINS);
  const [mail, setMail] = useState({ to: [], cc: [], subject: DEFAULT_TEMPLATE.subject, body: DEFAULT_TEMPLATE.body, due_day: 5 });
  const [busy, setBusy] = useState(''), [message, setMessage] = useState(''), [confirm, setConfirm] = useState(null), [again, setAgain] = useState(false);
  const [batch, setBatch] = useState(null), [dragKind, setDragKind] = useState(''), [field, setField] = useState('body');
  const pseudo = !!session?.pseudoMode;
  const extrasRef = useRef(extras); extrasRef.current = extras;
  const subjectRef = useRef(null), bodyRef = useRef(null), caret = useRef({ field: 'body', start: null, end: null });

  const load = useCallback(async target => {
    setLoading(true); setError('');
    try {
      const next = await loadMonthlyReports(session, target);
      setData(next); setPins(EMPTY_PINS); setBatch(null);
      if (next.ready) {
        setMonth(next.month); setOrder(initialOrder(next.lists)); setExtras([]);
        const s = next.settings;
        setMail({ to: s.to_emails || [], cc: s.cc_emails || [], subject: s.subject, body: s.body, due_day: s.due_day });
      }
    } catch (problem) { setError(problem.message || '목록을 불러오지 못했습니다.'); }
    finally { setLoading(false); }
  }, [session]);
  useEffect(() => { load(''); }, [load]);
  /** 보고서를 올린 뒤: 고친 순서·체크·이름과 받는 사람·문안은 그대로 두고 목록만 새로 */
  async function refresh(nextPins, forceKeys = []) {
    const next = await loadMonthlyReports(session, data.month, nextPins);
    setData(current => ({ ...next, settings: current?.settings || next.settings }));
    setOrder(current => mergeOrder(current, next.lists, forceKeys));
  }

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
  const fileOf = useMemo(() => new Map(plans.flatMap(plan => plan.files.map(file => [file.key, file]))), [plans]);
  const companies = useMemo(() => data?.companies || [], [data]);
  const companyById = useMemo(() => new Map(companies.map(item => [item.id, item])), [companies]);
  const sortedCompanies = useMemo(() => [...companies].sort((a, b) => Number(b.preferred) - Number(a.preferred) || a.name.localeCompare(b.name, 'ko')), [companies]);

  if (loading && !data) return <section className="surface"><p>월간 보고서 목록을 불러오는 중…</p></section>;
  if (error) return <section className="surface"><div className="alert error">{error}</div><button type="button" className="ghost-button" onClick={() => load(month)}>다시 불러오기</button></section>;
  if (!data?.ready) return <section className="surface"><div className="alert info">월간 보고서 발송은 DB 준비(마이그레이션) 뒤에 쓸 수 있습니다.</div></section>;

  const counts = { diagnosis: plans[0]?.files.length || 0, consulting: plans[1]?.files.length || 0 };
  const totalBytes = plans.reduce((sum, plan) => sum + plan.bytes, 0);
  const settings = settingsInput(mail);
  const vars = templateVars({ month: data.month, diagnosisCount: counts.diagnosis, consultingCount: counts.consulting, sender: senderName });
  const preview = { subject: renderTemplate(mail.subject, vars), body: renderTemplate(mail.body, vars) };
  const unknown = unknownTokens(mail.subject + '\n' + mail.body);
  const dup = duplicateWarning(data.history, data.month);
  const due = reminderDue(data.today, data.history, data.settings?.due_day);

  const update = (kind, index, patch) => setOrder(current => ({ ...current, [kind]: current[kind].map((item, i) => (i === index ? { ...item, ...patch } : item)) }));
  const move = (kind, index, delta) => setOrder(current => {
    const list = [...current[kind]], target = index + delta;
    if (target < 0 || target >= list.length) return current;
    [list[index], list[target]] = [list[target], list[index]];
    return { ...current, [kind]: list };
  });

  // ── PDF 여러 개 한꺼번에: 파일 이름으로 경영체를 맞추고, 확인한 뒤 경영체 보고서로 저장 ──
  function startBatch(kind, files) {
    const pdfs = files.filter(file => /\.pdf$/i.test(file.name) && file.size > 0);
    const ignored = files.length - pdfs.length;
    if (!pdfs.length) { setMessage(files.length ? `PDF가 없습니다(PDF가 아닌 파일 ${ignored}개는 뺐습니다).` : ''); return; }
    const listed = new Map(KINDS.flatMap(k => (data.lists[k.id] || []).map(row => [row.key, row])));
    const items = pdfs.sort((a, b) => a.name.localeCompare(b.name, 'ko', { numeric: true })).map((file, index) => {
      const guess = kindFromFileName(file.name), itemKind = guess || kind;
      const match = matchCompany(file.name, companies);
      const existing = match.companyId ? listed.get(`${itemKind}:${match.companyId}`) : null;
      const same = existing?.source === 'version' && existing.originalName === file.name && existing.size === file.size;
      return { id: `${Date.now()}-${index}`, file, kind: itemKind, guess, target: match.companyId || '', how: match.how, score: match.score,
        round: companyById.get(match.companyId)?.round || 1, save: !!match.companyId && !same, status: same ? 'dup' : 'ready', note: same ? '이미 올린 파일과 같아요' : '' };
    });
    setBatch({ kind, items, ignored, done: 0, total: 0, running: false });
    setMessage('');
  }
  const patchItem = (id, patch) => setBatch(current => current && ({ ...current, items: current.items.map(item => (item.id === id ? { ...item, ...patch } : item)) }));
  async function runBatch() {
    if (!batch || busy) return;
    const todo = batch.items.filter(saving);
    if (!todo.length) { setMessage('저장할 파일이 없습니다. 경영체를 고르고 체크해 주세요.'); return; }
    setBusy('batch'); setBatch(current => ({ ...current, running: true, done: 0, total: todo.length }));
    const nextPins = { diagnosis: [...pins.diagnosis], consulting: [...pins.consulting] }, forceKeys = [], added = [];
    let ok = 0, failed = 0;
    for (const item of todo) {
      patchItem(item.id, { status: 'uploading', note: '' });
      try {
        if (item.target === EXTRA) added.push(await uploadExtraFile(session, data.month, item.kind, item.file));
        else {
          await saveReportToCompany(session, { companyId: item.target, kind: item.kind, round: item.round, file: item.file });
          if (!nextPins[item.kind].includes(item.target)) nextPins[item.kind].push(item.target);
          forceKeys.push(`${item.kind}:${item.target}`);
        }
        ok += 1; patchItem(item.id, { status: 'done', note: item.target === EXTRA ? '이번 달 ZIP에만 넣음' : '경영체 보고서로 저장' });
      } catch (problem) { failed += 1; patchItem(item.id, { status: 'error', note: problem.message || '올리지 못했습니다.' }); }
      setBatch(current => current && ({ ...current, done: current.done + 1 }));
    }
    try {
      if (added.length) {
        setExtras(current => [...current, ...added]);
        setOrder(current => { const next = { ...current }; for (const extra of added) next[extra.kind] = [...next[extra.kind], { key: `extra:${extra.id}`, include: true }]; return next; });
      }
      setPins(nextPins);
      if (forceKeys.length) await refresh(nextPins, forceKeys);
      setMessage(`${ok}개 저장했습니다${failed ? ` · ${failed}개 실패(표에서 이유 확인)` : ''}. 저장한 보고서는 경영체 상세의 보고서 이력에도 남아 다음에도 그대로 씁니다.`);
    } catch (problem) { setMessage(problem.message || '목록을 다시 불러오지 못했습니다.'); }
    finally { setBusy(''); setBatch(current => current && ({ ...current, running: false })); }
  }
  /** 표의 '파일 없음' 줄에 바로 올리기 */
  async function uploadForRow(row, file) {
    if (!file || busy) return;
    setBusy('row'); setMessage('');
    try {
      const round = companyById.get(row.company_id)?.round || Math.max(1, ...(row.rounds || []));
      await saveReportToCompany(session, { companyId: row.company_id, kind: row.kind, round, file });
      const status = companyById.get(row.company_id)?.status, replaced = row.source !== 'none';
      if (replaced && status === '완료') await apiRequest(session, '/companies/' + row.company_id, { method: 'PATCH', body: { status: '보고서 검수' } }).catch(() => null);
      const nextPins = { ...pins, [row.kind]: [...new Set([...pins[row.kind], row.company_id])] };
      setPins(nextPins);
      await refresh(nextPins, [row.key]);
      setMessage(replaced ? `${row.company} ${kindOf(row.kind).label}를 새 파일로 바꿨어요(이전 파일은 경영체 상세의 이전 버전에 남아요).${status === '완료' ? " 단계는 '보고서 검수'로 돌렸어요." : ''}` : `${row.company} ${kindOf(row.kind).label}를 저장했습니다.`);
    } catch (problem) { setMessage(problem.message || '올리지 못했습니다.'); }
    finally { setBusy(''); }
  }
  // 목록에 없는 경영체도 넣기(중간 점검처럼 컨설팅 중·보고서 검수여도 된다). 그 경영체의 가장 최근 보고서를 쓴다.
  async function addCompany(kind, companyId) {
    if (!companyId || busy) return;
    setBusy('row'); setMessage('');
    try {
      const nextPins = { ...pins, [kind]: [...new Set([...pins[kind], companyId])] };
      setPins(nextPins);
      await refresh(nextPins, [`${kind}:${companyId}`]);
      setMessage(`${companyById.get(companyId)?.name || '경영체'}를 ${kindOf(kind).label} 목록에 넣었어요. 보고서 파일이 없으면 그 줄에서 바로 올릴 수 있어요.`);
    } catch (problem) { setMessage(problem.message || '넣지 못했습니다.'); }
    finally { setBusy(''); }
  }
  // ZIP에 들어간 경영체 중 '보고서 검수'였던 곳은 '완료'로. 컨설팅 중(중간 점검)은 그대로 둔다.
  async function downloadOne(row) {
    if (busy || row.source === 'none') return;
    setBusy('one'); setMessage('');
    try { const bytes = await reportFileBytes(session, row); downloadBlob(new Blob([bytes], { type: row.originalName?.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'application/octet-stream' }), row.originalName || `${row.company}.pdf`); setMessage(`${row.company} ${kindOf(row.kind).label}를 내려받았어요.`); }
    catch (problem) { setMessage(problem.message || '내려받지 못했습니다.'); }
    finally { setBusy(''); }
  }
  // ZIP·발송 뒤 '완료'로 바뀐 곳을 다시 '보고서 검수'로(받아 보니 고칠 게 있을 때)
  async function undoFinished() {
    if (busy || !finishedIds.length) return;
    setBusy('undo');
    try { for (const id of finishedIds) await apiRequest(session, '/companies/' + id, { method: 'PATCH', body: { status: '보고서 검수' } }); setMessage(`${finishedIds.length}곳을 다시 '보고서 검수'로 돌렸어요. 파일을 고친 뒤 다시 내려받으면 '완료'가 돼요.`); setFinishedIds([]); await refresh(pins); }
    catch (problem) { setMessage(problem.message || '되돌리지 못했습니다.'); }
    finally { setBusy(''); }
  }
  async function finishIncluded(only = null) {
    const ids = [...new Set(plans.filter(plan => !only || plan.kind === only).flatMap(plan => plan.files.map(file => rowsByKey.get(file.key)?.company_id)).filter(Boolean))];
    const targets = ids.map(id => companyById.get(id)).filter(item => item && stageAfterMonthly(item.status) !== item.status);
    let done = 0;
    const changed = [];
    for (const item of targets) { try { await apiRequest(session, '/companies/' + item.id, { method: 'PATCH', body: { status: stageAfterMonthly(item.status) } }); done += 1; changed.push(item.id); } catch { /* 단계 바꾸기는 다음에 다시 */ } }
    if (changed.length) { setFinishedIds(changed); await refresh(pins); }
    return done;
  }
  async function removeExtra(kind, key) {
    const item = extrasRef.current.find(extra => `extra:${extra.id}` === key);
    if (!item || !window.confirm(`직접 올린 파일 '${item.originalName}'을 목록에서 지울까요? 저장소에서도 지웁니다.`)) return;
    await removeExtraFile(session, item);
    setExtras(current => current.filter(extra => extra.id !== item.id));
    setOrder(current => ({ ...current, [kind]: current[kind].filter(entry => entry.key !== key) }));
  }

  // ── 문안: 칸 넣기(마지막으로 쓰던 칸의 커서 자리) ──
  const remember = name => event => { caret.current = { field: name, start: event.target.selectionStart, end: event.target.selectionEnd }; if (field !== name) setField(name); };
  function addToken(token) {
    const { field: name, start, end } = caret.current;
    const { value, cursor } = insertToken(mail[name], token, start, end);
    setMail(current => ({ ...current, [name]: value }));
    caret.current = { field: name, start: cursor, end: cursor };
    requestAnimationFrame(() => { const el = name === 'subject' ? subjectRef.current : bodyRef.current; if (el) { el.focus(); el.setSelectionRange(cursor, cursor); } });
  }

  async function saveMail() {
    if (settings.problem || busy) return;
    setBusy('save'); setMessage('');
    try { await saveMonthlySettings(session, mail); setMessage('받는 사람과 문안을 저장했습니다. 다음 달에도 그대로 씁니다.'); }
    catch (problem) { setMessage(problem.message || '저장하지 못했습니다.'); }
    finally { setBusy(''); }
  }
  async function downloadZips(only = null) {
    if (busy) return;
    setBusy('zip'); setMessage('');
    try {
      const zips = await buildMonthlyZips(session, { month: data.month, lists: data.lists, selection: order, extras, only }, (done, total) => setMessage(`파일 받는 중… ${done}/${total}`));
      if (!zips.length) { setMessage('ZIP에 넣을 보고서가 없습니다.'); return; }
      for (const zip of zips) { downloadBlob(zip.blob, zip.name); await new Promise(resolve => setTimeout(resolve, 400)); }
      const finished = await finishIncluded(only);
      setMessage(`${zips.map(zip => `${zip.name}(${zip.count}건, ${formatBytes(zip.bytes.length)})`).join(' · ')} 내려받았습니다.${finished ? ` 보고서 검수였던 ${finished}곳을 '완료'로 바꿨어요.` : ''}`);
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
      const result = await sendMonthlyReports(session, { month: data.month, selection: order, extras, pins, to: confirm.to, cc: confirm.cc, subject: mail.subject, body: mail.body, due_day: mail.due_day, confirmed: true, again }, senderName);
      setConfirm(null);
      const finished = await finishIncluded();
      const note = finished ? ` 보고서 검수였던 ${finished}곳을 '완료'로 바꿨어요.` : '';
      onToast?.((result.message || '보냈습니다.') + note);
      setMessage((result.message || '보냈습니다.') + note);
      const next = await loadMonthlyReports(session, data.month, pins); setData(next);
    } catch (problem) { setMessage(problem.message || '보내지 못했습니다.'); setConfirm(null); }
    finally { setBusy(''); }
  }

  const admins = (data.admins || []).filter(admin => isEmail(admin.email));
  const toggleAdmin = admin => setMail(current => ({ ...current, cc: current.cc.includes(admin.email) ? current.cc.filter(email => email !== admin.email) : parseEmails([...current.cc, admin.email]) }));
  const batchSaving = batch?.items.filter(saving).length || 0;

  return <div className="monthly-report">
    {pseudo && <div className="alert info">가상 화면입니다. 목록·파일 이름·ZIP은 실제와 같은 방식으로 만들지만, 메일은 보내지 않고 기록만 남깁니다. 여기서 올린 PDF는 이 창을 닫기 전까지 ZIP에 진짜 파일로 담깁니다.</div>}
    {due && <div className="alert error" role="status">{monthLabel(due.month)} 보고서를 아직 농금원에 보내지 않았습니다(매달 {data.settings?.due_day || 5}일까지).{due.month !== data.month && <> <button type="button" className="text-button" onClick={() => load(due.month)}>{monthLabel(due.month)} 보기</button></>}</div>}

    <section className="surface">
      <div className="section-head"><div>
        <h2>{monthLabel(data.month)} 보고서</h2>
        <p>그 달에 방문한(회차 날짜 기준, 정산과 같음) 경영체의 가장 최근 보고서(경영체 상세에 올린 파일)를 그대로 끌어옵니다. 올린 파일이 없으면 아래 상자에 PDF를 폴더째 끌어다 놓으세요.</p>
      </div>
        <label className="monthly-month">보낼 달 <input type="month" value={month} onChange={event => { setMonth(event.target.value); if (event.target.value) load(event.target.value); }} disabled={!!busy || loading}/></label>
      </div>
      {dup && <div className="alert error">{dup}</div>}
      {KINDS.map((kind, kindIndex) => {
        const plan = plans[kindIndex], list = order[kind.id] || [];
        const missing = list.filter(entry => entry.include !== false && rowsByKey.get(entry.key)?.source === 'none').length;
        const mine = batch?.kind === kind.id ? batch : null;
        return <div key={kind.id} className="monthly-kind">
          <div className="monthly-kind-head">
            <h3>{kind.zipNo}. {kind.label} <Pill tone="blue">{plan?.files.length || 0}건</Pill> <small className="mono">{plan?.zipName}</small>{missing > 0 && <Pill tone="red">방문했지만 파일 없음 {missing}</Pill>}</h3>
            <button type="button" className="ghost-button monthly-kind-zip" disabled={!!busy || !plan?.files.length} onClick={() => downloadZips(kind.id)}>⬇ {kind.label} ZIP</button>
            <select className="monthly-add" value="" disabled={!!busy} aria-label={`${kind.label}에 경영체 추가`} onChange={event => addCompany(kind.id, event.target.value)}>
              <option value="">+ 경영체 추가 (중간 점검 등)</option>
              {sortedCompanies.filter(option => option.status !== '포기' && !(data.lists[kind.id] || []).some(row => row.company_id === option.id)).map(option => <option key={option.id} value={option.id}>{option.name}{option.status ? ` · ${option.status}` : ''}{option.round ? ` · ${option.round}회차까지` : ''}</option>)}
            </select>
          </div>
          <div className={`monthly-drop ${dragKind === kind.id ? 'over' : ''}`} onDragOver={event => { event.preventDefault(); setDragKind(kind.id); }} onDragLeave={() => setDragKind('')}
            onDrop={async event => {
              event.preventDefault(); setDragKind('');
              if (busy) return;
              const entries = [...(event.dataTransfer.items || [])].map(item => item.webkitGetAsEntry?.()).filter(Boolean);
              const fallback = [...event.dataTransfer.files];
              startBatch(kind.id, await filesFromEntries(entries, fallback));
            }}>
            <b>{kind.label} PDF 여러 개 한꺼번에 올리기</b>
            <span>폴더를 통째로, 또는 PDF 여러 개를 여기로 끌어다 놓으세요. 파일 이름(예: <span className="mono">6. 경영체명_{kind.fileLabel}.pdf</span>)으로 경영체를 찾아 맞춰 드립니다.</span>
            <span className="monthly-drop-actions">
              <label className="ghost-button small">파일 고르기<input type="file" accept="application/pdf,.pdf" multiple hidden disabled={!!busy} onChange={event => { startBatch(kind.id, [...event.target.files]); event.target.value = ''; }}/></label>
              <label className="ghost-button small">폴더 고르기<input type="file" multiple hidden disabled={!!busy} webkitdirectory="" directory="" onChange={event => { startBatch(kind.id, [...event.target.files]); event.target.value = ''; }}/></label>
            </span>
          </div>
          {mine && <div className="monthly-batch" aria-label="올릴 파일 맞추기">
            <div className="monthly-batch-head">
              <b>파일 {mine.items.length}개 · 경영체 맞추기</b>
              <small>맞춘 파일은 그 경영체의 보고서(새 버전)로 저장돼 경영체 상세 이력에 남고, 다음에 다시 올릴 필요가 없습니다. 틀리게 맞춰졌으면 경영체 칸에서 고쳐 주세요.{mine.ignored ? ` PDF가 아닌 파일 ${mine.ignored}개는 뺐습니다.` : ''}</small>
              {mine.running && <progress max={mine.total || 1} value={mine.done} aria-label="올리는 중"/>}
            </div>
            <div className="table-wrap"><table className="view-table">
              <thead><tr><th scope="col">저장</th><th scope="col">파일</th><th scope="col">종류</th><th scope="col">경영체</th><th scope="col">컨설팅 차수</th><th scope="col">상태</th></tr></thead>
              <tbody>{mine.items.map(item => {
                const company = companyById.get(item.target), locked = mine.running || item.status === 'done';
                return <tr key={item.id}>
                  <td><input type="checkbox" checked={!!saving(item) || item.status === 'done'} disabled={locked || !item.target || item.target === SKIP} aria-label={`${item.file.name} 저장`} onChange={event => patchItem(item.id, { save: event.target.checked })}/></td>
                  <td><b className="monthly-file" title={item.file.name}>{item.file.name}</b><small>{formatBytes(item.file.size)}</small></td>
                  <td><select value={item.kind} disabled={locked} onChange={event => patchItem(item.id, { kind: event.target.value })} aria-label="보고서 종류">
                    {KINDS.map(k => <option key={k.id} value={k.id}>{k.label}</option>)}</select>
                    {item.guess && item.guess !== kind.id && <small className="monthly-bad">파일 이름으로 보아 {kindOf(item.guess).label}</small>}</td>
                  <td><select value={item.target} disabled={locked} aria-label={`${item.file.name} 경영체`}
                    onChange={event => { const target = event.target.value; patchItem(item.id, { target, save: !!target && target !== SKIP, how: '', round: companyById.get(target)?.round || item.round }); }}>
                    <option value="">— 경영체 고르기 —</option>
                    <option value={EXTRA}>경영체 없이 이번 달 ZIP에만 넣기</option>
                    <option value={SKIP}>건너뛰기</option>
                    {sortedCompanies.map(option => <option key={option.id} value={option.id}>{option.preferred ? '★ ' : ''}{option.name}{option.program_year ? ` (${option.program_year})` : ''}{option.status === '포기' ? ' · 포기' : ''}</option>)}
                  </select>
                    {item.how && HOW[item.how] && <Pill tone={HOW[item.how][0]} title={`이름 비교 점수 ${item.score}`}>{HOW[item.how][1]}</Pill>}
                    {company && <small>ZIP 안 이름: {shortCompanyName(company.name)}</small>}</td>
                  <td>{item.kind === 'consulting' && item.target && item.target !== EXTRA && item.target !== SKIP
                    ? <select value={item.round} disabled={locked} aria-label="몇 차까지" onChange={event => patchItem(item.id, { round: Number(event.target.value) })}>
                      {[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => <option key={n} value={n}>{n}차까지</option>)}</select> : '—'}</td>
                  <td>{item.status === 'done' ? <Pill tone="green">저장됨</Pill> : item.status === 'uploading' ? <Pill tone="amber">올리는 중…</Pill> : item.status === 'error' ? <Pill tone="red">실패</Pill> : item.status === 'dup' ? <Pill tone="amber">이미 있음</Pill> : <Pill>대기</Pill>}
                    {item.note && <small>{item.note}</small>}</td>
                </tr>;
              })}</tbody>
            </table></div>
            <div className="modal-actions">
              <button type="button" className="text-button" disabled={mine.running} onClick={() => setBatch(null)}>닫기</button>
              <button type="button" className="primary" disabled={mine.running || !batchSaving} onClick={runBatch}>{mine.running ? `올리는 중… ${mine.done}/${mine.total}` : `${batchSaving}개 저장하고 목록에 넣기`}</button>
            </div>
          </div>}
          {plan?.problem && <div className="alert error">{plan.problem}</div>}
          <div className="table-wrap"><table className="view-table">
            <thead><tr><th scope="col">넣기</th><th scope="col">번호</th><th scope="col">경영체(파일 이름에 쓸 이름)</th><th scope="col">컨설턴트</th><th scope="col">날짜</th><th scope="col">ZIP 안 파일 이름</th><th scope="col">확인할 점</th><th scope="col"><span className="sr-only">순서</span></th></tr></thead>
            <tbody>{list.map((entry, index) => {
              const row = rowsByKey.get(entry.key); if (!row) return null;
              const file = fileOf.get(entry.key), noFile = row.source === 'none';
              return <tr key={entry.key} className={entry.include ? '' : 'monthly-off'}>
                <td><input type="checkbox" checked={entry.include && !noFile} disabled={noFile} aria-label={`${row.company} 넣기`} onChange={event => update(kind.id, index, { include: event.target.checked })}/></td>
                <td className="mono">{file?.number || '—'}</td>
                <td>{row.company_id && onOpenCompany && <button type="button" className="monthly-company-link" onClick={() => onOpenCompany(row.company_id)} title="경영체 상세 열기(보고서 고치기·삭제)">{row.company} ›</button>}<input className="monthly-label" value={entry.label ?? row.company} aria-label={`${row.company} 파일 이름에 쓸 이름`} onChange={event => update(kind.id, index, { label: event.target.value })}/>
                  <small>{row.source === 'extra' ? '직접 올린 파일' : row.reason === 'stage' ? `진행 단계 '${row.stage}'라 자동으로 넣음` : row.reason === 'pinned' ? '직접 추가함' : row.reason === 'upload' ? '이 달 업로드(방문 없음)' : `이 달 방문${row.rounds?.length && kind.id === 'consulting' ? ' ' + row.rounds.map(r => r + '차').join('·') : ''}`} → <span className="mono">{shortCompanyName(entry.label ?? row.company)}</span></small></td>
                <td>{row.consultant_id ? <PersonName type="consultant" id={row.consultant_id} name={row.consultant} /> : (row.consultant || '—')}</td>
                <td>{row.reportDate || '—'}</td>
                <td>{file ? <b>{file.name}</b> : <small>안 넣음</small>}<small title={row.originalName}>원본: {row.originalName || '없음'}{row.size ? ` · ${formatBytes(row.size)}` : ''}</small></td>
                <td>{row.warnings.length ? row.warnings.map(text => <Pill key={text} tone={noFile ? 'red' : 'amber'}>{text}</Pill>) : <Pill tone="green">괜찮음</Pill>}
                  {!noFile && row.source !== 'extra' && <span className="monthly-row-tools">
                    <button type="button" className="text-button" disabled={!!busy} onClick={() => downloadOne(row)}>⬇ 내려받기</button>
                    <label className="text-button" title="받아 본 파일에 문제가 있으면 고친 파일로 바꿔요. 이전 파일은 버전 기록에 남아요.">↻ 파일 바꾸기<input type="file" accept="application/pdf,.pdf,.hwp,.hwpx,.doc,.docx" hidden disabled={!!busy} onChange={event => { uploadForRow(row, event.target.files?.[0]); event.target.value = ''; }}/></label>
                    {onOpenCompany && <button type="button" className="text-button" onClick={() => onOpenCompany(row.company_id)}>상세에서 고치기</button>}
                  </span>}
                  {noFile && row.company_id && <label className="text-button monthly-row-upload">PDF 올리기<input type="file" accept="application/pdf,.pdf" hidden disabled={!!busy} onChange={event => { uploadForRow(row, event.target.files?.[0]); event.target.value = ''; }}/></label>}</td>
                <td className="monthly-order">
                  <button type="button" className="text-button" aria-label="위로" disabled={index === 0} onClick={() => move(kind.id, index, -1)}>▲</button>
                  <button type="button" className="text-button" aria-label="아래로" disabled={index === list.length - 1} onClick={() => move(kind.id, index, 1)}>▼</button>
                  {row.source === 'extra' && <button type="button" className="text-button danger" onClick={() => removeExtra(kind.id, entry.key)}>지우기</button>}
                </td>
              </tr>;
            })}
            {!list.length && <tr><td colSpan={8}>이 달에 해당하는 {kind.label}가 없습니다. 위 상자에 PDF를 끌어다 놓으면 추가됩니다.</td></tr>}</tbody>
          </table></div>
        </div>;
      })}
      <p className="fine-print">파일 이름 규칙: <span className="mono">{FILE_RULE_TEXT}</span> — 01부터 두 자리 번호로 시작, 띄어쓰기 없음, 점(.)과 파일에 못 쓰는 글자는 _로, 주식회사·농업회사법인·(주) 같은 법인 표기는 뺍니다. ZIP: <span className="mono">{plans.map(plan => plan.zipName).filter(Boolean).join(' · ')}</span> · 합계 약 {formatBytes(totalBytes)}{sizeProblem(totalBytes) && <b className="monthly-bad"> · {sizeProblem(totalBytes)}</b>}</p>
    </section>

    <section className="surface">
      <div className="section-head"><div><h2>메일</h2><p>받는 사람·문안은 저장해 두고 매달 씁니다. 회신 주소: {data.replyTo || '설정 없음'}{!pseudo && !data.sendReady && ' · 메일 발송 설정(Resend)이 아직 없습니다'}</p></div></div>
      <div className="form-grid">
        <EmailChips id="monthly-to" label="받는 사람" hint={`; , 또는 Enter로 여러 명(최대 ${MAX_RECIPIENTS}명)`} values={mail.to} disabled={!!busy} onChange={to => setMail(current => ({ ...current, to }))}/>
        <div>
          <EmailChips id="monthly-cc" label="참조(CC)" hint="; , 또는 Enter로 여러 명 · 아래 관리자를 눌러 바로 추가" values={mail.cc} disabled={!!busy} onChange={cc => setMail(current => ({ ...current, cc }))}/>
          {!!admins.length && <div className="monthly-admins"><small>관리자 참조:</small>
            {admins.map(admin => { const on = mail.cc.includes(admin.email); return <button key={admin.id} type="button" className={`toggle ${on ? 'on' : ''}`} aria-pressed={on} title={admin.email} disabled={!!busy} onClick={() => toggleAdmin(admin)}>{on ? '✓ ' : '+ '}{admin.name}</button>; })}
            <button type="button" className="text-button" disabled={!!busy} onClick={() => setMail(current => ({ ...current, cc: parseEmails([...current.cc, ...admins.map(admin => admin.email)].filter(email => !current.to.includes(email))) }))}>관리자 모두</button>
          </div>}
        </div>
        <label className="span-two">제목<input ref={subjectRef} value={mail.subject} onChange={event => { setMail({ ...mail, subject: event.target.value }); remember('subject')(event); }} onFocus={remember('subject')} onSelect={remember('subject')} onClick={remember('subject')}/></label>
        <label className="span-two">본문<textarea ref={bodyRef} rows={11} value={mail.body} onChange={event => { setMail({ ...mail, body: event.target.value }); remember('body')(event); }} onFocus={remember('body')} onSelect={remember('body')} onClick={remember('body')}/></label>
        <div className="span-two monthly-tokens">
          <small>칸 넣기(누르면 <b>{field === 'subject' ? '제목' : '본문'}</b>의 커서 자리에 들어갑니다):</small>
          {TEMPLATE_TOKENS.map(token => <button key={token} type="button" className="pill" title={`${TEMPLATE_HELP[token]} → ${vars[token] ?? ''}`} onMouseDown={event => event.preventDefault()} onClick={() => addToken(token)}>{`{{${token}}}`}</button>)}
          <button type="button" className="text-button" onClick={() => { if (window.confirm('제목·본문을 기본 문안으로 되돌릴까요? 지금 고친 내용은 사라집니다.')) setMail({ ...mail, subject: DEFAULT_TEMPLATE.subject, body: DEFAULT_TEMPLATE.body }); }}>기본 문안으로</button>
        </div>
        <details className="span-two monthly-legend">
          <summary>칸 설명과 지금 들어갈 값</summary>
          <table><tbody>{TEMPLATE_TOKENS.map(token => <tr key={token}><td className="mono">{`{{${token}}}`}</td><td>{TEMPLATE_HELP[token]}</td><td><b>{String(vars[token] ?? '')}</b></td></tr>)}</tbody></table>
        </details>
        <label>안 보냈을 때 알림(매달 며칠)<input type="number" min={1} max={28} value={mail.due_day} onChange={event => setMail({ ...mail, due_day: event.target.value === '' ? '' : Number(event.target.value) })}/></label>
      </div>
      {!!unknown.length && <div className="alert error">모르는 칸이 있어요: {unknown.map(token => `{{${token}}}`).join(' ')} — 미리보기에 빨갛게 보입니다. 지우고 위 칸 버튼으로 다시 넣어 주세요.</div>}
      {settings.problem && !unknown.length && <div className="alert error">{settings.problem}</div>}
      <div className="monthly-preview" aria-label="미리보기"><small>미리보기 · 파란 글자는 칸이 바뀐 값</small><b><Segments text={mail.subject} vars={vars}/></b><pre><Segments text={mail.body} vars={vars}/></pre>
        <small>받는 사람: {parseEmails(mail.to).join(', ') || '없음'}{mail.cc.length ? ` · 참조: ${parseEmails(mail.cc).join(', ')}` : ''}</small>
        <small>첨부: {plans.filter(plan => plan.files.length).map(plan => `${plan.zipName} (${plan.files.length}건)`).join(', ') || '없음'}</small></div>
      <div className="modal-actions">
        <button type="button" className="ghost-button" disabled={!!busy || !!settings.problem} onClick={saveMail}>{busy === 'save' ? '저장 중…' : '받는 사람·문안 저장'}</button>
        <button type="button" className="ghost-button" disabled={!!busy || (!counts.diagnosis && !counts.consulting)} onClick={() => downloadZips()}>{busy === 'zip' ? 'ZIP 만드는 중…' : '두 ZIP 내려받기'}</button>
        <button type="button" className="primary" disabled={!!busy || (!pseudo && !data.sendReady)} onClick={openConfirm}>{busy === 'send' ? '보내는 중…' : '메일 보내기'}</button>
      </div>
      {message && <p className="form-message" role="status">{message}{finishedIds.length > 0 && <> <button type="button" className="text-button" disabled={!!busy} onClick={undoFinished}>완료 되돌리기({finishedIds.length}곳)</button></>}</p>}
    </section>

    <section className="surface">
      <div className="section-head"><div><h2>보낸 기록</h2><p>최근 60건 · {sentFor(data.history, data.month).length ? `${monthLabel(data.month)} 보냄` : `${monthLabel(data.month)} 아직 안 보냄`}</p></div></div>
      <div className="table-wrap"><table className="view-table">
        <thead><tr><th scope="col">달</th><th scope="col">상태</th><th scope="col">받는 사람</th><th scope="col">기업진단</th><th scope="col">컨설팅</th><th scope="col">크기</th><th scope="col">보낸 사람</th><th scope="col">시각</th></tr></thead>
        <tbody>{data.history.map(row => <tr key={row.id}>
          <td><button type="button" className="text-button" onClick={() => load(row.month)}>{monthLabel(row.month)}</button></td>
          <td><Pill tone={STATUS[row.status]?.[0]}>{STATUS[row.status]?.[1] || row.status}{row.pseudo ? '(가상)' : ''}</Pill>{row.error_message && <small>{row.error_message}</small>}</td>
          <td>{(row.to_emails || []).join(', ')}{!!(row.cc_emails || []).length && <small>참조: {row.cc_emails.join(', ')}</small>}</td>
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
          <li>받는 사람({confirm.to.length}명): <b>{confirm.to.join(', ')}</b></li>
          {!!confirm.cc.length && <li>참조({confirm.cc.length}명): {confirm.cc.join(', ')}</li>}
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

'use client';
import { Fragment, useEffect, useRef, useState } from 'react';
import { apiRequest } from '../modules/api';
import { IMPORT_LIMITS, FIELD_LABELS, buildImportPreview, parseCsv, errorHint, errorRowsCsv, mappingLabel, editImportItem, normalizeName, normalizeBizNo } from '../modules/companyImport';
import { suggestIrRound, roundOptionLabel } from '../modules/irRoundSuggest';
import { formatDateTime } from '../modules/format';
import { SKIP_REASONS } from '../modules/weeklyUpload';

const md = day => day ? `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}` : '';
// 이번 주 업로드 상태 카드: 안 올렸으면 강조, 기업 목록에서 직접 등록했다면 '이번 주 건너뛰기'로 알림을 멈춘다.
function WeeklyUploadCard({ session, weekly, onWeekly }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  if (!weekly) return null;
  const period = `${md(weekly.week_start)}(토) ~ ${md(weekly.week_end)}(금)`;
  const tone = weekly.uploaded_at ? 'done' : weekly.skipped ? 'skipped' : 'pending';
  const act = async (path, init, done) => {
    setBusy(true); setMessage('');
    try { onWeekly(await apiRequest(session, path, init)); setOpen(false); setMessage(done); }
    catch (problem) { setMessage(problem.message); } finally { setBusy(false); }
  };
  const skip = () => {
    const text = reason.trim();
    if (!window.confirm(`이번 주(${period}) 엑셀 업로드를 건너뛸까요?\n${text ? '사유: ' + text + '\n' : ''}인트윈 관리자 전원에게 알림이 가고, 이번 주 미업로드 알림은 더 오지 않아요.`)) return;
    act('/weekly-upload/skip', { method: 'POST', body: { reason: text } }, '건너뛰기로 했어요. 관리자 전원에게 알렸어요.');
  };
  return <section className={`weekly-upload ${tone}`} aria-live="polite">
    <div className="weekly-upload-main">
      <span className="weekly-upload-tag">이번 주</span>
      <div>
        <strong>{tone === 'done' ? '이번 주 엑셀 업로드 완료' : tone === 'skipped' ? '이번 주는 업로드를 건너뛰어요' : '이번 주 엑셀을 아직 안 올렸어요'}</strong>
        <p>{period} · {tone === 'done' ? `${formatDateTime(weekly.uploaded_at)}에 올렸어요. 관리자 전원에게 완료 알림을 보냈어요.`
          : tone === 'skipped' ? `${weekly.skipped_by || '관리자'}님이 건너뛰기로 했어요${weekly.skip_reason ? ` · ${weekly.skip_reason}` : ''}.`
          : '아래에서 파일을 올려 주세요. 수·목·금에 올리지 않으면 인트윈 관리자 전원에게 알림이 가요.'}</p>
        {tone === 'pending' && weekly.manual_count > 0 && <p className="weekly-upload-hint">이번 주에 기업 목록에서 직접 등록한 경영체가 {weekly.manual_count}곳 있어요. 그걸로 대신했다면 건너뛰셔도 돼요.</p>}
      </div>
      <div className="weekly-upload-actions">
        {tone === 'pending' && !open && <button type="button" className="ghost-button" onClick={() => { setReason(weekly.manual_count > 0 ? SKIP_REASONS[0] : ''); setOpen(true); }}>이번 주는 건너뛰기</button>}
        {tone === 'skipped' && <button type="button" className="text-button" disabled={busy} onClick={() => act('/weekly-upload/skip', { method: 'DELETE' }, '건너뛰기를 취소했어요. 다시 업로드를 기다려요.')}>건너뛰기 취소</button>}
      </div>
    </div>
    {open && <div className="weekly-upload-skip">
      <p>이번 주는 엑셀 대신 다른 방법으로 처리했나요? 사유를 남기면 관리자 모두가 알 수 있어요.</p>
      <div className="weekly-upload-reasons">{SKIP_REASONS.map(item => <button type="button" key={item} aria-pressed={reason === item} onClick={() => setReason(item)}>{item}</button>)}</div>
      <input value={reason} maxLength={200} placeholder="사유 직접 입력 (선택)" onChange={event => setReason(event.target.value)} />
      <div className="weekly-upload-skip-actions"><button type="button" className="ghost-button" onClick={() => setOpen(false)}>그냥 올릴게요</button><button type="button" className="primary" disabled={busy} onClick={skip}>{busy ? '처리 중…' : '건너뛰고 알리기'}</button></div>
    </div>}
    {message && <p className="weekly-upload-msg" role="status">{message}</p>}
  </section>;
}

const EXAMPLE_ROWS = [
  { business_name: '[예시] 다온농식품', business_registration_number: '000-00-00001', founded_year: '2020', ir_direct: false, status: '배정 대기', intake_date: '1주차' },
  { business_name: '[예시] 새싹농업', business_registration_number: '000-00-00002', founded_year: '2018', ir_direct: true, status: '진단 대기', intake_date: '2주차' },
  { business_name: '[예시] 푸른들영농', business_registration_number: '000-00-00003', founded_year: '2022', ir_direct: false, status: '컨설팅 진행', intake_date: '3주차' },
];
const cellText = value => {
  if (value == null) return '';
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? '' : value.toISOString().slice(0, 10);
  if (typeof value === 'object') {
    if (Array.isArray(value.richText)) return value.richText.map(part => part.text).join('');
    if ('result' in value) return cellText(value.result);
    if ('text' in value) return cellText(value.text);
    return '';
  }
  return String(value);
};
async function readMatrix(file) {
  const buffer = await file.arrayBuffer();
  if (/\.csv$/i.test(file.name)) {
    let text;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(buffer); } catch { text = new TextDecoder('euc-kr').decode(buffer); }
    return parseCsv(text);
  }
  let parseBuffer = buffer;
  const signature = new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 8));
  const encryptedOle = signature.length === 8 && [0xd0,0xcf,0x11,0xe0,0xa1,0xb1,0x1a,0xe1].every((byte,index)=>signature[index]===byte);
  if (/\.xlsx$/i.test(file.name) && encryptedOle) {
    try {
      const module = await import('xlsx-populate/browser/xlsx-populate.min.js');
      const candidates = [module, module.default, module.XlsxPopulate, module.default?.XlsxPopulate, module.default?.default, window.XlsxPopulate];
      const XlsxPopulate = candidates.find(candidate => typeof candidate?.fromDataAsync === 'function');
      if (!XlsxPopulate) throw new Error('XLSX_DECRYPTOR_UNAVAILABLE');
      const decrypted = await XlsxPopulate.fromDataAsync(buffer, { password:'2026' });
      parseBuffer = await decrypted.outputAsync('arraybuffer');
    } catch {
      throw new Error('PASSWORD_DECRYPT_FAILED');
    }
  }
  const XLSX = await import('xlsx');
  const codepages = await import('xlsx/dist/cpexcel.full.mjs');
  XLSX.set_cptable(codepages);
  const workbook = XLSX.read(parseBuffer, { type:'array', password:encryptedOle && /\.xlsx$/i.test(file.name) ? undefined : '2026', cellDates:true, sheetRows:IMPORT_LIMITS.maxRows + 51 });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  if (!sheet) throw new Error('시트를 찾지 못했습니다.');
  return XLSX.utils.sheet_to_json(sheet, { header:1, raw:false, defval:'', blankrows:true })
    .slice(0, IMPORT_LIMITS.maxRows + 51)
    .map(row => row.slice(0,60).map(cellText));
}

const shortDay = date => date ? `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}` : '';
// 미리보기 한 행 고치기: 오류가 아니어도 눈으로 보고 고친 뒤 등록할 수 있게. 원본 엑셀은 바뀌지 않는다.
const EDIT_GROUPS = [
  ['기본', [['business_name', '경영체명', { required: true }], ['business_registration_number', '사업자번호', { placeholder: '000-00-00000', inputMode: 'numeric' }], ['ir_direct', '구분', { kind: 'category' }],
    ['intake_date', '접수일자', { placeholder: '2026-12-01' }], ['founded_year', '설립연도', { placeholder: '2019', inputMode: 'numeric' }], ['theme', '테마·분야']]],
  ['대표자', [['representative_name', '이름'], ['representative_phone', '연락처', { type: 'tel', placeholder: '010-0000-0000' }], ['representative_email', '메일', { type: 'email' }],
    ['representative_birth_year', '생년', { placeholder: '1980', inputMode: 'numeric' }], ['representative_gender', '성별', { kind: 'gender' }]]],
  ['담당자', [['contact_name', '이름·직책'], ['contact_phone', '연락처', { type: 'tel', placeholder: '010-0000-0000' }], ['contact_email', '메일', { type: 'email' }]]],
  ['주소·내용', [['address', '상세주소', { wide: true }], ['business_summary', '사업내용 (주요 제품 등)', { wide: true, area: true }],
    ['intween_notes', '유선상담 메모 (초기 사전 진단)', { wide: true, area: true }], ['notes', '비고·특이사항', { wide: true, area: true }]]],
];
const EDIT_KEYS = EDIT_GROUPS.flatMap(([, fields]) => fields.map(([key]) => key));
const ERROR_FIELD = [['경영체명', 'business_name'], ['사업자번호', 'business_registration_number'], ['구분', 'ir_direct'], ['생년', 'representative_birth_year'], ['사업연도', 'program_year']];
const errorKeys = errors => new Set(errors.flatMap(text => ERROR_FIELD.filter(([word]) => String(text).includes(word)).map(([, key]) => key)));
function RowEditor({ item, onSave, onCancel }) {
  const v = item.values;
  const initial = Object.fromEntries(EDIT_KEYS.map(key => [key, key === 'ir_direct' ? (v.ir_direct ? 'ir' : 'consulting') : String(v[key] ?? '')]));
  const [form, setForm] = useState(initial);
  const set = key => event => setForm(current => ({ ...current, [key]: event.target.value }));
  const bad = errorKeys(item.errors);
  const changed = EDIT_KEYS.filter(key => form[key] !== initial[key]);
  const submit = event => { event.preventDefault(); const patch = {}; for (const key of EDIT_KEYS) patch[key] = key === 'ir_direct' ? form[key] === 'ir' : form[key].trim(); onSave(patch); };
  const box = useRef(null);
  useEffect(() => { box.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }, [item.line]);
  return <section ref={box} className="import-edit-panel" aria-label={`${item.line}행 확인·수정`}>
    <form className="import-edit" onSubmit={submit}>
      <header className="import-edit-head">
        <div><b>{item.line}행 확인·수정</b><small>고친 값은 이번 등록에만 쓰여요. 원본 엑셀은 바뀌지 않아요.</small></div>
        {item.errors.length > 0 ? <span className="pill red">오류 {item.errors.length}</span> : <span className="pill green">정상</span>}
      </header>
      {item.errors.length > 0 && <ul className="import-edit-errors">{item.errors.map(text => <li key={text}>{text}{errorHint(text) && <small> → {errorHint(text)}</small>}</li>)}</ul>}
      {EDIT_GROUPS.map(([title, fields]) => <fieldset key={title} className="import-edit-group"><legend>{title}</legend>
        {fields.map(([key, label, opt = {}]) => {
          const cls = ['import-edit-field', opt.wide ? 'wide' : '', bad.has(key) ? 'bad' : '', form[key] !== initial[key] ? 'changed' : '', !form[key] && !bad.has(key) ? 'empty' : ''].filter(Boolean).join(' ');
          return <label key={key} className={cls}><span>{label}{opt.required && <i aria-hidden="true"> *</i>}{form[key] !== initial[key] && <em>수정됨</em>}</span>
            {opt.kind === 'category' ? <select value={form[key]} onChange={set(key)}><option value="consulting">컨설팅 (현장코칭)</option><option value="ir">IR 직행</option></select>
              : opt.kind === 'gender' ? <select value={form[key]} onChange={set(key)}><option value="">—</option><option>남</option><option>여</option></select>
              : opt.area ? <textarea rows={2} value={form[key]} onChange={set(key)} maxLength={4000} />
              : <input type={opt.type || 'text'} value={form[key]} onChange={set(key)} placeholder={opt.placeholder || ''} inputMode={opt.inputMode} autoFocus={bad.has(key) && [...bad][0] === key} />}
          </label>;
        })}</fieldset>)}
      <div className="import-edit-actions">
        <button className="primary">{changed.length ? `${changed.length}곳 고치고 다시 검사` : '다시 검사'}</button>
        <button type="button" className="ghost-button" onClick={onCancel}>닫기</button>
      </div>
    </form></section>;
}

// 붙여넣은 글 → 표. 탭이 있으면 엑셀 복사(TSV), 없으면 CSV로 본다. 따옴표 안의 줄바꿈·탭도 한 칸으로 읽는다.
function pasteMatrix(text) {
  const src = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const sep = src.includes('\t') ? '\t' : ',';
  const rows = []; let row = [], cell = '', quoted = false;
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (quoted) { if (ch === '"' && src[i + 1] === '"') { cell += '"'; i += 1; } else if (ch === '"') quoted = false; else cell += ch; continue; }
    if (ch === '"' && cell === '') quoted = true;
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(value => String(value).trim() !== ''));
}

// 미리보기 표의 한 칸: 그대로 글자를 고치고, 칸을 벗어나거나 Enter를 누르면 반영·다시 검사. Esc는 되돌리기.
function CellInput({ value, label, placeholder, bad, disabled, onCommit, type = 'text', inputMode, size, strong, small, wide }) {
  const original = value == null ? '' : String(value);
  const [text, setText] = useState(original);
  useEffect(() => { setText(original); }, [original]);
  const changed = text !== original;
  const commit = () => { if (changed) onCommit(text.trim()); };
  return <input className={'import-cell-input' + (bad ? ' bad' : '') + (changed ? ' dirty' : '') + (strong ? ' strong' : '') + (small ? ' small' : '') + (wide ? ' wide' : '') + (!original ? ' empty' : '')}
    type={type} inputMode={inputMode} size={size} aria-label={label} aria-invalid={bad || undefined} placeholder={placeholder} value={text} disabled={disabled} title={bad ? '이 칸을 고쳐 주세요' : '눌러서 바로 고칠 수 있어요'}
    onChange={event => setText(event.target.value)} onBlur={commit}
    onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); } else if (event.key === 'Escape') { setText(original); } }} />;
}

export default function ImportPanel({ session, companies, onDone, weekly = null, onWeekly = () => {} }) {
  const [state, setState] = useState({ phase: 'idle' }); // idle | reading | preview | importing | done
  const [error, setError] = useState('');
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [result, setResult] = useState(null);
  const [history, setHistory] = useState([]);
  const [historyError, setHistoryError] = useState('');
  const lock = useRef(false);
  const [editing, setEditing] = useState(null); // 고치는 중인 행 번호
  const [rounds, setRounds] = useState([]); // IR 일정(회차 추천용)
  const [dragOver, setDragOver] = useState(false), [pasteText, setPasteText] = useState('');
  const [undoAsk, setUndoAsk] = useState(null), [undoBusy, setUndoBusy] = useState(false);
  const [roundPick, setRoundPick] = useState({}); // { 행 번호: 회차 번호 | '' }
  const pendingRounds = useRef([]); // 등록 뒤 회차를 연결할 경영체 [{ name, biz, round }]
  const [roundNote, setRoundNote] = useState('');
  useEffect(() => { let active=true; apiRequest(session, '/companies/import-history').then(rows => { if(active)setHistory(rows||[]); }).catch(() => { if(active)setHistoryError('최근 등록 이력을 불러오지 못했습니다.'); }); return () => { active=false; }; }, [session]);

  useEffect(() => { let active = true; apiRequest(session, '/ir-events').then(rows => { if (active) setRounds(Array.isArray(rows) ? rows : []); }).catch(() => {}); return () => { active = false; }; }, [session]);
  const suggestion = suggestIrRound(rounds, companies);
  // 등록이 끝나 목록이 새로 오면, 고른 IR 회차를 새 경영체에 연결한다.
  useEffect(() => {
    const pending = pendingRounds.current;
    if (!pending.length) return;
    const work = [];
    for (const want of pending) {
      const found = companies.find(company => (want.biz && normalizeBizNo(company.business_registration_number) === want.biz) || normalizeName(company.business_name) === want.name);
      if (found && !found.ir_round) work.push({ company: found, round: want.round });
    }
    if (!work.length) return;
    pendingRounds.current = [];
    (async () => {
      let done = 0;
      for (const { company, round } of work) { try { await apiRequest(session, '/companies/' + company.id, { method: 'PATCH', body: { ir_round: round } }); done += 1; } catch { /* 하나 실패해도 나머지는 계속 */ } }
      setRoundNote(done === work.length ? `IR 직행 ${done}곳을 고른 회차에 넣었어요.` : `IR 직행 ${work.length}곳 중 ${done}곳만 회차에 넣었어요. 나머지는 기업 상세에서 회차를 골라 주세요.`);
      try { await onDone?.(); } catch { /* best effort */ }
    })();
  }, [companies, session, onDone]);

  // 표 칸에서 바로 고치기: 바뀐 값만 반영하고 바로 다시 검사한다(편집 패널은 그대로 둔다).
  function editCell(line, key, value) {
    setState(current => {
      const item = current.items?.find(entry => entry.line === line);
      if (!item || (item.values[key] ?? '') === value) return current;
      return editImportItem(current, line, { ...item.values, [key]: value }, companies);
    });
  }
  function saveEdit(line, patch) {
    setState(current => editImportItem(current, line, patch, companies));
    setEditing(null);
  }
  const pickFor = item => (item.line in roundPick ? roundPick[item.line] : suggestion.recommended?.round ?? '');

  function downloadTemplate() {
    const csv = '\uFEFF기업명,사업자등록번호,설립연도,테마,사업연도,발표일정,접수주차,상태,구분\r\n';
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url; link.download = '농금원_경영체_업로드_빈양식.csv';
    document.body.appendChild(link); link.click(); link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function downloadErrors() {
    const url = URL.createObjectURL(new Blob([errorRowsCsv(state.items)], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url; link.download = '업로드_오류행.csv';
    document.body.appendChild(link); link.click(); link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function choose(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) await readFile(file);
  }
  // 엑셀에서 복사한 내용(탭으로 나뉜 표) 또는 CSV 글을 읽는다.
  function readPaste(text) {
    setError(''); setResult(null);
    const matrix = pasteMatrix(text);
    if (matrix.length < 2) { setError('머리글 줄과 내용 줄을 함께 복사해 붙여 넣어 주세요.'); return; }
    const preview = buildImportPreview(matrix, companies);
    if (preview.error) { setError(preview.error); setState(preview.mapped ? { phase: 'idle', mapped: preview.mapped, ignored: preview.ignored } : { phase: 'idle' }); return; }
    setEditing(null); setRoundPick({}); setRoundNote(''); setPasteText('');
    setState({ phase: 'preview', name: '붙여넣기 ' + new Date().toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }), ...preview });
  }
  async function readFile(file) {
    setError(''); setResult(null);
    if (!/\.(xlsx|xls|csv)$/i.test(file.name)) { setError('.xls, .xlsx 또는 .csv 파일만 올릴 수 있습니다.'); return; }
    if (file.size > IMPORT_LIMITS.maxFileBytes) { setError('파일이 너무 큽니다. 5MB 이하로 줄여 주세요.'); return; }
    setState({ phase: 'reading', name: file.name });
    try {
      const preview = buildImportPreview(await readMatrix(file), companies);
      if (preview.error) { setError(preview.error); setState(preview.mapped ? { phase: 'idle', mapped: preview.mapped, ignored: preview.ignored } : { phase: 'idle' }); return; }
      setEditing(null); setRoundPick({}); setRoundNote('');
      setState({ phase: 'preview', name: file.name, ...preview });
    } catch (problem) {
      const detail=String(problem?.message||'').toLowerCase();
      setError(detail.includes('password_decrypt_failed') ? '암호 2026으로 파일을 열지 못했습니다. 암호가 바뀌었거나 지원하지 않는 Excel 암호화 형식일 수 있습니다. Excel에서 열리는지 확인한 뒤, 계속 실패하면 보호를 해제하고 XLSX 또는 CSV로 저장해 주세요.' : /password|encrypt|decrypt|encryption|cfb|unsupported/.test(detail) ? '파일 암호를 확인할 수 없습니다. Excel에서 암호를 입력해 열고 보호를 해제한 뒤 XLSX 또는 CSV로 다시 저장해 주세요.' : '파일을 읽지 못했습니다. 파일 형식과 첫 번째 시트의 머리글을 확인해 주세요.');
      setState({ phase: 'idle' });
    }
  }

  async function run() {
    if (lock.current || state.phase !== 'preview') return;
    const rows = state.items.map(item => item.status === 'error' ? { _invalid: true } : item.values);
    pendingRounds.current = state.items.filter(item => item.status === 'new' && item.values.ir_direct && pickFor(item))
      .map(item => ({ name: normalizeName(item.values.business_name), biz: normalizeBizNo(item.values.business_registration_number), round: Number(pickFor(item)) }));
    const batchId = crypto.randomUUID();
    if (!rows.length) return;
    lock.current = true; setError(''); setProgress({ done: 0, total: rows.length }); setState(prev => ({ ...prev, phase: 'importing' }));
    const total = { received: 0, inserted: 0, skipped_duplicate: 0, invalid: 0 };
    try {
      for (let i = 0; i < rows.length; i += IMPORT_LIMITS.batchRows) {
        const batch = rows.slice(i, i + IMPORT_LIMITS.batchRows);
        const counts = await apiRequest(session, '/companies/import', { method: 'POST', body: { rows: batch, filename: state.name, batch_id: batchId, received_count: rows.length } });
        for (const key of Object.keys(total)) total[key] += Number(counts?.[key] || 0);
        setProgress({ done: Math.min(rows.length, i + batch.length), total: rows.length });
      }
      setResult(total); setState({ phase: 'done' });
    } catch (problem) { setError(`${problem.message} (이미 처리된 ${total.inserted.toLocaleString()}건은 등록되었습니다. 목록을 새로고침해 확인하세요.)`); setState({ phase: 'idle' }); }
    finally { lock.current = false; try { await onDone?.(); } catch { /* list refresh is best effort */ } try { setHistory(await apiRequest(session, '/companies/import-history')||[]); setHistoryError(''); } catch { setHistoryError('최근 등록 이력을 새로고침하지 못했습니다.'); } }
  }

  const busy = state.phase === 'reading' || state.phase === 'importing';
  const preview = state.phase === 'preview' || state.phase === 'importing';
  const [showRows, setShowRows] = useState(20);
  const shown = preview ? state.items.slice(0, showRows) : [];
  return <><WeeklyUploadCard session={session} weekly={weekly} onWeekly={onWeekly} /><section className="surface import-card" aria-busy={busy}>
    <header className="imp-hero">
      <div><p className="imp-eyebrow">경영체 일괄 등록</p><h2>엑셀 업로드</h2><p className="imp-sub">파일을 올리거나 엑셀에서 복사해 붙여 넣으면, 등록 전에 표에서 바로 확인·수정할 수 있어요.</p></div>
      <ol className="imp-steps" aria-label="진행 단계">{[['1', '불러오기'], ['2', '확인·수정'], ['3', '등록']].map(([no, label], index) => { const step = state.phase === 'done' ? 3 : preview ? 2 : 1; return <li key={no} className={index + 1 < step ? 'done' : index + 1 === step ? 'now' : ''}><b>{no}</b>{label}</li>; })}</ol>
    </header>
    {!preview && <div className="imp-inputs">
      <label className={'imp-drop' + (dragOver ? ' over' : '') + (busy ? ' busy' : '')} onDragOver={event => { event.preventDefault(); setDragOver(true); }} onDragLeave={() => setDragOver(false)} onDrop={event => { event.preventDefault(); setDragOver(false); const file = event.dataTransfer?.files?.[0]; if (file) readFile(file); }}>
        <input type="file" accept=".xls,.xlsx,.csv" onChange={choose} disabled={busy} aria-label="엑셀 파일 선택"/>
        <span className="imp-drop-icon" aria-hidden="true">⇪</span>
        <strong>파일을 끌어다 놓거나 눌러서 고르기</strong>
        <small>.xlsx · .xls · .csv · 최대 {IMPORT_LIMITS.maxRows}행 · 5MB · 암호 2026 자동 해제</small>
      </label>
      <div className="imp-paste">
        <strong>엑셀에서 복사해 붙여 넣기</strong>
        <small>머리글 줄(경영체명·사업자번호 등)까지 같이 복사해 주세요.</small>
        <textarea rows={5} value={pasteText} disabled={busy} onChange={event => setPasteText(event.target.value)} onPaste={event => { const text = event.clipboardData?.getData('text/plain'); if (text) { event.preventDefault(); setPasteText(text); readPaste(text); } }} placeholder={'여기에 붙여 넣으면 바로 읽어요 (Ctrl+V)\n예) 경영체명\t사업자번호\t컨설팅구분 …'} aria-label="엑셀에서 복사한 내용"/>
        <div className="imp-paste-actions"><button type="button" className="primary small" disabled={busy || !pasteText.trim()} onClick={() => readPaste(pasteText)}>붙여 넣은 내용 읽기</button>{pasteText && <button type="button" className="text-button" onClick={() => setPasteText('')}>지우기</button>}</div>
      </div>
    </div>}
    {!preview && <details className="imp-guide">
      <summary>양식 안내 · 예시 보기</summary>
      <div className="imp-guide-body">
        <p>첫 번째 시트를 읽고, 머리글 줄은 자동으로 찾아요. 실제 경영체목록 양식(구분·컨설팅구분·접수일자·사업자번호·경영체명·대표자 연락처…)을 그대로 올려도 됩니다. 컨설팅구분은 <b>컨설팅 · 현장코칭 · IR 직행</b> 중 하나(띄어쓰기 상관없음)예요.</p>
        <p className="fine-print">관리자 전용이에요. 대표자·담당자·주소·특이사항은 접근 제어가 적용된 영역에 저장하고, 주민등록번호·계좌번호는 가져오지 않아요. 파일과 암호는 서버로 보내지 않고 브라우저에서 읽어요.</p>
        <div className="table-wrap"><table className="import-table sample-import-table"><caption className="sr-only">등록되지 않는 가상 예시 데이터</caption><thead><tr><th>기업명</th><th>사업자번호</th><th>설립연도</th><th>구분</th><th>상태</th><th>접수주차</th></tr></thead><tbody>{EXAMPLE_ROWS.map(row => <tr key={row.business_name}><td><b>{row.business_name}</b></td><td>{row.business_registration_number}</td><td>{row.founded_year}</td><td>{row.ir_direct ? 'IR 직행' : '컨설팅'}</td><td>{row.status}</td><td>{row.intake_date}</td></tr>)}</tbody></table></div>
        <button type="button" className="ghost-button small" onClick={downloadTemplate}>빈 CSV 양식 내려받기</button>
      </div>
    </details>}
    {preview && <div className="imp-file-bar"><span className="imp-file-name">{state.name}</span><button type="button" className="text-button" disabled={busy} onClick={() => { setState({ phase: 'idle' }); setEditing(null); }}>다른 파일로 바꾸기</button></div>}
    {state.phase === 'reading' && <div className="progress-box" role="status"><progress aria-label="파일 읽는 중"/><span>{state.name} 읽는 중…</span></div>}
    {error && <div className="alert error" role="alert">{error}</div>}
    {error && state.mapped && <p className="fine-print">인식한 열: {state.mapped.map(mappingLabel).join(', ') || '없음'}</p>}
    {preview && <>
      <div className="imp-stats" role="status">
        <div><span>전체</span><b>{state.counts.total}</b></div>
        <div className="ok"><span>등록할 신규</span><b>{state.counts.new}</b></div>
        <div className="warn" title="이미 등록된 경영체(재도전이면 연도 확인)"><span>이미 등록 · 건너뜀</span><b>{state.counts.duplicate}</b></div>
        <div className={state.counts.error ? 'bad' : ''}><span>고칠 것</span><b>{state.counts.error}</b></div>
        <div><span>IR 직행</span><b>{state.items.filter(item => item.values.ir_direct && item.status !== 'error').length}</b></div>
      </div>
      <details className="imp-columns"><summary>읽은 열 {state.mapped.length}개{state.ignored.length ? ` · 쓰지 않은 열 ${state.ignored.length}개` : ''}</summary><p className="fine-print">읽은 열: {state.mapped.map(mappingLabel).join(' · ')}</p>{state.ignored.length > 0 && <p className="fine-print">쓰지 않은 열: {state.ignored.map(item => `${item.label}(${item.reason})`).join(' · ')}</p>}</details>
      <p className="import-review-hint"><b>표의 칸을 눌러 바로 고칠 수 있어요.</b> 칸을 벗어나거나 Enter를 누르면 다시 검사하고, Esc는 되돌려요. <span className="import-missing">빨간 칸</span>은 고쳐야 하는 값, 점선 칸은 비어 있는 값이에요. 담당자·이메일·사업내용 같은 나머지 항목은 <b>[확인·수정]</b>에서 고쳐요.</p>
      <div className="table-wrap"><table className="import-table import-review-table"><caption className="sr-only">가져오기 미리보기</caption><thead><tr><th>행</th><th>결과</th><th>기업명</th><th>사업자번호</th><th>구분</th><th>대표자 · 연락처</th><th>주소</th><th>IR 회차</th><th aria-label="확인·수정" /></tr></thead><tbody>{shown.map(item => <Fragment key={item.line}><tr className={item.status} aria-current={editing === item.line ? "true" : undefined}><td>{item.line}</td><td>{item.status === 'new' ? (item.edited ? '신규 · 고침' : '신규') : item.status === 'duplicate' ? (typeof item.duplicateOf === 'number' ? `${item.duplicateOf}행과 겹침 · 건너뜀` : '이미 등록됨 · 건너뜀') : item.errors.join(', ')}{item.warnings?.length ? <small className="import-warn">{item.warnings.join(' · ')}</small> : null}</td>{(() => { const bad = errorKeys(item.errors), lock = state.phase === 'importing', cell = (key, label, extra = {}) => <CellInput key={key + item.line} value={item.values[key]} label={`${item.line}행 ${label}`} placeholder={label + ' 없음'} bad={bad.has(key)} disabled={lock} onCommit={value => editCell(item.line, key, value)} {...extra} />; return <>
          <td>{cell('business_name', '기업명', { strong: true })}</td>
          <td>{cell('business_registration_number', '사업자번호', { inputMode: 'numeric', size: 13 })}</td>
          <td><select className={'import-cell-select' + (bad.has('ir_direct') ? ' bad' : '')} aria-label={`${item.line}행 구분`} disabled={lock} value={item.values.ir_direct ? 'ir' : 'consulting'} onChange={event => editCell(item.line, 'ir_direct', event.target.value === 'ir')}><option value="consulting">컨설팅</option><option value="ir">IR 직행</option></select></td>
          <td className="import-cell-person">{cell('representative_name', '대표자')}{cell('representative_phone', '대표 연락처', { type: 'tel', small: true })}</td>
          <td className="import-cell-address">{cell('address', '주소', { wide: true })}</td></>; })()}
        <td>{item.values.ir_direct && item.status !== 'duplicate' ? (suggestion.options.length ? <div className="import-round"><select aria-label={`${item.values.business_name || item.line + '행'} IR 회차`} value={pickFor(item)} disabled={state.phase === 'importing'} onChange={event => setRoundPick(current => ({ ...current, [item.line]: event.target.value === '' ? '' : Number(event.target.value) }))}>
            <option value="">나중에 정하기</option>{suggestion.options.map(option => <option key={option.round} value={option.round}>{roundOptionLabel(option)}{option.round === suggestion.recommended?.round ? ' (추천)' : ''}</option>)}</select>
            <small>가장 빠른 회차: {suggestion.earliest.round}차 {shortDay(suggestion.earliest.date)}</small></div> : <small className="fine-print">잡힌 회차 없음</small>) : <span className="muted">—</span>}</td>
        <td>{state.phase !== 'importing' && <button type="button" className={item.status === 'error' ? 'primary small' : 'ghost-button small'} aria-expanded={editing === item.line} onClick={() => setEditing(editing === item.line ? null : item.line)}>{editing === item.line ? '닫기' : item.status === 'error' ? '고치기' : '확인·수정'}</button>}</td></tr>
        </Fragment>)}</tbody></table></div>
      {editing != null && (() => { const item = state.items.find(entry => entry.line === editing); return item ? <RowEditor key={item.line} item={item} onSave={patch => saveEdit(item.line, patch)} onCancel={() => setEditing(null)} /> : null; })()}
      {state.items.length > showRows && <button type="button" className="ghost-button import-more" onClick={() => setShowRows(count => count + 50)}>{state.items.length - showRows}행 더 보기</button>}
      {state.items.some(item => item.values.ir_direct && item.status === 'new') && <p className="fine-print import-round-hint">IR 직행 회차 추천: {suggestion.recommended ? <><b>{suggestion.recommended.round}차 ({shortDay(suggestion.recommended.date)} 발표)</b> · {suggestion.reason}</> : suggestion.reason} 등록하면 고른 회차에 바로 넣어요.</p>}
      {state.phase === 'importing' && <div className="progress-box" role="status"><progress max={progress.total || 1} value={progress.done} aria-label="가져오기 진행률"/><span>등록 중 · {progress.done.toLocaleString()} / {progress.total.toLocaleString()}건 ({IMPORT_LIMITS.batchRows}건씩 전송)</span></div>}
      {state.counts.error > 0 && <section className="import-errors" aria-labelledby="import-errors-title">
        <div className="section-head"><div><h3 id="import-errors-title">오류 행 {state.counts.error}건 (등록되지 않아요)</h3><p>표의 빨간 칸을 눌러 바로 고치세요(칸을 벗어나면 다시 검사). 더 많은 항목은 [고치기]. 고치지 않은 오류 행은 등록되지 않아요.</p></div><button type="button" className="ghost-button" onClick={downloadErrors}>오류 행 CSV 내려받기</button></div>
        <ul className="error-list">{state.items.filter(item => item.status === 'error').slice(0, 30).map(item => <li key={item.line}><b>{item.line}행 · {item.values.business_name || '(경영체명 없음)'}</b><span>{item.errors.join(', ')}</span>{item.errors.map(errorHint).filter(Boolean)[0] && <small>→ {item.errors.map(errorHint).filter(Boolean)[0]}</small>}</li>)}</ul>
        {state.counts.error > 30 && <p className="fine-print">앞 30건만 표시해요. 전체는 CSV로 받을 수 있어요.</p>}
      </section>}
      <div className="import-actions"><button className="primary" onClick={run} disabled={busy || !state.counts.new}>{state.phase === 'importing' ? '등록 중…' : `정상 ${state.counts.new}건 등록`}</button><button type="button" className="ghost-button" onClick={() => setState({ phase: 'idle' })} disabled={busy}>취소</button></div>
    </>}
    {roundNote && <div className="alert info" role="status">{roundNote}</div>}
    {state.phase === 'done' && result && <div className="alert info" role="status">완료: 접수 {result.received}건 · 등록 <b>{result.inserted}</b>건 · 중복 건너뜀 {result.skipped_duplicate}건 · 오류 {result.invalid}건. 중복·오류 행은 위 미리보기에서 확인하세요.</div>}
    <section className="import-history" aria-labelledby="import-history-title"><div className="section-head"><div><h3 id="import-history-title">최근 등록 이력</h3><p>경영체가 등록된 시각과 작업 계정을 기록합니다.</p></div></div>{historyError && <p className="fine-print" role="status">{historyError}</p>}{history.length ? <div className="table-wrap"><table className="import-table"><caption className="sr-only">최근 업로드 이력과 되돌리기</caption><thead><tr><th>파일</th><th>작업자·시각</th><th>결과</th><th>작업</th></tr></thead><tbody>{history.map(item=><tr key={item.id}><td>{item.source_filename || '파일명 없음'}</td><td><b>{item.uploaded_by}</b><small><time dateTime={item.created_at}>{formatDateTime(item.created_at)}</time></small></td><td>등록 {item.inserted_count} · 중복 {item.duplicate_count} · 오류 {item.invalid_count}</td><td>{item.undone_at ? <span className="pill">되돌림 완료</span> : item.inserted_count > 0 ? (undoAsk === item.id ? <span className="undo-confirm"><small>{item.source_filename||'이 업로드'}에서 추가된 {item.inserted_count}개 경영체를 되돌릴까요? 수정했거나 회차가 연결된 데이터는 안전을 위해 취소되지 않습니다.</small><button type="button" className="primary danger-button" disabled={undoBusy} onClick={async event => { event.preventDefault(); event.stopPropagation(); setUndoBusy(true); setError(''); try { await apiRequest(session, '/companies/import-undo', { method: 'POST', body: { batch_id: item.id } }); setHistory(await apiRequest(session, '/companies/import-history') || []); setUndoAsk(null); await onDone?.(); setRoundNote('업로드를 되돌렸어요.'); } catch (problem) { setError(problem.message); } finally { setUndoBusy(false); } }}>{undoBusy ? '되돌리는 중…' : '되돌리기 확인'}</button><button type="button" className="ghost-button small" disabled={undoBusy} onClick={event => { event.preventDefault(); event.stopPropagation(); setUndoAsk(null); }}>그만두기</button></span> : <button type="button" className="ghost-button danger-button" disabled={busy} onClick={event => { event.preventDefault(); event.stopPropagation(); setUndoAsk(item.id); }}>업로드 취소</button>) : <span>등록 없음</span>}</td></tr>)}</tbody></table></div>:!historyError&&<p className="fine-print">업로드 이력을 불러왔습니다. 새 배치부터 파일 단위로 기록됩니다.</p>}</section>
  </section></>;
}

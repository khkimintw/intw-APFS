'use client';
// 모든 내려받기 전에 한 번 보는 미리보기 창. modules/exportXlsx.js의 downloadBlob이 이 창을 연다.
// 엑셀(시트 탭·표, 관리일지는 월별 건수 요약), PDF, 이미지, ZIP(들어 있는 파일), PPTX(슬라이드 썸네일), CSV·텍스트.
import { useEffect, useMemo, useState } from 'react';
import { PREVIEW_EVENT, saveBlob } from '../../modules/exportXlsx';
import './downloadPreview.css';

const kindOf = name => {
  const ext = String(name || '').toLowerCase().split('.').pop();
  if (['xlsx', 'xlsm', 'xls'].includes(ext)) return 'xlsx';
  if (ext === 'md') return 'markdown';
  if (['csv', 'txt', 'json'].includes(ext)) return 'text';
  if (ext === 'pdf') return 'pdf';
  if (['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext)) return 'image';
  if (ext === 'zip') return 'zip';
  if (ext === 'pptx') return 'pptx';
  if (ext === 'docx') return 'docx';
  return 'other';
};
const sizeText = bytes => (bytes >= 1048576 ? (bytes / 1048576).toFixed(1) + 'MB' : Math.max(1, Math.round(bytes / 1024)) + 'KB');
const MAX_ROWS = 300;
const MONTHS = Array.from({ length: 12 }, (_, i) => `${i + 1}월`);

// 관리일지: 실적요약은 엑셀 수식이라 미리보기에서는 같은 기준으로 직접 센다.
function logSummary(XLSX, workbook) {
  const sheet = name => workbook.Sheets[name] && XLSX.utils.sheet_to_json(workbook.Sheets[name], { header: 1, raw: false, defval: '' });
  const coaching = sheet('1. 현장코칭'), consulting = sheet('2. 맞춤형 컨설팅'), ir = sheet('3. 사업설명회(IR)_투자 전');
  if (!coaching || !consulting || !ir) return null;
  // 월 칸이 수식이라 비어 보이면(다시 저장한 파일) 옆 날짜 칸으로 월을 정한다 — 엑셀이 열 때 계산하는 값과 같다.
  const monthOf = (row, col, dateCol) => {
    const label = String(row[col] ?? '').trim();
    if (label) return label;
    const m = /(\d{4})[-/.](\d{1,2})[-/.]\d{1,2}/.exec(String(row[dateCol] ?? ''));
    return m ? `${Number(m[2])}월` : '';
  };
  const count = (rows, col, filter = () => true, dateCol = col + 1) => MONTHS.map(month => rows.slice(2).filter(row => monthOf(row, col, dateCol) === month && filter(row)).length);
  const visits = MONTHS.map((_, i) => [12, 15, 18, 21].reduce((sum, col) => sum + count(consulting, col)[i], 0));
  return [
    ['② 현장진단(건)', count(coaching, 1, undefined, 2)],
    ['③ 맞춤형 컨설팅(개사·1회차 기준)', count(consulting, 12)],
    ['③ 맞춤형 컨설팅(횟수)', visits],
    ['④ 사업설명회 투자 전(개사)', count(ir, 4, row => String(row[1]).includes('투자 전'), 5)],
  ];
}

function XlsxView({ blob }) {
  const [state, setState] = useState({ loading: true });
  const [tab, setTab] = useState(0);
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const XLSX = await import('xlsx');
        const workbook = XLSX.read(await blob.arrayBuffer(), { type: 'array', cellDates: false });
        const sheets = workbook.SheetNames.map(name => {
          const rows = XLSX.utils.sheet_to_json(workbook.Sheets[name], { header: 1, raw: false, defval: '', blankrows: false });
          const width = rows.reduce((max, row) => Math.max(max, row.length), 0);
          let last = rows.length; while (last > 0 && rows[last - 1].every(value => String(value).trim() === '')) last--;
          return { name, rows: rows.slice(0, last), width };
        });
        if (alive) setState({ sheets, summary: logSummary(XLSX, workbook) });
      } catch { if (alive) setState({ error: '이 파일은 미리 볼 수 없어요(암호가 걸려 있거나 손상됨). 그대로 내려받을 수는 있어요.' }); }
    })();
    return () => { alive = false; };
  }, [blob]);
  if (state.loading) return <p className="dp-loading">엑셀을 여는 중…</p>;
  if (state.error) return <p className="dp-empty">{state.error}</p>;
  const sheet = state.sheets[tab] || state.sheets[0];
  return <div className="dp-xlsx">
    {state.summary && <section className="dp-summary" aria-label="월별 실적 요약">
      <h4>월별 실적 (이 파일 기준으로 센 값 · 엑셀 실적요약과 같은 기준)</h4>
      <div className="dp-table-wrap"><table><thead><tr><th>구분</th>{MONTHS.map(m => <th key={m}>{m}</th>)}<th>합계</th></tr></thead>
        <tbody>{state.summary.map(([label, values]) => <tr key={label}><th>{label}</th>{values.map((v, i) => <td key={i} className={v ? 'on' : ''}>{v || ''}</td>)}<td className="sum">{values.reduce((a, b) => a + b, 0)}</td></tr>)}</tbody></table></div>
    </section>}
    <div className="dp-tabs" role="tablist">{state.sheets.map((item, i) => <button key={item.name} type="button" role="tab" aria-selected={i === tab} onClick={() => setTab(i)}>
      {item.name}<small>{Math.max(0, item.rows.length - 1)}</small></button>)}</div>
    <div className="dp-table-wrap dp-sheet"><table><tbody>
      {sheet.rows.slice(0, MAX_ROWS).map((row, r) => <tr key={r}><th className="dp-rownum">{r + 1}</th>
        {Array.from({ length: sheet.width }, (_, c) => <td key={c}>{row[c]}</td>)}</tr>)}
    </tbody></table></div>
    {sheet.rows.length > MAX_ROWS && <p className="dp-more">앞 {MAX_ROWS}행만 보여요 · 전체 {sheet.rows.length}행은 내려받아 확인하세요.</p>}
    {!sheet.rows.length && <p className="dp-empty">빈 시트예요.</p>}
  </div>;
}

function ZipView({ blob }) {
  const [files, setFiles] = useState(null);
  useEffect(() => {
    let alive = true;
    import('jszip').then(({ default: JSZip }) => JSZip.loadAsync(blob)).then(zip => {
      const list = Object.values(zip.files).filter(file => !file.dir).map(file => ({ name: file.name, size: file._data?.uncompressedSize || 0 }));
      if (alive) setFiles(list);
    }).catch(() => alive && setFiles([]));
    return () => { alive = false; };
  }, [blob]);
  if (!files) return <p className="dp-loading">압축 파일을 여는 중…</p>;
  return <div className="dp-zip"><p>파일 {files.length}개</p><ul>{files.map(file => <li key={file.name}><span>{file.name}</span><small>{file.size ? sizeText(file.size) : ''}</small></li>)}</ul></div>;
}

function TextView({ blob }) {
  const [text, setText] = useState('');
  useEffect(() => { blob.text().then(value => setText(value.slice(0, 20000))); }, [blob]);
  return <pre className="dp-text">{text}</pre>;
}

// 간단한 마크다운(제목·목록·굵게·인용) → 안전한 HTML. 글자는 먼저 이스케이프한다.
function markdownHtml(text) {
  const esc = value => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const inline = value => esc(value).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
  const out = []; let list = false;
  for (const raw of String(text).split('\n')) {
    const line = raw.replace(/\s+$/, '');
    const item = /^\s*[-*]\s+(.*)$/.exec(line);
    if (item) { if (!list) { out.push('<ul>'); list = true; } out.push(`<li${/^\s{2,}/.test(line) ? ' class="sub"' : ''}>${inline(item[1])}</li>`); continue; }
    if (list) { out.push('</ul>'); list = false; }
    const head = /^(#{1,4})\s+(.*)$/.exec(line);
    if (head) out.push(`<h${head[1].length + 1}>${inline(head[2])}</h${head[1].length + 1}>`);
    else if (/^>\s?/.test(line)) out.push(`<blockquote>${inline(line.replace(/^>\s?/, ''))}</blockquote>`);
    else if (line.trim()) out.push(`<p>${inline(line)}</p>`);
  }
  if (list) out.push('</ul>');
  return out.join('');
}
function MarkdownView({ blob }) {
  const [html, setHtml] = useState('');
  useEffect(() => { blob.text().then(value => setHtml(markdownHtml(value.slice(0, 60000)))); }, [blob]);
  return <article className="dp-doc" dangerouslySetInnerHTML={{ __html: html }} />;
}
// Word: 문단 글자만 뽑아 문서처럼 보여 준다.
function DocxView({ blob }) {
  const [paras, setParas] = useState(null);
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const { default: JSZip } = await import('jszip');
        const zip = await JSZip.loadAsync(await blob.arrayBuffer());
        const xml = await zip.file('word/document.xml')?.async('string') || '';
        const list = xml.split(/<\/w:p>/).map(part => part.replace(/<w:tab\/>/g, '\t').replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&').trim()).filter(Boolean);
        if (alive) setParas(list.slice(0, 800));
      } catch { if (alive) setParas([]); }
    })();
    return () => { alive = false; };
  }, [blob]);
  if (!paras) return <p className="dp-empty">문서를 읽는 중…</p>;
  if (!paras.length) return <p className="dp-empty">미리 볼 글자가 없어요. 그대로 내려받을 수 있어요.</p>;
  return <article className="dp-doc">{paras.map((text, index) => <p key={index}>{text}</p>)}</article>;
}

function UrlView({ blob, kind }) {
  const url = useMemo(() => URL.createObjectURL(blob), [blob]);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  return kind === 'pdf' ? <iframe className="dp-pdf" src={url} title="PDF 미리보기" /> : <img className="dp-image" src={url} alt="이미지 미리보기" />;
}

function PptxView({ blob }) {
  const [View, setView] = useState(null);
  useEffect(() => { import('./PptxPreview').then(module => setView(() => module.default)).catch(() => setView(() => null)); }, []);
  if (View === null) return <p className="dp-loading">슬라이드를 그리는 중…</p>;
  return View ? <View blob={blob} /> : <p className="dp-empty">슬라이드 미리보기를 불러오지 못했어요.</p>;
}

export default function DownloadPreviewHost() {
  const [item, setItem] = useState(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    window.__apfsPreviewHost = true;
    const open = event => setItem(event.detail);
    window.addEventListener(PREVIEW_EVENT, open);
    return () => { window.__apfsPreviewHost = false; window.removeEventListener(PREVIEW_EVENT, open); };
  }, []);
  useEffect(() => {
    if (!item) return undefined;
    const key = event => { if (event.key === 'Escape') setItem(null); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [item]);
  if (!item) return null;
  const view = item.previewBlob || item.blob, kind = item.previewKind || kindOf(item.filename);
  const save = () => { setSaving(true); try { saveBlob(item.blob, item.filename); } finally { setSaving(false); setItem(null); } };
  return <div className="dp-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setItem(null); }}>
    <section className="dp-dialog" role="dialog" aria-modal="true" aria-labelledby="dp-title">
      <header className="dp-head">
        <div><h3 id="dp-title">{item.filename}</h3><small>{sizeText(item.blob.size)} · 내려받기 전에 내용을 확인하세요</small></div>
        <div className="dp-actions"><button type="button" className="ghost-button" onClick={() => setItem(null)}>닫기</button>
          <button type="button" className="primary" disabled={saving} onClick={save} autoFocus>내려받기</button></div>
      </header>
      {item.note && <p className="dp-note">{item.note}</p>}
      <div className="dp-body">
        {kind === 'markdown' ? <MarkdownView blob={view} /> : kind === 'docx' ? <DocxView blob={view} /> : kind === 'xlsx' ? <XlsxView blob={view} /> : kind === 'zip' ? <ZipView blob={view} /> : kind === 'text' ? <TextView blob={view} />
          : kind === 'pdf' || kind === 'image' ? <UrlView blob={view} kind={kind} /> : kind === 'pptx' ? <PptxView blob={view} />
            : <p className="dp-empty">이 형식은 미리 볼 수 없어요. 그대로 내려받을 수 있어요.</p>}
      </div>
    </section>
  </div>;
}

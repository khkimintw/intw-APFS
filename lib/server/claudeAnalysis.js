// 사수래 AI 분석: OpenAI 키가 없을 때 Claude(관리자 화면에 저장한 Anthropic 키)로 같은 보고서를 만든다.
// 파일은 OpenAI 형식({type:'input_file', filename, file_data:'data:<mime>;base64,...'})으로 들어오므로 Claude 문서 블록으로 바꾼다.
import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import { DEFAULT_CLAUDE_MODEL } from '../../modules/apiKeys.js';

const TEXT_LIMIT = 400000; // 문서 하나에서 넘길 글자 수 상한(너무 큰 엑셀 등)

function decodeDataUrl(fileData) {
  const match = /^data:([^;]+);base64,(.*)$/s.exec(String(fileData || ''));
  if (!match) return null;
  return { mime: match[1], bytes: Buffer.from(match[2], 'base64'), base64: match[2] };
}
const xmlText = xml => String(xml).replace(/<\/(w:p|a:p)>/g, '\n').replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&').replace(/\n{3,}/g, '\n\n').trim();

async function officeText(ext, bytes) {
  if (['xlsx', 'xls', 'csv'].includes(ext)) {
    const book = XLSX.read(bytes, { type: 'buffer' });
    return book.SheetNames.map(name => `# ${name}\n` + XLSX.utils.sheet_to_csv(book.Sheets[name])).join('\n\n');
  }
  if (ext === 'docx') {
    const zip = await JSZip.loadAsync(bytes);
    return xmlText(await zip.file('word/document.xml')?.async('string') || '');
  }
  if (ext === 'pptx') {
    const zip = await JSZip.loadAsync(bytes);
    const slides = Object.keys(zip.files).filter(name => /^ppt\/slides\/slide\d+\.xml$/.test(name)).sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]));
    const parts = [];
    for (const [index, name] of slides.entries()) parts.push(`[슬라이드 ${index + 1}]\n` + xmlText(await zip.file(name).async('string')));
    return parts.join('\n\n');
  }
  return null;
}

/** OpenAI input_file 목록 → Claude content 블록 목록 */
export async function claudeDocumentBlocks(files) {
  const blocks = [];
  for (const part of files) {
    const decoded = decodeDataUrl(part?.file_data);
    if (!decoded) continue;
    const name = String(part.filename || '자료').slice(0, 200);
    const ext = name.split('.').pop().toLowerCase();
    if (ext === 'pdf' || decoded.mime === 'application/pdf') {
      blocks.push({ type: 'document', title: name, source: { type: 'base64', media_type: 'application/pdf', data: decoded.base64 } });
      continue;
    }
    let text = ['txt', 'md'].includes(ext) ? decoded.bytes.toString('utf8') : await officeText(ext, decoded.bytes).catch(() => null);
    if (text === null) throw Object.assign(new Error(`${name}: 이 형식(.${ext})은 Claude 분석에서 읽을 수 없어요. PDF로 바꿔서 올려 주세요.`), { code: 'AI_FILE_UNSUPPORTED' });
    text = text.slice(0, TEXT_LIMIT);
    if (!text.trim()) text = '(내용 없음)';
    blocks.push({ type: 'document', title: name, source: { type: 'text', media_type: 'text/plain', data: text } });
  }
  return blocks;
}

/** 응답 글에서 JSON 객체만 꺼낸다(코드 블록·앞뒤 설명 무시) */
export function extractJsonText(text) {
  const body = String(text || '').replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
  if (body.startsWith('{')) return body;
  const start = body.indexOf('{'), end = body.lastIndexOf('}');
  return start >= 0 && end > start ? body.slice(start, end + 1) : body;
}

/**
 * Claude로 분석. { output: JSON 글, model, status, ok, payload } 를 돌려준다.
 * 함수 실행 시간 한도 안에 끝나도록 effort는 low, 시간 제한은 호출하는 쪽과 같게.
 */
export async function runClaudeAnalysis({ apiKey, model, instruction, userText, files, timeoutMs = 52000, fetchImpl = fetch }) {
  const docs = await claudeDocumentBlocks(files);
  const useModel = String(model || DEFAULT_CLAUDE_MODEL).trim().slice(0, 80);
  const response = await fetchImpl('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    signal: AbortSignal.timeout(timeoutMs),
    body: JSON.stringify({
      model: useModel,
      max_tokens: 16000,
      output_config: { effort: 'low' },
      system: instruction + '\n반드시 JSON 객체 하나만 답하세요. 코드 블록이나 설명 문장을 붙이지 마세요.',
      messages: [{ role: 'user', content: [...docs, { type: 'text', text: userText + '\nJSON으로 답하세요.' }] }],
    }),
  });
  const payload = await response.json().catch(() => ({}));
  const text = (payload.content || []).filter(block => block.type === 'text').map(block => block.text).join('');
  return { ok: response.ok, status: response.status, payload, model: useModel, output: response.ok && payload.stop_reason !== 'refusal' ? extractJsonText(text) : '' };
}

import { companyIRDate, koreaDate } from './operationsDashboard';

export function isReviewEligible(company, now = new Date()) {
  if (!company || company.status === '포기') return false;
  if (company.ir_scheduled_at) return company.ir_confirmed && Date.parse(company.ir_scheduled_at) <= now.getTime();
  const day = companyIRDate(company, koreaDate(now));
  return Boolean(day && day < koreaDate(now));
}

export async function fillReviewTemplate(template, company, rows) {
  const {default: JSZip} = await import('jszip');
  const archive = await JSZip.loadAsync(template);
  const slides = Object.keys(archive.files).filter(path => /^ppt\/slides\/slide\d+\.xml$/.test(path));
  const values = { COMPANY: company };
  for (const [index, row] of rows.entries()) {
    for (const key of ['investor', 'score', 'followup', 'comment']) {
      values[key.toUpperCase() + '_' + (index + 1)] = row[key] || '미기재';
    }
  }
  const used = new Set();
  const ns = 'http://schemas.openxmlformats.org/drawingml/2006/main';
  for (const path of slides) {
    const xml = new DOMParser().parseFromString(await archive.file(path).async('string'), 'application/xml');
    if (xml.querySelector('parsererror')) throw new Error('PPT 템플릿의 슬라이드를 읽을 수 없습니다.');
    for (const paragraph of xml.getElementsByTagNameNS(ns, 'p')) {
      const runs = [...paragraph.getElementsByTagNameNS(ns, 't')];
      const starts = [];
      let combined = '';
      for (const run of runs) { starts.push(combined.length); combined += run.textContent; }
      const matches = [...combined.matchAll(/\{\{(COMPANY|(?:INVESTOR|SCORE|FOLLOWUP|COMMENT)_\d+)\}\}/g)];
      for (const match of matches.reverse()) {
        const [token, key] = match;
        const end = match.index + token.length;
        if (Object.hasOwn(values, key)) used.add(key);
        let inserted = false;
        for (const [index, run] of runs.entries()) {
          const from = Math.max(match.index - starts[index], 0);
          const to = Math.min(end - starts[index], run.textContent.length);
          if (to <= from) continue;
          run.textContent = run.textContent.slice(0, from) + (inserted ? '' : (values[key] || '')) + run.textContent.slice(to);
          inserted = true;
        }
      }
    }
    archive.file(path, new XMLSerializer().serializeToString(xml));
  }
  if (!slides.length || Object.keys(values).some(key => !used.has(key))) {
    throw new Error('PPTX에 기업명과 모든 투자사별 입력 칸을 지정해 주세요. 템플릿 설정을 확인하세요.');
  }
  return archive.generateAsync({type:'blob',mimeType:'application/vnd.openxmlformats-officedocument.presentationml.presentation'});
}

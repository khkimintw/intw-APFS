import { downloadBlob as sharedDownload } from './exportXlsx.js';
import { formatDateTime } from './format.js';
const REPORT_FONT = 'NanumGothic';
const WORD_FONT = { ascii: REPORT_FONT, hAnsi: REPORT_FONT, eastAsia: REPORT_FONT, cs: REPORT_FONT };
const TITLE = '사업계획서·IR 검토 보고서';
const GREEN = '2C6856';
const INK = '1C2836';

export function reportSections(report) {
  const list = key => (report[key] || []).map(item => typeof item === 'string' ? item : Object.values(item).join(' · '));
  const evidence = (report.metrics || []).map(item =>
    [item.name, '근거 · ' + (item.evidence || '확인된 근거 없음'), item.note].filter(Boolean).join('\n'));
  return [
    ['핵심 요약', [report.summary].filter(Boolean)],
    ['강점', list('strengths')], ['위험 요인', list('risks')],
    ['보완 제안', list('recommendations')], ['추가 확인 자료', list('missingEvidence')],
    ['평가 항목과 근거', evidence], ['검토 자료', list('sources')],
  ];
}

function dateLine(report) {
  return formatDateTime(report.created_at);
}

export function publicReport({model,overallScore,...report}) {
  return report;
}

export function reportMarkdown(report) {
  const escape = value => String(value ?? '').replace(/[\\`*_{}\[\]<>|]/g,'\\$&').trim();
  const lines = ['# '+TITLE,'','**'+escape(report.company_name)+'**','', '검토일 · '+dateLine(report),''];
  for (const [title, items] of reportSections(report)) {
    lines.push('## '+title,'');
    if (title==='핵심 요약') lines.push(items.map(escape).join('\n\n') || '확인된 내용 없음');
    else if(title==='평가 항목과 근거' && items.length){
      lines.push('| 평가 항목 | 근거 및 검토 메모 |','| --- | --- |');
      for(const text of items){
        const [label,...body]=text.split('\n');
        lines.push('| '+escape(label)+' | '+body.map(escape).join(' · ')+' |');
      }
    }
    else for (const text of items.length ? items : ['확인된 내용 없음']) {
      const [item,...details]=text.split('\n');
      lines.push('- '+(title==='평가 항목과 근거'?'**'+escape(item)+'**':escape(item)));
      details.forEach(detail=>lines.push('  - '+escape(detail)));
    }
    lines.push('');
  }
  if(report.disclaimer)lines.push('> '+escape(report.disclaimer),'');
  return lines.join('\n');
}

function downloadBlob(blob, filename, options) {
  sharedDownload(blob, filename, options);
}

async function loadReportFont() {
  const response = await fetch('/fonts/NanumGothic-Regular.ttf');
  if (!response.ok) throw new Error('보고서 글꼴을 불러오지 못했습니다.');
  return new Uint8Array(await response.arrayBuffer());
}

export async function downloadWordReport(report, filename) {
  const [{ Document, HeadingLevel, Packer, Paragraph, TextRun, Table, TableRow, TableCell, WidthType, VerticalAlign, HeightRule }, font] = await Promise.all([
    import('docx'), loadReportFont(),
  ]);
  const headingRun = (text, size) => new TextRun({ text, font: WORD_FONT, size, bold: false, color: GREEN });
  const coverText=(text,size,after)=>new Paragraph({spacing:{after},children:[new TextRun({text,font:WORD_FONT,size,color:'FFFFFF'})]});
  const children=[new Table({width:{size:100,type:WidthType.PERCENTAGE},rows:[new TableRow({
    height:{value:5000,rule:HeightRule.ATLEAST},cantSplit:true,
    children:[new TableCell({shading:{fill:'163F35'},verticalAlign:VerticalAlign.CENTER,margins:{top:400,bottom:400,left:410,right:410},
      children:[coverText('intween  |  투자 전 지원사업',23,650),coverText(report.company_name||'경영체',47,210),coverText(TITLE,37,550),coverText('검토일 · '+dateLine(report),23,140)]})],
  })]})];
  const cell=(text,{fill,bold,width}={})=>new TableCell({
    width:{size:width||75,type:WidthType.PERCENTAGE},
    ...(fill?{shading:{fill}}:{}),
    children:[new Paragraph({spacing:{before:60,after:60},children:[new TextRun({text,font:WORD_FONT,bold,color:INK})]})],
  });
  for (const [heading, paragraphs] of reportSections(report)) {
    if (heading) children.push(new Paragraph({ children: [headingRun(heading, 26)], heading: HeadingLevel.HEADING_1, keepNext:true, pageBreakBefore:heading==='핵심 요약' }));
    if(heading==='평가 항목과 근거'&&paragraphs.length){
      const head=new TableRow({tableHeader:true,children:[cell('평가 항목',{width:27,fill:'E7F2EC',bold:true}),cell('근거 및 검토 메모',{width:73,fill:'E7F2EC',bold:true})]});
      const rows=paragraphs.map((text,i)=>{
        const [label,...body]=text.split('\n');
        const fill=i%2?'F4F8F6':undefined;
        return new TableRow({cantSplit:true,children:[cell(label,{width:27,fill,bold:true}),cell(body.join(' · '),{width:73,fill})]});
      });
      children.push(new Table({width:{size:100,type:WidthType.PERCENTAGE},rows:[head,...rows]}));
      continue;
    }
    for (const text of paragraphs.length ? paragraphs : ['확인된 내용 없음']) {
      children.push(new Paragraph({
        children: text.split('\n').map((line, index) => new TextRun({ text: line, font: WORD_FONT, break: index ? 1 : 0 })),
      }));
    }
  }
  if(report.disclaimer)children.push(new Paragraph({ text:report.disclaimer, spacing:{before:250}, style:'Caption' }));
  const doc = new Document({
    title: TITLE,
    fonts: [{ name: REPORT_FONT, data: font }],
    styles: { default: { document: {
      run: { font: WORD_FONT, size: 22 },
      paragraph: { spacing: { after: 130, line: 300 } },
    } } },
    sections: [{ properties: { page: { size: { width: 11906, height: 16838 } } }, children }],
  });
  downloadBlob(await Packer.toBlob(doc), filename + '.docx', { previewBlob: new Blob([reportMarkdown(report)], { type: 'text/markdown' }), previewKind: 'markdown', note: 'Word 파일 내용을 미리 보여 드려요(글꼴·표 모양은 Word에서 조금 다를 수 있어요).' });
}

export async function downloadPdfReport(report, filename) {
  const [{ jsPDF }, bytes] = await Promise.all([
    import('jspdf'), loadReportFont(),
  ]);
  let binary = '';
  for (let index = 0; index < bytes.length; index += 8192) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 8192));
  }
  const pdf = new jsPDF({ unit: 'mm', format: 'a4', putOnlyUsedFonts: true });
  pdf.addFileToVFS('NanumGothic.ttf', btoa(binary));
  pdf.addFont('NanumGothic.ttf', REPORT_FONT, 'normal');
  pdf.setFont(REPORT_FONT);
  pdf.setProperties({ title: TITLE });
  let y = 22;
  function newPage() {
    pdf.addPage();
    y = 22;
  }
  function write(text, size, color, lineHeight, spacing) {
    pdf.setFontSize(size);
    pdf.setTextColor(color);
    for (const line of pdf.splitTextToSize(text, 174)) {
      if (y > 273) newPage();
      pdf.text(line, 18, y);
      y += lineHeight;
    }
    y += spacing;
  }
  function coverLine(text,x,top,size,width,color='#ffffff') {
    pdf.setFontSize(size);
    pdf.setTextColor(color);
    const lines=pdf.splitTextToSize(text,width).slice(0,5);
    lines.forEach((line,index)=>pdf.text(line,x,top+index*(size*.43)));
    return top+lines.length*(size*.43);
  }
  pdf.setFillColor('#163f35');
  pdf.rect(0,0,210,297,'F');
  pdf.setFillColor('#225746');
  pdf.rect(0,182,210,115,'F');
  pdf.setFillColor('#2c6856');
  pdf.rect(0,241,210,56,'F');
  coverLine('intween  |  투자 전 지원사업',21,25,11,168);
  const nextTitle=coverLine(report.company_name || '경영체',21,75,27,164);
  coverLine(TITLE,21,nextTitle+5,22,164);
  coverLine('검토일 · '+dateLine(report),21,208,11,164);
  coverLine('농금원 업무 플랫폼',21,278,10,164,'#d4e9df');
  newPage();
  write('검토 요약',18,'#1c2836',8,6);

  function table(items, leftTitle, rightTitle) {
    const leftX=20,rightX=70,leftW=46,rightW=120,lineHeight=4.7;
    function header() {
      pdf.setFillColor('#e6f1eb');
      pdf.rect(18,y-3,174,8,'F');
      pdf.setFontSize(9);
      pdf.setTextColor('#245a49');
      pdf.text(leftTitle,leftX,y+2);
      pdf.text(rightTitle,rightX,y+2);
      y+=10;
    }
    if(y>245)newPage();
    header();
    items.forEach(([label,detail],index)=>{
      pdf.setFontSize(9.5);
      const left=pdf.splitTextToSize(label,leftW),right=pdf.splitTextToSize(detail,rightW);
      let start=0;
      const count=Math.max(left.length,right.length);
      while(start<count){
        if(y>261){newPage();header();}
        const take=Math.min(count-start,Math.floor((271-y)/lineHeight));
        const height=take*lineHeight+3;
        if(index%2===0){pdf.setFillColor('#f4f8f6');pdf.rect(18,y-3,174,height,'F');}
        pdf.setFontSize(9.5);
        pdf.setTextColor('#245a49');
        left.slice(start,start+take).forEach((line,i)=>pdf.text(line,leftX,y+1+i*lineHeight));
        pdf.setTextColor('#273848');
        right.slice(start,start+take).forEach((line,i)=>pdf.text(line,rightX,y+1+i*lineHeight));
        y+=height;start+=take;
      }
    });
    y+=6;
  }
  for (const [heading, paragraphs] of reportSections(report)) {
    if(heading==='평가 항목과 근거' && paragraphs.length && y>160)newPage();
    if (y > 249) newPage();
    write(heading,13,'#2c6856',6,3);
    if(heading==='평가 항목과 근거' && paragraphs.length){
      table(paragraphs.map(text=>{const [label,...detail]=text.split('\n');return [label,detail.join(' · ')];}),'평가 항목','근거 및 검토 메모');
    }else if(['강점','위험 요인','보완 제안','추가 확인 자료'].includes(heading)&&paragraphs.length){
      table(paragraphs.map((text,index)=>[String(index+1),text]),'항목','확인 내용');
    }else{
      for(const text of paragraphs.length?paragraphs:['확인된 내용 없음'])write(text,10,'#263848',5,3);
      y+=4;
    }
  }
  if(report.disclaimer)write(report.disclaimer,8, '#536574',4.5,0);
  for (let page = 2; page <= pdf.getNumberOfPages(); page++) {
    pdf.setPage(page);
    pdf.setFontSize(9);
    pdf.setTextColor('#536574');
    pdf.text(page + ' / ' + pdf.getNumberOfPages(), 192, 285, { align: 'right' });
  }
  downloadBlob(pdf.output('blob'), filename + '.pdf');
}

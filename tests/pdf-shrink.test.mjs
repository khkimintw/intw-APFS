import test from 'node:test';
import assert from 'node:assert/strict';
import { shrinkPdf } from '../modules/pdfShrink.js';

// 사진 2장(하나는 마스크 딸림)과 마스크 1장이 든 작은 PDF를 만든다.
function makePdf() {
  const big = n => 'x'.repeat(n);
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << /XObject << /A 4 0 R /B 5 0 R >> >> /Contents 7 0 R >>',
    `<< /Type /XObject /Subtype /Image /Width 2000 /Height 1000 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length 90000 >>\nstream\n${big(90000)}\nendstream`,
    `<< /Type /XObject /Subtype /Image /Width 1500 /Height 1500 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /SMask 6 0 R /Length 80000 >>\nstream\n${big(80000)}\nendstream`,
    `<< /Type /XObject /Subtype /Image /Width 1500 /Height 1500 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /DCTDecode /Length 70000 >>\nstream\n${big(70000)}\nendstream`,
    '<< /Length 20 >>\nstream\nq 200 0 0 200 0 0 cm\nendstream',
  ];
  let body = '%PDF-1.4\n';
  const offsets = [];
  objs.forEach((obj, i) => { offsets.push(body.length); body += `${i + 1} 0 obj\n${obj}\nendobj\n`; });
  const xref = body.length;
  body += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offsets.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('');
  body += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(body);
}

test('PDF 사진만 줄이고 마스크는 그대로, 목차는 새로', async () => {
  const seen = [];
  const out = await shrinkPdf(makePdf(), async image => { seen.push(image); return { bytes: new Uint8Array(500), width: image.keepSize ? image.width : 160, height: image.keepSize ? image.height : 80 }; });
  assert.ok(out);
  assert.equal(out.images, 2);
  assert.deepEqual(seen.map(image => [image.width, image.keepSize]), [[2000, false], [1500, true]]);
  const text = new TextDecoder('latin1').decode(out.bytes);
  assert.match(text, /^%PDF-1\.5/);
  assert.match(text, /4 0 obj\n<< \/Type \/XObject \/Subtype \/Image \/Width 160 \/Height 80 [^]*?\/Length 500/);
  assert.match(text, /6 0 obj\n<<[^>]*\/DeviceGray[^>]*\/Length 70000/); // 마스크는 그대로
  const start = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(text)[1]);
  assert.match(text.slice(start), /^8 0 obj\n<< \/Type \/XRef \/Size 9/);
  assert.ok(out.bytes.length < 120000);
});

test('줄일 사진이 없거나 암호 PDF면 null', async () => {
  assert.equal(await shrinkPdf(makePdf(), async () => null), null);
  const locked = new TextEncoder().encode(new TextDecoder('latin1').decode(makePdf()).replace('/Root 1 0 R', '/Root 1 0 R /Encrypt 9 0 R'));
  assert.equal(await shrinkPdf(locked, async () => ({ bytes: new Uint8Array(10), width: 1, height: 1 })), null);
  assert.equal(await shrinkPdf(new TextEncoder().encode('not a pdf'), async () => null), null);
});

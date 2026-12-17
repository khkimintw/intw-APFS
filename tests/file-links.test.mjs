import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { hwpxText } from '../lib/server/hwpText.js';
import { driveDownload } from '../lib/server/driveFetch.js';

test('HWPX: 구역 순서대로 문단 글자를 뽑는다', async () => {
  const zip = new JSZip();
  zip.file('Contents/section1.xml', '<hs:sec><hp:p><hp:run><hp:t>둘째 구역</hp:t></hp:run></hp:p></hs:sec>');
  zip.file('Contents/section0.xml', '<hs:sec><hp:p><hp:run><hp:t>사업 개요 &amp; 시장</hp:t></hp:run></hp:p><hp:p><hp:run><hp:t>매출 계획</hp:t></hp:run></hp:p></hs:sec>');
  const text = await hwpxText(await zip.generateAsync({ type: 'nodebuffer' }));
  assert.equal(text, '사업 개요 & 시장\n매출 계획\n\n둘째 구역');
});

test('Drive 링크: 파일·문서·슬라이드·시트는 받을 주소로, 폴더는 거절, 구글 밖 주소는 null', () => {
  assert.match(driveDownload('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view?usp=sharing').download, /drive\.usercontent\.google\.com\/download\?id=1AbCdEfGhIjKlMnOp/);
  assert.equal(driveDownload('https://docs.google.com/document/d/1AbCdEfGhIjKlMnOp/edit').ext, 'pdf');
  assert.match(driveDownload('https://docs.google.com/presentation/d/1AbCdEfGhIjKlMnOp/edit').download, /export\/pdf$/);
  assert.equal(driveDownload('https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOp/edit').ext, 'xlsx');
  assert.ok(driveDownload('https://drive.google.com/open?id=1AbCdEfGhIjKlMnOp'));
  assert.throws(() => driveDownload('https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOp'), error => error.code === 'DRIVE_FOLDER');
  assert.equal(driveDownload('https://example.com/file/d/1AbCdEfGhIjKlMnOp'), null);
  assert.equal(driveDownload('http://drive.google.com/file/d/1AbCdEfGhIjKlMnOp'), null);
});

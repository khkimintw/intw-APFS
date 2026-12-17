// ASSIST 'IR 투자자 검토의견서' 인쇄 PDF를 AI 없이 읽는 파서 테스트. 모든 이름·기관·이메일은 지어낸 값이다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { decodeEntities, joinWrapped, parseEventMeta, parseAssistReview, sameCompanyName } from '../modules/reviewPdf.js';
import { extractPdfText } from '../lib/server/pdfText.js';
import { estimateTextLines, planSectionPages, sectionSizes } from '../modules/investorReview.js';

test('HTML entities from the ASSIST screen are decoded', () => {
  assert.equal(decodeEntities('벌꿀&middot;프로폴리스'), '벌꿀·프로폴리스');
  assert.equal(decodeEntities('&lsquo;당일 채밀&rsquo; &ldquo;A&rdquo;'), '‘당일 채밀’ “A”');
  assert.equal(decodeEntities('R&amp;D &lt;5%&gt; &#39;x&#39; &#x2F;'), 'R&D <5%> \'x\' /');
  assert.equal(decodeEntities('이중 &amp;middot; 인코딩'), '이중 · 인코딩');
  assert.equal(decodeEntities('모르는 &foo; 그대로'), '모르는 &foo; 그대로');
  assert.equal(decodeEntities('부수 ⾼ 글자'), '부수 高 글자');
  assert.equal(decodeEntities(null), '');
});

test('wrapped lines are re-joined without geometry (string heuristics)', () => {
  assert.equal(joinWrapped(['시장 규모가', '크고 성장성이', '있음.']), '시장 규모가 크고 성장성이 있음.');
  assert.equal(joinWrapped(['농식품유통플', '랫폼']), '농식품유통플랫폼');
  assert.equal(joinWrapped(['- 첫째 의견임.', '- 둘째 의견은', '이어짐']), '- 첫째 의견임.\n- 둘째 의견은 이어짐');
  assert.equal(joinWrapped(['B2B', 'channel']), 'B2B channel');
  assert.equal(joinWrapped(['마케팅&middot;', '영업']), '마케팅·영업');
  assert.equal(joinWrapped(['원료', '&middot;영업']), '원료·영업');
  assert.equal(joinWrapped(['수율(', '85%)이']), '수율(85%)이');
  assert.equal(joinWrapped(['', '첫 줄', '', '둘째 문단']), '첫 줄\n둘째 문단');
});

test('wrapped lines use the column edge when positions are known', () => {
  const size = 10, right = 100;
  // 줄 끝에 한 글자 이상 남았는데 끊김 → 띄어쓰기 자리
  assert.equal(joinWrapped([{ text: '가나다라', x2: 60, size }, { text: '마바', x2: 40, size }], { right }), '가나다라 마바');
  // 띄어쓰기 없는 꽉 찬 줄 → 칸보다 긴 한 어절이 중간에서 끊김
  assert.equal(joinWrapped([{ text: '가나다라마바사아자', x2: 98, size }, { text: '차카', x2: 40, size }], { right }), '가나다라마바사아자차카');
  // 꽉 찼어도 앞줄에 띄어쓰기가 있으면 띄어쓰기 자리
  assert.equal(joinWrapped([{ text: '가나 다라마바사', x2: 98, size }, { text: '아자', x2: 40, size }], { right }), '가나 다라마바사 아자');
  // 끊긴 어절의 뒷부분 줄이 또 끊기면 띄어쓰기로 본다
  assert.equal(joinWrapped([{ text: '가나다라마바사아자', x2: 98, size }, { text: '&middot;영업', x2: 97, size }, { text: '인력', x2: 30, size }], { right }), '가나다라마바사아자·영업 인력');
});

test('keep-all opinion cells: every wrapped line break is a word boundary', () => {
  const size = 10, right = 60;
  // 칸보다 긴 어절이 옆 칸까지 넘쳐 그려져도(x2 > right) 다음 줄과는 띄어 쓴다
  assert.equal(joinWrapped([{ text: '기능식품과', x2: 75, size }, { text: '경쟁하는', x2: 50, size }, { text: '시장.', x2: 30, size }], { right, keepAll: true }), '기능식품과 경쟁하는 시장.');
  // 꽉 찬 한 어절 줄도 띄어쓰기 자리
  assert.equal(joinWrapped([{ text: '가나다라마바', x2: 59, size }, { text: '사아', x2: 30, size }], { right, keepAll: true }), '가나다라마바 사아');
  // 영문·숫자가 꽉 찬 줄에서 이어지면 붙인다(URL 등)
  assert.equal(joinWrapped([{ text: 'abcdefgh', x2: 58, size }, { text: 'ij', x2: 20, size }], { right, keepAll: true }), 'abcdefghij');
  // 가운뎃점·엔티티는 붙인다
  assert.equal(joinWrapped([{ text: '매출', x2: 30, size }, { text: '&middot;', x2: 40, size }, { text: '손익', x2: 30, size }], { right, keepAll: true }), '매출·손익');
});

test('Korean list markers are only 가. 나. 다. — a sentence ending like "큼." is not a new item', () => {
  assert.equal(joinWrapped(['리스크가', '큼. 신제품은', '확장보다']), '리스크가 큼. 신제품은 확장보다');
  assert.equal(joinWrapped(['첫째 의견', '나. 둘째 의견']), '첫째 의견\n나. 둘째 의견');
});

test('dash bullet lists flattened onto one line are split back into lines', () => {
  assert.equal(joinWrapped(['- 수요 확인 - 단, 규모가', '작음']), '- 수요 확인\n- 단, 규모가 작음');
  assert.equal(joinWrapped(['범위 10 - 20 사이']), '범위 10 - 20 사이');
});

test('event name gives round and IR date', () => {
  assert.deepEqual(parseEventMeta('정기10차(26.11.26)'), { round: '정기 10차', ir_date: '2026. 11. 26.' });
  assert.deepEqual(parseEventMeta('수시 2차 (2026.3.5)'), { round: '수시 2차', ir_date: '2026. 03. 05.' });
  assert.deepEqual(parseEventMeta('제16회 IR'), { round: '정기 16차', ir_date: '' });
  assert.deepEqual(parseEventMeta(''), { round: '', ir_date: '' });
});

test('company names compare without corporate prefixes', () => {
  assert.equal(sameCompanyName('농업회사법인 (주)가상농장', '가상농장'), true);
  assert.equal(sameCompanyName('㈜ 가상 농장', '가상농장'), true);
  assert.equal(sameCompanyName('가상농장', '다른농원'), false);
  assert.equal(sameCompanyName('', '가상농장'), true);
});

// ---- 글자 위치로 만든 가상 ASSIST 인쇄본 ----
const width = (str, size) => [...str].reduce((sum, ch) => sum + (/[가-힣]/.test(ch) ? 0.95 : 0.55) * size, 0);
const t = (str, x, y, opt = {}) => { const size = opt.size || 9.7; return { str, x, y, size, x2: opt.x2 ?? x + width(str, size) }; };
const rule = y => ({ x: 43, x2: 560, y, y2: y + 1 });
const header = y => [
  t('MARKET', 185, y - 15), t('PRODUCT(TECH)', 250, y - 15), t('COMPANY', 315, y - 15),
  t('투자운용사명', 55, y), t('작성자명', 123, y), t('문제점, 가능성', 191, y), t('문제해결', 252, y), t('솔루션의', 317, y),
  t('종합의견', 382, y), t('투자관심도', 445, y), t('후속미팅의향', 505, y),
  t('솔루션', 257, y + 14), t('실현가능성', 315, y + 14),
];
const printMargins = n => [t('26. 12. 17. 오전 11:46', 24, 24, { size: 8 }), t('IR 투자자 검토의견서', 250, 24, { size: 8 }),
  t(`https://assist.apfs.kr/ir/review?id=0  ${n}/2`, 24, 825.7, { size: 8 })];

function fakePages() {
  const page1 = { width: 595, height: 842, rects: [rule(111), rule(125), rule(171), rule(174), rule(300)], items: [
    ...printMargins(1),
    t('IR 투자자 검토의견서', 43, 60, { size: 15 }),
    t('행사명', 43, 83), t('경영체명', 304, 83), t('정기10차(26.11.26)', 51, 103), t('가상농장', 312, 103),
    ...header(152),
    // 1행: 이메일이 옆 칸(MARKET) 시작 위치까지 넘쳐 그려진다
    t('알파벤처스', 55, 237), t('김가상', 120, 230), t('(alpha.kim@ex', 120, 245, { x2: 185.2 }), t('ample.com)', 185.2, 245),
    t('- 시장 규모가', 185, 190), t('크고 성장성이', 185, 205), t('있음.', 185, 220), t('- 농식품유통', 185, 235, { x2: 242 }), t('플랫폼으로', 185, 250), t('확장 가능', 185, 265),
    t('원료&middot;공정', 250, 230, { x2: 290 }), t('&lsquo;차별&rsquo;', 250, 245),
    t('팀 역량 우수', 315, 237), t('후속 검토', 380, 237), t('4', 445, 237), t('Y', 505, 237),
    // 2행: 다음 쪽으로 이어진다(투자사명은 이 쪽에만 있다)
    t('베타파트너스', 55, 700), t('이가상', 120, 700), t('(beta@example.com)', 120, 715),
    t('첫 쪽', 185, 760), t('내용', 185, 775), t('2', 445, 700), t('N', 505, 700),
  ] };
  const page2 = { width: 595, height: 842, rects: [rule(28.5), rule(74.2), rule(200)], items: [
    ...printMargins(2),
    ...header(55.5),
    t('이어지는 내용', 185, 90), t('종합 의견 끝', 380, 90),
    // 3행: 긴 투자사명이 작성자 칸까지 넘친다
    t('감마캐피탈인베스트먼트', 55, 260), t('박가상', 120, 260), t('(gamma@example.com)', 120, 275),
    t('- 단일 항목', 185, 260), t('AI 기반 품질 관리', 250, 260), t('-', 315, 260), t('보완 필요', 380, 260), t('3', 445, 260), t('N', 505, 260),
  ] };
  return [page1, page2];
}

test('ASSIST table is read by column positions, rows merged across pages', () => {
  const parsed = parseAssistReview(fakePages());
  assert.ok(parsed);
  assert.deepEqual(parsed.meta, { company: '가상농장', round: '정기 10차', ir_date: '2026. 11. 26.', event: '정기10차(26.11.26)' });
  assert.equal(parsed.rows.length, 3);
  const [a, b, c] = parsed.rows;
  assert.deepEqual([a.investor, a.reviewer, a.email, a.interest, a.followup], ['알파벤처스', '김가상', 'alpha.kim@example.com', '4', '희망']);
  // ASSIST 의견 칸은 어절 단위 줄바꿈(keep-all) → 줄이 꽉 차도 줄바꿈 자리는 띄어쓰기
  assert.equal(a.market, '- 시장 규모가 크고 성장성이 있음.\n- 농식품유통 플랫폼으로 확장 가능');
  assert.equal(a.product, '원료·공정 ‘차별’');
  assert.deepEqual([a.team, a.comment], ['팀 역량 우수', '후속 검토']);
  assert.deepEqual([b.investor, b.reviewer, b.email, b.interest, b.followup], ['베타파트너스', '이가상', 'beta@example.com', '2', '미희망']);
  assert.equal(b.market, '첫 쪽 내용 이어지는 내용');
  assert.equal(b.comment, '종합 의견 끝');
  assert.deepEqual([c.investor, c.reviewer, c.email, c.interest, c.followup], ['감마캐피탈인베스트먼트', '박가상', 'gamma@example.com', '3', '미희망']);
  assert.equal(c.product, 'AI 기반 품질 관리');
  const all = JSON.stringify(parsed.rows);
  assert.doesNotMatch(all, /assist\.apfs|오전|투자운용사명|문제점|후속미팅의향/);
});

test('unknown layouts return null so the AI path can take over', () => {
  assert.equal(parseAssistReview([]), null);
  assert.equal(parseAssistReview([{ width: 595, height: 842, items: [t('다른 양식의 문서', 50, 100)], rects: [] }]), null);
});

test('the bundled pseudo sample PDF (Chrome print of an ASSIST-like page) is read without AI', async () => {
  const bytes = await readFile(new URL('../public/samples/investor-review-sample.pdf', import.meta.url));
  const { pages, encrypted } = extractPdfText(bytes);
  assert.equal(encrypted, false);
  assert.ok(pages.length >= 2);
  const parsed = parseAssistReview(pages);
  assert.ok(parsed, 'parsed');
  assert.deepEqual([parsed.meta.company, parsed.meta.round, parsed.meta.ir_date], ['은하수양봉', '정기 16차', '2026. 12. 04.']);
  assert.equal(parsed.rows.length, 7);
  assert.deepEqual(parsed.rows.map(row => row.interest), ['4', '3', '5', '2', '4', '3', '3']);
  assert.deepEqual(parsed.rows.map(row => row.followup), ['희망', '미희망', '희망', '미희망', '희망', '미희망', '미희망']);
  assert.ok(parsed.rows.every(row => row.investor && row.reviewer && /@example\.com$/.test(row.email) && row.market && row.product && row.team && row.comment));
  const [first, second] = parsed.rows;
  assert.equal(first.market, '국내 프리미엄 벌꿀·프로폴리스 시장은 건강 관심 증가로 꾸준히 성장 중이며 온라인 재구매율이 높아 고객 충성도가 확인됨.');
  assert.equal(first.product, '원료 이력 관리 체계가 우수하고 ‘당일 채밀’ 공정이 차별점으로 보임.');
  assert.match(second.market, /^- 꿀벌 개체 감소라는 사회적 이슈와 연결한 스토리는 설득력 있음\.\n- 다만 시장 규모 산정 근거가/);
  assert.equal(second.team, '마케팅·영업 인력 보강이 필요하며 협력 농가 소득 변화 자료가 있으면 좋겠음.');
  assert.deepEqual(parsed.rows.slice(4, 6).map(row => row.investor), ['누리푸드테크파트너스', '누리푸드테크파트너스']);
  assert.doesNotMatch(JSON.stringify(parsed.rows), /&[a-z]+;|127\.0\.0\.1|https?:|투자운용사명/);
});

test('PPT section pages: line estimate and page split', () => {
  assert.equal(estimateTextLines('', 100, 10), 1);
  assert.equal(estimateTextLines('가'.repeat(11), 100, 10), 2); // 11×0.92em×1.04 > 10em
  assert.equal(estimateTextLines('가'.repeat(10), 100, 10), 1);
  assert.equal(estimateTextLines('첫 줄\n둘째 줄', 100, 10), 2);
  assert.deepEqual(planSectionPages([100, 100, 100], 250), [[0, 1], [2]]);
  // 9+1이 아니라 5+5처럼 고르게 나눈다
  assert.deepEqual(planSectionPages(Array(10).fill(50), 460).map(page => page.length), [5, 5]);
  assert.deepEqual(planSectionPages([300, 50], 250), [[0], [1]]);
  assert.deepEqual(planSectionPages([50, 50], 250), [[0, 1]]);
});

test('section font sizes grow into spare room and shrink at most 10% before splitting', () => {
  assert.deepEqual(sectionSizes(18), [25, 23.5, 21.5, 20, 18, 17, 16]);
  assert.equal(sectionSizes(10).at(-1), 10); // 원래 14pt보다 작은 양식은 더 줄이지 않는다
  assert.ok(sectionSizes(16).every(size => size >= 14));
});

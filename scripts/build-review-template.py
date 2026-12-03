"""검토 의견서 PPTX 템플릿 생성기.

출력: public/templates/investor-review-template.pptx
칸 규칙(modules/investorReview.js가 채움)
  공통: {{COMPANY}} {{ROUND}} {{IR_DATE}} {{DATE}} {{CONSULTANT}} {{INVESTOR_COUNT}} {{AVG_SCORE}} {{FOLLOWUP_YES}}
  투자사 n(1~8): {{INVESTOR_n}} {{SCORE_n}} {{FOLLOWUP_n}} {{COMMENT_n}}
  도형 이름 SLOT_n_*  → 투자사가 n곳보다 적으면 통째로 지움
  도형 이름 COMMENT_PAGE → 남은 SLOT 도형이 없으면 그 슬라이드를 지움
  표 행에 n번 칸이 있으면 그 행을 지움
"""
import sys
from pptx import Presentation
from pptx.util import Emu, Pt
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import PP_ALIGN, MSO_ANCHOR
from pptx.oxml.ns import qn

OUT = sys.argv[1]
LOGO = sys.argv[2]
CAPACITY = 8
PER_PAGE = 2
import os
FONT = os.environ.get('REVIEW_FONT', 'Malgun Gothic')
GREEN = RGBColor(0x2C, 0x68, 0x56)
GREEN_SOFT = RGBColor(0xEA, 0xF3, 0xEF)
INK = RGBColor(0x1F, 0x2A, 0x33)
SUB = RGBColor(0x5D, 0x6B, 0x77)
LINE = RGBColor(0xD9, 0xE2, 0xDE)
GOLD = RGBColor(0xD9, 0xA5, 0x4D)
WHITE = RGBColor(0xFF, 0xFF, 0xFF)
BG = RGBColor(0xF6, 0xF8, 0xF7)

prs = Presentation()
prs.slide_width, prs.slide_height = Emu(12192000), Emu(6858000)
BLANK = prs.slide_layouts[6]
W, H = prs.slide_width, prs.slide_height
cm = lambda v: Emu(int(v * 360000))


def font(run, size, bold=False, color=INK):
    run.font.size = Pt(size)
    run.font.bold = bold
    run.font.color.rgb = color
    run.font.name = FONT
    rpr = run._r.get_or_add_rPr()
    for tag in ('a:ea', 'a:cs'):
        el = rpr.find(qn(tag))
        if el is None:
            el = rpr.makeelement(qn(tag), {})
            rpr.append(el)
        el.set('typeface', FONT)


def text(slide, x, y, w, h, value, size=14, bold=False, color=INK, align=PP_ALIGN.LEFT, anchor=MSO_ANCHOR.TOP, name=None, wrap=True):
    box = slide.shapes.add_textbox(x, y, w, h)
    if name:
        box.name = name
    tf = box.text_frame
    tf.word_wrap = wrap
    tf.vertical_anchor = anchor
    tf.margin_left = tf.margin_right = cm(0.1)
    tf.margin_top = tf.margin_bottom = cm(0.05)
    lines = value.split('\n')
    for i, line in enumerate(lines):
        p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
        p.alignment = align
        r = p.add_run()
        r.text = line
        font(r, size, bold, color)
    return box


def rect(slide, x, y, w, h, fill, line=None, name=None, shape=MSO_SHAPE.RECTANGLE, radius=None):
    s = slide.shapes.add_shape(shape, x, y, w, h)
    if name:
        s.name = name
    s.fill.solid()
    s.fill.fore_color.rgb = fill
    if line is None:
        s.line.fill.background()
    else:
        s.line.color.rgb = line
        s.line.width = Pt(0.75)
    style = s._element.find(qn('p:style'))
    if style is not None:
        s._element.remove(style)
    if radius is not None:
        s.adjustments[0] = radius
    return s


def header(slide, title, page):
    rect(slide, 0, 0, W, H, BG)
    rect(slide, 0, 0, cm(0.35), H, GREEN)
    text(slide, cm(1.4), cm(0.9), cm(22), cm(1.2), title, 24, True)
    text(slide, cm(1.4), cm(2.05), cm(22), cm(0.8), '{{COMPANY}} · {{ROUND}} IR 투자사 검토 의견', 12, False, SUB)
    slide.shapes.add_picture(LOGO, W - cm(2.6), cm(0.8), cm(1.4), cm(1.4))
    text(slide, cm(1.4), H - cm(1.1), cm(20), cm(0.6), '농업정책보험금융원 투자 전 지원사업 · 운영 인트윈', 9, False, SUB)
    text(slide, W - cm(3.4), H - cm(1.1), cm(2.4), cm(0.6), str(page), 9, False, SUB, PP_ALIGN.RIGHT, name='PAGE_NO')


# 1. 표지
s = prs.slides.add_slide(BLANK)
rect(s, 0, 0, W, H, WHITE)
rect(s, 0, 0, cm(12.2), H, GREEN)
rect(s, cm(1.4), cm(1.4), cm(2.8), cm(2.8), WHITE, shape=MSO_SHAPE.ROUNDED_RECTANGLE, radius=0.18)
s.shapes.add_picture(LOGO, cm(1.7), cm(1.7), cm(2.2), cm(2.2))
text(s, cm(1.6), cm(11.6), cm(10), cm(2.6), '농업정책보험금융원\n투자 전 지원사업', 13, False, RGBColor(0xD6, 0xEA, 0xE1))
text(s, cm(1.6), cm(15.4), cm(10), cm(1), '운영 · 인트윈', 11, False, RGBColor(0xB8, 0xD8, 0xCB))
text(s, cm(14.4), cm(4.2), cm(17), cm(0.9), 'IR 투자사 검토 의견서', 16, True, GREEN)
text(s, cm(14.4), cm(5.4), cm(18), cm(3.2), '{{COMPANY}}', 36, True, INK, name='COMPANY_TITLE')
rect(s, cm(14.4), cm(9.0), cm(1.6), cm(0.12), GOLD)
text(s, cm(14.4), cm(9.6), cm(17), cm(0.8), '{{ROUND}} 농식품 투자 IR 발표회', 14, False, INK)
text(s, cm(14.4), cm(10.5), cm(17), cm(0.8), '발표일 {{IR_DATE}}', 12, False, SUB)
text(s, cm(14.4), cm(15.2), cm(17), cm(0.8), '작성 {{DATE}} · 담당 컨설턴트 {{CONSULTANT}}', 10, False, SUB)

# 2. 요약
s = prs.slides.add_slide(BLANK)
header(s, '투자사 평가 요약', 2)
kpis = [('참여 투자사', '{{INVESTOR_COUNT}}곳'), ('평균 점수', '{{AVG_SCORE}}'), ('후속 미팅 희망', '{{FOLLOWUP_YES}}곳')]
for i, (label, value) in enumerate(kpis):
    x = cm(1.4 + i * 10.4)
    rect(s, x, cm(3.3), cm(9.8), cm(2.6), WHITE, LINE, shape=MSO_SHAPE.ROUNDED_RECTANGLE, radius=0.08)
    text(s, x + cm(0.5), cm(3.6), cm(8.8), cm(0.7), label, 11, False, SUB)
    text(s, x + cm(0.5), cm(4.3), cm(8.8), cm(1.3), value, 24, True, GREEN if i != 1 else INK)
rows = CAPACITY + 1
tbl = s.shapes.add_table(rows, 4, cm(1.4), cm(6.5), cm(31.0), cm(0.92 * rows)).table
widths = [1.4, 13.6, 6.8, 9.2]
for i, wv in enumerate(widths):
    tbl.columns[i].width = cm(wv)
heads = ['#', '투자사', '평가 점수', '후속 미팅 의향']
for r in range(rows):
    tbl.rows[r].height = cm(0.92)
    for c in range(4):
        cell = tbl.cell(r, c)
        cell.fill.solid()
        cell.fill.fore_color.rgb = GREEN if r == 0 else (WHITE if r % 2 else BG)
        cell.margin_left = cell.margin_right = cm(0.25)
        cell.vertical_anchor = MSO_ANCHOR.MIDDLE
        tf = cell.text_frame
        p = tf.paragraphs[0]
        p.alignment = PP_ALIGN.LEFT if c == 1 else PP_ALIGN.CENTER
        run = p.add_run()
        if r == 0:
            run.text = heads[c]
            font(run, 11, True, WHITE)
        else:
            run.text = [str(r), '{{INVESTOR_%d}}' % r, '{{SCORE_%d}}' % r, '{{FOLLOWUP_%d}}' % r][c]
            font(run, 11, c == 1, INK if c else SUB)
text(s, cm(1.4), H - cm(1.75), cm(31), cm(0.6), '점수와 의향은 농금원 검토 의견서 원문을 옮긴 값입니다. 평균은 숫자로 읽힌 점수만 계산합니다.', 9, False, SUB)

# 3~. 투자사별 의견 (한 장에 2곳)
for page in range(CAPACITY // PER_PAGE):
    s = prs.slides.add_slide(BLANK)
    header(s, '투자사별 의견', 3 + page)
    marker = text(s, 0, 0, cm(0.1), cm(0.1), '', 1, name='COMMENT_PAGE')
    for k in range(PER_PAGE):
        n = page * PER_PAGE + k + 1
        x = cm(1.4 + k * 15.7)
        card_w = cm(15.1)
        rect(s, x, cm(3.3), card_w, cm(14.0), WHITE, LINE, name='SLOT_%d_card' % n, shape=MSO_SHAPE.ROUNDED_RECTANGLE, radius=0.04)
        rect(s, x, cm(3.3), card_w, cm(0.18), GREEN, name='SLOT_%d_bar' % n)
        text(s, x + cm(0.6), cm(3.9), cm(9.2), cm(1.0), '{{INVESTOR_%d}}' % n, 16, True, INK, name='SLOT_%d_name' % n)
        chip = rect(s, x + card_w - cm(4.6), cm(3.95), cm(4.0), cm(0.9), GREEN_SOFT, name='SLOT_%d_scorebg' % n, shape=MSO_SHAPE.ROUNDED_RECTANGLE, radius=0.5)
        text(s, x + card_w - cm(4.6), cm(3.95), cm(4.0), cm(0.9), '{{SCORE_%d}}' % n, 12, True, GREEN, PP_ALIGN.CENTER, MSO_ANCHOR.MIDDLE, name='SLOT_%d_score' % n)
        text(s, x + cm(0.6), cm(5.1), cm(13.8), cm(0.7), '후속 미팅 의향 · {{FOLLOWUP_%d}}' % n, 11, True, SUB, name='SLOT_%d_follow' % n)
        rect(s, x + cm(0.6), cm(6.05), card_w - cm(1.2), cm(0.03), LINE, name='SLOT_%d_rule' % n)
        text(s, x + cm(0.6), cm(6.4), cm(13.9), cm(10.4), '{{COMMENT_%d}}' % n, 12, False, INK, name='SLOT_%d_comment' % n)

# 마지막. 다음 단계
s = prs.slides.add_slide(BLANK)
header(s, '다음 단계', 3 + CAPACITY // PER_PAGE)
steps = [
    ('1', '의견 정리', '투자사별 보완 요청을 정리해 사업계획서·IR 자료에 반영합니다.'),
    ('2', '후속 미팅', '후속 미팅을 희망한 투자사와 일정 조율은 담당 컨설턴트가 지원합니다.'),
    ('3', '자료 회신', '보완한 IR 자료는 인트윈(sasurae@intw.co.kr)으로 보내 주세요.'),
]
for i, (num, title, body) in enumerate(steps):
    y = cm(3.6 + i * 3.7)
    rect(s, cm(1.4), y, cm(31), cm(3.1), WHITE, LINE, shape=MSO_SHAPE.ROUNDED_RECTANGLE, radius=0.08)
    circle = rect(s, cm(2.0), y + cm(0.75), cm(1.6), cm(1.6), GREEN, shape=MSO_SHAPE.OVAL)
    text(s, cm(2.0), y + cm(0.75), cm(1.6), cm(1.6), num, 16, True, WHITE, PP_ALIGN.CENTER, MSO_ANCHOR.MIDDLE)
    text(s, cm(4.4), y + cm(0.5), cm(27), cm(0.9), title, 15, True)
    text(s, cm(4.4), y + cm(1.4), cm(27), cm(1.2), body, 12, False, SUB)
text(s, cm(1.4), cm(15.0), cm(31), cm(0.8), '문의 · 담당 컨설턴트 {{CONSULTANT}}', 12, True, GREEN)

prs.save(OUT)
print('saved', OUT)

# -*- coding: utf-8 -*-
"""KH 강의 템플릿 (LightBlue) 공통 헬퍼 · ⓒ 2026 Kyeonghun Kim. All rights reserved.

좌표는 모두 인치(10 x 5.625, 16:9)입니다.

코드로 강의안 만들기:
    from lib import *
    d = Deck()                                   # KH_강의템플릿_LightBlue_v1.pptx 의 레이아웃을 그대로 씀
    d.cover("강의 제목", "부제", tag="기관 · 과정명", info="2026. 00. 00 · 강사 김경훈")
    d.toc(["첫 번째 파트", "두 번째 파트"])
    d.section("01", "첫 번째 파트", chips=["1-1 개념", "1-2 실습"])
    s = d.body("1. 첫 번째 파트 - 1-1 개념", "✔ 이 장의 핵심 메시지 한 문장")
    kpi(s, 0.28, 1.35, 3.0, 1.6, "지표 이름", "88.3%", "목표 80% 이상")
    d.end("감사합니다")
    d.save("out.pptx")
"""
import copy, os
from pptx import Presentation
from pptx.util import Inches, Pt, Emu
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import PP_ALIGN, MSO_ANCHOR
from pptx.oxml.ns import qn
from lxml import etree

HERE = os.path.dirname(os.path.abspath(__file__))
TEMPLATE = os.path.join(HERE, "base-lightblue.pptx")

FONT = "Noto Sans KR"
FONT_SB = "Noto Sans KR"
COPY = ""
COURSE = "농업정책보험금융원 투자 전 지원사업  ·  운영 인트윈"          # 하단 바 왼쪽 글자 (템플릿을 다시 만들 때 바꾸면 모든 레이아웃에 반영)

# ---- LightBlue 팔레트 (인디고 · 연보라 · 그레이)
ACCENT = "5558F5"    # 제목 · 밑줄 · 번호 · 강조
ACCENT_D = "3B3FD8"  # 진한 강조 (눌린 느낌)
DEEP = "2E3A8C"      # 표지 제목
SOFT = "D4D4FF"      # 인디고 위 보조 글자
TINT = "EEF0FE"      # 카드 · 칩 배경
BG = "F5F6FF"        # 표지 · 구역 배경
BG2 = "ECEEFF"       # 목차 배경
THEAD = "DDE3FB"     # 표 머리글
GRAY = "EEF0F3"      # 회색 카드
FOOT = "F2F2F2"      # 하단 바
FOOT_T = "A6A6A6"    # 하단 바 글자
INK = "1F2937"       # 본문 진한 글자
BODY = "374151"      # 본문 글자
MUTED = "6B7280"     # 보조 글자
LINE = "D1D5DB"      # 구분선
WHITE = "FFFFFF"
CORAL = "F2A07B"     # 포인트 (표지 띠 등, 한 장에 한 번만)
GOOD = "16A34A"
BAD = "DC2626"

W, H = 10.0, 5.625
M = 0.28             # 좌우 여백
CW = W - 2 * M       # 내용 폭 9.44
TOP = 1.3            # 헤드라인 아래 내용 시작
BOTTOM = 5.25        # 하단 바 위 내용 끝


def rgb(h):
    return RGBColor.from_string(h)


# ------------------------------------------------------------------ 기본 도형
def box(s, x, y, w, h, fill=None, line=None, radius=0.0, shape=None, lw=0.75):
    """사각형 (radius>0 이면 둥근 모서리, 인치 기준 대략값)."""
    kind = shape or (MSO_SHAPE.ROUNDED_RECTANGLE if radius else MSO_SHAPE.RECTANGLE)
    sh = s.shapes.add_shape(kind, Inches(x), Inches(y), Inches(w), Inches(h))
    if kind == MSO_SHAPE.ROUNDED_RECTANGLE:
        sh.adjustments[0] = min(0.5, radius / max(0.01, min(w, h)))
    if fill:
        sh.fill.solid(); sh.fill.fore_color.rgb = rgb(fill)
    else:
        sh.fill.background()
    if line:
        sh.line.color.rgb = rgb(line); sh.line.width = Pt(lw)
    else:
        sh.line.fill.background()
    st = sh._element.find(qn("p:style"))          # 테마 스타일(그림자 · 3D) 제거 → 평평한 카드
    if st is not None:
        sh._element.remove(st)
    tf = sh.text_frame
    for a in ("margin_left", "margin_right", "margin_top", "margin_bottom"):
        setattr(tf, a, 0)
    return sh


def hline(s, x, y, w, color=LINE, weight=0.75):
    ln = s.shapes.add_connector(1, Inches(x), Inches(y), Inches(x + w), Inches(y))
    ln.line.color.rgb = rgb(color); ln.line.width = Pt(weight)
    return ln


def _run(p, txt, size, color, bold, font):
    r = p.add_run(); r.text = txt
    f = r.font; f.size = Pt(size); f.bold = bold; f.color.rgb = rgb(color)
    f.name = font
    rpr = r._r.get_or_add_rPr()
    for t in ("a:ea", "a:cs"):
        el = rpr.find(qn(t))
        if el is None:
            el = etree.SubElement(rpr, qn(t))
        el.set("typeface", font)
    return r


def fill_text(tf, content, size=12, color=BODY, bold=False, align="l", spacing=1.15, font=FONT, after=0):
    """content: 문자열 | [문단, ...]  문단: 문자열 | [(글자, {size,color,bold,font}), ...]"""
    paras = content if isinstance(content, list) else [content]
    tf.clear()
    for i, para in enumerate(paras):
        p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
        p.alignment = {"l": PP_ALIGN.LEFT, "c": PP_ALIGN.CENTER, "r": PP_ALIGN.RIGHT}[align]
        p.line_spacing = spacing
        if after:
            p.space_after = Pt(after)
        runs = para if isinstance(para, list) else [(para, {})]
        for txt, o in runs:
            _run(p, txt, o.get("size", size), o.get("color", color), o.get("bold", bold), o.get("font", font))


def text(s, x, y, w, h, content, size=12, color=BODY, bold=False, align="l", anchor="t", spacing=1.15, font=FONT, after=0):
    tb = s.shapes.add_textbox(Inches(x), Inches(y), Inches(w), Inches(h))
    tf = tb.text_frame; tf.word_wrap = True
    for a in ("margin_left", "margin_right", "margin_top", "margin_bottom"):
        setattr(tf, a, 0)
    tf.vertical_anchor = {"t": MSO_ANCHOR.TOP, "m": MSO_ANCHOR.MIDDLE, "b": MSO_ANCHOR.BOTTOM}[anchor]
    fill_text(tf, content, size, color, bold, align, spacing, font, after)
    return tb


def label(sh, content, size=12, color=BODY, bold=False, align="c", anchor="m", pad=0.12, spacing=1.15, font=FONT):
    """도형 안에 글자 넣기."""
    tf = sh.text_frame; tf.word_wrap = True
    tf.margin_left = tf.margin_right = Inches(pad)
    tf.vertical_anchor = {"t": MSO_ANCHOR.TOP, "m": MSO_ANCHOR.MIDDLE, "b": MSO_ANCHOR.BOTTOM}[anchor]
    fill_text(tf, content, size, color, bold, align, spacing, font)
    return sh


# ------------------------------------------------------------------ 컴포넌트
def pill(s, x, y, w, h, txt, fill=TINT, color=ACCENT, size=11, bold=True):
    """둥근 알약 모양 칩 (요약 칩 · 소목차 · 태그)."""
    return label(box(s, x, y, w, h, fill=fill, radius=h / 2), txt, size, color, bold)


def chips(s, items, y, size=11.5, h=0.42, gap=0.14, cx=W / 2, fill=TINT, color=ACCENT):
    """가운데 정렬된 칩 한 줄. items: ["1-1  기술 목표", ...]"""
    ws = [max(1.1, 0.45 + 0.13 * len(t) * size / 11.5) for t in items]
    x = cx - (sum(ws) + gap * (len(ws) - 1)) / 2
    for t, w in zip(items, ws):
        pill(s, x, y, w, h, t, fill, color, size); x += w + gap


def summary_chips(s, items, x=M, y=1.19, h=0.28, size=10):
    """헤드라인 아래 왼쪽 정렬 요약 칩. items: [("4건", "최종목표 100% 달성"), ...]"""
    for big, small in items:
        w = 0.4 + 0.125 * (len(big) + len(small)) * size / 10
        sh = box(s, x, y, w, h, fill=TINT, radius=h / 2)
        label(sh, [[(big + " ", {"bold": True, "color": ACCENT}), (small, {"color": BODY})]], size)
        x += w + 0.1


def card(s, x, y, w, h, title=None, body=None, tag=None, fill=TINT, title_color=ACCENT, size=11.5):
    """연보라 카드: 굵은 제목(강조색) + 작은 태그 + 설명."""
    box(s, x, y, w, h, fill=fill, radius=0.12)
    paras = []
    if title:
        paras.append([(title, {"bold": True, "color": title_color, "size": size + 1.5})] + ([("   " + tag, {"color": MUTED, "size": size - 0.5})] if tag else []))
    if body:
        paras += body if isinstance(body, list) else [body]
    text(s, x + 0.22, y + 0.14, w - 0.4, h - 0.24, paras, size, BODY, spacing=1.3, anchor="m" if h < 1.2 else "t")


def banner(s, x, y, w, h, title, sub=None, fill=ACCENT):
    """진한 인디고 띠 (구조 · 결론 요약)."""
    box(s, x, y, w, h, fill=fill, radius=0.08)
    paras = [[(title, {"bold": True, "size": 13, "color": WHITE})]]
    if sub:
        paras.append([(sub, {"size": 10.5, "color": "E3E4FF"})])
    text(s, x + 0.2, y, w - 0.4, h, paras, align="c", anchor="m", spacing=1.2)


def bullets_box(s, x, y, w, h, title, items, fill=GRAY, size=11):
    """회색 상자 + 굵은 제목 + 점 목록."""
    box(s, x, y, w, h, fill=fill, radius=0.12)
    paras = [[(title, {"bold": True, "color": INK, "size": size + 1})]] + [[("•  " + t, {})] for t in items]
    text(s, x + 0.22, y + 0.14, w - 0.4, h - 0.24, paras, size, BODY, spacing=1.35)


def kpi(s, x, y, w, h, name, value, sub=None, tag="목표 충족", note=None):
    """지표 카드: 지표 이름 · 큰 숫자 · 보조 설명."""
    box(s, x, y, w, h, fill=TINT, radius=0.12)
    text(s, x + 0.2, y + 0.15, w - 0.4, 0.25, name, 11, INK, True)
    if tag:
        text(s, x + 0.2, y + 0.15, w - 0.4, 0.25, tag, 9.5, ACCENT, True, "r")
    text(s, x + 0.2, y + 0.45, w - 0.4, 0.55, value, 28, ACCENT, True, font=FONT)
    if sub:
        text(s, x + 0.2, y + 1.02, w - 0.4, 0.25, sub, 10.5, BODY)
    if note:
        text(s, x + 0.2, y + 1.28, w - 0.4, h - 1.35, note, 9.5, MUTED, spacing=1.2)


def steps(s, x, y, w, h, items, gap=0.32):
    """단계 흐름 카드 (→ 화살표). items: [(제목, 설명), ...]"""
    n = len(items); cw = (w - gap * (n - 1)) / n
    for i, (t, d) in enumerate(items):
        cx = x + i * (cw + gap)
        box(s, cx, y, cw, h, fill=WHITE, line=SOFT, radius=0.12, lw=1)
        box(s, cx, y, cw, 0.42, fill=ACCENT if i == 0 else TINT, radius=0.12)
        box(s, cx, y + 0.3, cw, 0.12, fill=ACCENT if i == 0 else TINT)
        text(s, cx + 0.15, y, cw - 0.3, 0.42, f"{i + 1:02d}  {t}", 11.5, WHITE if i == 0 else ACCENT, True, anchor="m")
        text(s, cx + 0.15, y + 0.55, cw - 0.3, h - 0.65, d, 10.5, BODY, spacing=1.3)
        if i < n - 1:
            text(s, cx + cw, y + h / 2 - 0.2, gap, 0.4, "→", 16, ACCENT, True, "c", "m")


def note(s, txt, y=5.02):
    """하단 바 바로 위 주석 (출처 · 각주)."""
    text(s, M, y, CW, 0.2, txt, 8.5, MUTED)


def _border(cell, side, color, w=0.75):
    tcPr = cell._tc.get_or_add_tcPr()
    tag = {"L": "a:lnL", "R": "a:lnR", "T": "a:lnT", "B": "a:lnB"}[side]
    old = tcPr.find(qn(tag))
    if old is not None:
        tcPr.remove(old)
    ln = etree.SubElement(tcPr, qn(tag)); ln.set("w", str(int(Pt(w))))
    if color:
        sf = etree.SubElement(ln, qn("a:solidFill")); etree.SubElement(sf, qn("a:srgbClr")).set("val", color)
    else:
        etree.SubElement(ln, qn("a:noFill"))


def table(s, x, y, w, header, rows, colw=None, fs=11, rowh=0.36, first_bold=True, aligns=None):
    """표: 연파랑 머리글 + 가로 구분선만 (세로선 없음)."""
    nr, nc = len(rows) + 1, len(header)
    gt = s.shapes.add_table(nr, nc, Inches(x), Inches(y), Inches(w), Inches(rowh * nr))
    tbl = gt.table
    tblPr = tbl._tbl.tblPr
    for a in ("firstRow", "bandRow"):
        tblPr.set(a, "0")
    st = tblPr.find(qn("a:tableStyleId"))
    if st is not None:
        st.text = "{5940675A-B579-460E-94D1-54222C63F5DA}"   # No Style, Table Grid → 테두리는 아래에서 직접
    colw = colw or [w / nc] * nc
    tot = sum(colw)
    for i, cw in enumerate(colw):
        tbl.columns[i].width = Inches(w * cw / tot)
    aligns = aligns or (["c"] + ["l"] * (nc - 1))
    for r in range(nr):
        tbl.rows[r].height = Inches(rowh)
        for c in range(nc):
            cell = tbl.cell(r, c)
            cell.margin_left = cell.margin_right = Inches(0.1)
            cell.margin_top = cell.margin_bottom = Inches(0.03)
            cell.vertical_anchor = MSO_ANCHOR.MIDDLE
            head = r == 0
            cell.fill.solid(); cell.fill.fore_color.rgb = rgb(THEAD if head else WHITE)
            txt = header[c] if head else rows[r - 1][c]
            fill_text(cell.text_frame, str(txt), fs, INK if (head or (c == 0 and first_bold)) else BODY,
                      head or (c == 0 and first_bold), "c" if head else aligns[c])
            for side in ("L", "R", "T"):
                _border(cell, side, None)
            _border(cell, "B", LINE if r < nr - 1 else "B8BEC8")
    return gt


# ------------------------------------------------------------------ 템플릿 기반 덱
class Deck:
    """KH_강의템플릿_LightBlue_v1.pptx 의 레이아웃으로 슬라이드를 만드는 도우미."""

    def __init__(self, template=TEMPLATE):
        self.prs = Presentation(template)
        lst = self.prs.slides._sldIdLst
        for sid in list(lst):                       # 예시 슬라이드 제거
            self.prs.part.drop_rel(sid.rId); lst.remove(sid)
        self.L = {l.name: l for l in self.prs.slide_layouts}

    def new(self, layout):
        s = self.prs.slides.add_slide(self.L[layout])
        pin(s); slide_number(s)
        return s

    def cover(self, title, subtitle="", tag="", info=""):
        s = self.new("LB 표지")
        put(s, 0, title); put(s, 1, subtitle); put(s, 20, tag); put(s, 21, info)
        return s

    def toc(self, items):
        s = self.new("LB 목차")
        toc_rows(s, items)
        return s

    def section(self, num, title, chips_=None):
        s = self.new("LB 구역")
        put(s, 0, title); put(s, 20, num)
        if chips_:
            chips(s, chips_, 4.03)
        return s

    def body(self, title, headline=""):
        s = self.new("LB 본문 (헤드라인)")
        put(s, 0, title); put(s, 20, headline)
        return s

    def free(self, title):
        s = self.new("LB 본문 (자유)")
        put(s, 0, title)
        return s

    def end(self, title="감사합니다", sub=""):
        s = self.new("LB 마무리")
        put(s, 0, title); put(s, 20, sub)
        return s

    def blank(self):
        return self.new("LB 빈 화면")

    def save(self, path, title=""):
        cp = self.prs.core_properties
        cp.author = "인트윈"; cp.title = title
        self.prs.save(path)


def put(s, idx, txt):
    """개체 틀(idx)에 글자 넣기. 빈 문자열이면 개체 틀을 지움."""
    for p in s.placeholders:
        if p.placeholder_format.idx == idx:
            if txt:
                p.text_frame.text = txt
            else:
                p._element.getparent().remove(p._element)
            return p


def pin(s):
    """슬라이드 개체 틀 위치를 레이아웃과 똑같이 고정 (PDF 변환기에서도 같은 자리)."""
    lay = {p.placeholder_format.idx: p for p in s.slide_layout.placeholders}
    for p in s.placeholders:
        l = lay.get(p.placeholder_format.idx)
        if l is not None:
            p.left, p.top, p.width, p.height = l.left, l.top, l.width, l.height
    return s


def slide_number(s):
    """레이아웃의 슬라이드 번호 개체 틀을 슬라이드에 복사 (번호 자동 표시)."""
    for p in s.slide_layout.placeholders:
        if p.placeholder_format.type == 13:
            el = copy.deepcopy(p._element)
            s.shapes._spTree.append(el)
            return


def toc_rows(s, items, x=3.6, y=1.08, w=6.05, rowh=0.72):
    """목차 줄: 번호 동그라미 + 항목 + 아래 구분선."""
    for i, t in enumerate(items):
        yy = y + i * rowh
        c = box(s, x, yy + 0.13, 0.44, 0.44, fill=ACCENT, shape=MSO_SHAPE.OVAL)
        label(c, f"{i + 1:02d}", 11, WHITE, True, pad=0)
        text(s, x + 0.66, yy + 0.13, w - 0.7, 0.44, t, 16, BODY, anchor="m")
        hline(s, x, yy + rowh - 0.02, w, LINE, 0.75)

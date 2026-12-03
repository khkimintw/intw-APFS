# -*- coding: utf-8 -*-
"""KH 강의 템플릿 (LightBlue) 생성기 · ⓒ 2026 Kyeonghun Kim. All rights reserved.

PowerPoint에서 [새 슬라이드]를 누르면 바로 쓸 수 있는 레이아웃 7종 + 안내 · 예시 슬라이드를 만듭니다.
  LB 표지 / LB 목차 / LB 구역 / LB 본문 (헤드라인) / LB 본문 (자유) / LB 마무리 / LB 빈 화면
디자인 출처: AI바우처 최종평가 발표자료 (인디고 #5558F5 · Pretendard · 연보라 카드)
실행: python3 make_template.py
"""
import copy, os, re, sys
from lxml import etree
from pptx import Presentation
from pptx.util import Inches, Pt
from pptx.enum.shapes import MSO_SHAPE
from pptx.oxml.ns import qn
from pptx.opc.constants import RELATIONSHIP_TYPE as RT
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib import *
import lib

OUT = lib.TEMPLATE

# python-pptx 기본 레이아웃 타입 번호
T_TITLE, T_BODY, T_CTITLE, T_SUB, T_OBJ, T_SLDNUM, T_PIC, T_FTR, T_DT = 1, 2, 3, 4, 7, 13, 18, 15, 16


# ------------------------------------------------------------------ 테마
def theme(prs):
    part = prs.slide_master.part.part_related_by(RT.THEME)
    xml = part.blob.decode("utf-8")
    for tag in ("major", "minor"):
        xml = re.sub(rf'(<a:{tag}Font>\s*<a:latin typeface=")[^"]*"', rf'\g<1>{FONT}"', xml)
        xml = re.sub(rf'(<a:{tag}Font>\s*<a:latin typeface="[^"]*"[^>]*/>\s*<a:ea typeface=")[^"]*"', rf'\g<1>{FONT}"', xml)
    cols = {"dk1": INK, "lt1": WHITE, "dk2": DEEP, "lt2": BG2, "accent1": ACCENT, "accent2": "8B8DF9", "accent3": "B4B6FC",
            "accent4": CORAL, "accent5": MUTED, "accent6": GOOD, "hlink": ACCENT, "folHlink": ACCENT_D}
    for k, v in cols.items():
        xml = re.sub(rf"(<a:{k}>\s*)<a:(?:srgbClr|sysClr)[^>]*?(?:/>|>.*?</a:(?:srgbClr|sysClr)>)", rf'\g<1><a:srgbClr val="{v}"/>', xml, flags=re.S)
    xml = re.sub(r'<a:clrScheme name="[^"]*"', '<a:clrScheme name="KH LightBlue"', xml)
    xml = re.sub(r'<a:fontScheme name="[^"]*"', '<a:fontScheme name="KH Pretendard"', xml)
    part._blob = xml.encode("utf-8")


# ------------------------------------------------------------------ 개체 틀 도우미
def ph_style(ph, x, y, w, h, size, color, bold=True, align="l", anchor="ctr", font=FONT, fill=None, geom=None, ins=0.0):
    ph.left, ph.top, ph.width, ph.height = Inches(x), Inches(y), Inches(w), Inches(h)
    sp = ph._element
    spPr = sp.find(qn("p:spPr"))
    if geom or fill:
        for c in list(spPr):
            if c.tag != qn("a:xfrm"):
                spPr.remove(c)
        g = etree.SubElement(spPr, qn("a:prstGeom")); g.set("prst", geom or "rect")
        av = etree.SubElement(g, qn("a:avLst"))
        if geom == "roundRect":
            gd = etree.SubElement(av, qn("a:gd")); gd.set("name", "adj"); gd.set("fmla", "val 50000")
        if fill:
            sf = etree.SubElement(spPr, qn("a:solidFill")); etree.SubElement(sf, qn("a:srgbClr")).set("val", fill)
    txBody = sp.find(qn("p:txBody"))
    bp = txBody.find(qn("a:bodyPr"))
    for a in list(bp.attrib):
        del bp.attrib[a]
    e = str(int(Inches(ins)))
    bp.set("anchor", anchor); bp.set("lIns", e); bp.set("rIns", e); bp.set("tIns", "0"); bp.set("bIns", "0"); bp.set("wrap", "square")
    for c in list(bp):
        bp.remove(c)
    etree.SubElement(bp, qn("a:normAutofit"))
    ls = txBody.find(qn("a:lstStyle"))
    if ls is None:
        ls = etree.Element(qn("a:lstStyle")); bp.addnext(ls)
    for c in list(ls):
        ls.remove(c)
    lvl = etree.SubElement(ls, qn("a:lvl1pPr"))
    lvl.set("algn", {"l": "l", "c": "ctr", "r": "r"}[align]); lvl.set("marL", "0"); lvl.set("indent", "0")
    sp_ = etree.SubElement(lvl, qn("a:lnSpc")); etree.SubElement(sp_, qn("a:spcPct")).set("val", "100000")
    etree.SubElement(lvl, qn("a:buNone"))
    rpr = etree.SubElement(lvl, qn("a:defRPr")); rpr.set("sz", str(int(size * 100))); rpr.set("b", "1" if bold else "0")
    sf = etree.SubElement(rpr, qn("a:solidFill")); etree.SubElement(sf, qn("a:srgbClr")).set("val", color)
    for t in ("a:latin", "a:ea", "a:cs"):
        etree.SubElement(rpr, qn(t)).set("typeface", font)


def prompt(ph, txt):
    txBody = ph._element.find(qn("p:txBody"))
    for p in txBody.findall(qn("a:p")):
        txBody.remove(p)
    p = etree.SubElement(txBody, qn("a:p")); r = etree.SubElement(p, qn("a:r"))
    etree.SubElement(r, qn("a:rPr")).set("lang", "ko-KR"); etree.SubElement(r, qn("a:t")).text = txt
    ph._element.find(".//" + qn("p:ph")).set("hasCustomPrompt", "1")


def clone_ph(src, dst_layout, idx, name, kind=None):
    """src 개체 틀을 복제해 dst 레이아웃에 idx 로 추가 (kind='pic' 이면 그림 개체 틀)."""
    el = copy.deepcopy(src._element)
    ph = el.find(".//" + qn("p:ph"))
    ph.set("idx", str(idx))
    for a in ("sz", "orient"):
        if a in ph.attrib:
            del ph.attrib[a]
    if kind:
        ph.set("type", kind)
    elif "type" in ph.attrib and ph.get("type") != "body":
        ph.set("type", "body")
    el.find(".//" + qn("p:cNvPr")).set("name", name)
    el.find(".//" + qn("p:cNvPr")).set("id", str(900 + idx))
    dst_layout.shapes._spTree.append(el)
    return [p for p in dst_layout.placeholders if p.placeholder_format.idx == idx][0]


def strip(layout, keep=()):
    for ph in list(layout.placeholders):
        if ph.placeholder_format.type not in keep:
            ph._element.getparent().remove(ph._element)


def bg(layout, color):
    f = layout.background.fill; f.solid(); f.fore_color.rgb = rgb(color)


# ------------------------------------------------------------------ 빌드
def build():
    prs = Presentation()
    prs.slide_width, prs.slide_height = Inches(W), Inches(H)
    theme(prs)
    L = list(prs.slide_layouts)
    BODY_SRC = [p for p in L[1].placeholders if p.placeholder_format.type == T_OBJ][0]
    TITLE_SRC = [p for p in L[5].placeholders if p.placeholder_format.type == T_TITLE][0]
    SLDNUM_SRC = [p for p in L[5].placeholders if p.placeholder_format.type == T_SLDNUM][0]

    def tmp():
        return prs.slides.add_slide(L[6])

    def bake(t, layout):
        """임시 슬라이드에 그린 도형을 레이아웃 배경 쪽(개체 틀 앞)으로 옮기고 임시 슬라이드 삭제."""
        tree = layout.shapes._spTree
        first_ph = next((el for el in tree.iterchildren() if el.find(".//" + qn("p:ph")) is not None), None)
        for sh in list(t.shapes):
            el = sh._element; el.getparent().remove(el)
            (first_ph.addprevious(el) if first_ph is not None else tree.append(el))
        lst = prs.slides._sldIdLst; last = lst[-1]
        prs.part.drop_rel(last.rId); lst.remove(last)

    def footer(t, dark=False):
        if dark:
            return
        box(t, 0, 5.407, W, 0.218, fill=FOOT)
        text(t, 0.2, 5.407, 6.5, 0.218, COURSE + ("   ·   " + COPY if COPY else ""), 8, FOOT_T, anchor="m")

    def sldnum(layout, color=FOOT_T):
        ph = [p for p in layout.placeholders if p.placeholder_format.type == T_SLDNUM]
        ph = ph[0] if ph else clone_ph(SLDNUM_SRC, layout, 12, "슬라이드 번호", "sldNum")
        ph_style(ph, 9.2, 5.407, 0.6, 0.218, 9, color, False, "r")

    # master: 새 레이아웃을 만들어도 어색하지 않도록 기본 위치 · 글꼴 정리
    ms = prs.slide_master
    for p in ms.placeholders:
        k = p.placeholder_format.type
        if k == T_TITLE:
            ph_style(p, 0.3, 0.18, 9.42, 0.5, 21, ACCENT)
        elif k == T_BODY:
            ph_style(p, M, TOP, CW, 3.9, 14, BODY, False, "l", "t")
        elif k in (T_FTR, T_DT):
            p.left, p.top, p.width, p.height = Inches(0.2), Inches(5.42), Inches(3), Inches(0.19)
        elif k == T_SLDNUM:
            ph_style(p, 9.2, 5.407, 0.6, 0.218, 9, FOOT_T, False, "r")

    # ---- 1. 표지
    lay = L[0]; lay.name = "LB 표지"; bg(lay, BG)
    t = tmp()
    box(t, 5.9, 0.95, 5.6, 5.6, fill="E6E8FE", shape=MSO_SHAPE.OVAL)      # 오른쪽 아래 큰 원 (장식)
    box(t, 6.9, 1.95, 3.6, 3.6, fill="DCDFFD", shape=MSO_SHAPE.OVAL)
    box(t, 0, 0, W, 0.08, fill=ACCENT)
    box(t, 0.45, 3.06, 0.6, 0.05, fill=ACCENT)
    text(t, 0.45, 5.2, 6, 0.25, COPY, 8, "9CA3AF", anchor="m")
    bake(t, lay); strip(lay, (T_CTITLE, T_SUB, T_SLDNUM))
    for ph in lay.placeholders:
        k = ph.placeholder_format.type
        if k == T_CTITLE:
            ph_style(ph, 0.45, 1.25, 6.2, 1.7, 34, DEEP, True, "l", "b"); prompt(ph, "강의 제목을 입력하세요")
        elif k == T_SUB:
            ph_style(ph, 0.45, 3.25, 6.0, 0.75, 15, INK, False, "l", "t"); prompt(ph, "부제 · 한 줄 설명")
        elif k == T_SLDNUM:
            ph._element.getparent().remove(ph._element)
    p = clone_ph(BODY_SRC, lay, 20, "기관 · 과정 태그")
    ph_style(p, 0.45, 0.62, 3.6, 0.38, 12, WHITE, True, "c", fill=ACCENT, geom="roundRect", ins=0.15); prompt(p, "기관 · 과정명 태그")
    p = clone_ph(BODY_SRC, lay, 21, "날짜 · 강사")
    ph_style(p, 0.45, 4.35, 5.0, 0.7, 12, BODY, False, "l", "b"); prompt(p, "2026. 00. 00 · 장소\n강사 김경훈 (Kyeonghun Kim)")
    p = clone_ph(BODY_SRC, lay, 22, "표지 그림", "pic")
    ph_style(p, 6.55, 1.0, 3.1, 3.4, 12, MUTED, False, "c"); prompt(p, "표지 그림 (선택)")

    # ---- 2. 목차
    lay = L[3]; lay.name = "LB 목차"; bg(lay, BG2)
    t = tmp()
    box(t, 0, 0, 3.3, H, fill=ACCENT)
    text(t, 0.4, 1.08, 2.5, 0.7, "목차", 38, WHITE, True)
    text(t, 0.42, 1.92, 2.5, 0.3, "CONTENTS", 13, SOFT)
    bake(t, lay); strip(lay, (T_SLDNUM,)); sldnum(lay, "9CA3AF")

    # ---- 3. 구역
    lay = L[2]; lay.name = "LB 구역"; bg(lay, WHITE)
    t = tmp()
    box(t, 4.1, 2.72, 1.8, 0.06, fill=ACCENT)
    footer(t)
    bake(t, lay); strip(lay, (T_TITLE, T_SLDNUM))
    for ph in lay.placeholders:
        if ph.placeholder_format.type == T_TITLE:
            ph_style(ph, 0.7, 2.86, 8.6, 0.85, 34, ACCENT, True, "c"); prompt(ph, "구역 제목")
    p = clone_ph(BODY_SRC, lay, 20, "구역 번호")
    ph_style(p, 3.5, 1.5, 3.0, 1.15, 80, ACCENT, True, "c", "b", font=FONT); prompt(p, "01")
    sldnum(lay)

    # ---- 4. 본문 (헤드라인)
    def body_chrome(lay):
        t = tmp()
        ln = t.shapes.add_connector(1, Inches(0.22), Inches(0.7), Inches(9.78), Inches(0.7))
        ln.line.color.rgb = rgb(ACCENT); ln.line.width = Pt(2.5)
        footer(t)
        bake(t, lay)
        for ph in lay.placeholders:
            if ph.placeholder_format.type == T_TITLE:
                ph_style(ph, 0.3, 0.18, 9.42, 0.5, 21, ACCENT); prompt(ph, "1. 큰 목차 - 1-1 작은 목차")

    lay = L[5]; lay.name = "LB 본문 (헤드라인)"; bg(lay, WHITE)
    body_chrome(lay); strip(lay, (T_TITLE, T_SLDNUM))
    p = clone_ph(BODY_SRC, lay, 20, "헤드라인")
    ph_style(p, 0.26, 0.8, 9.46, 0.34, 14, INK, False, "l", font=FONT_SB); prompt(p, "✔ 이 장의 핵심 메시지 한 문장")
    sldnum(lay)

    # ---- 5. 본문 (자유)
    lay = L[1]; lay.name = "LB 본문 (자유)"; bg(lay, WHITE)
    body_chrome(lay); strip(lay, (T_TITLE, T_OBJ, T_SLDNUM))
    for ph in lay.placeholders:
        if ph.placeholder_format.type == T_OBJ:
            ph_style(ph, M, 0.95, CW, 4.3, 14, BODY, False, "l", "t"); prompt(ph, "내용 · 표 · 그림 (넓은 영역)")
    sldnum(lay)

    # ---- 6. 마무리
    lay = L[4]; lay.name = "LB 마무리"; bg(lay, ACCENT)
    t = tmp()
    box(t, 4.55, 3.28, 0.9, 0.05, fill=SOFT)
    text(t, 0.3, 5.2, 9.4, 0.25, COPY, 8, SOFT, align="c", anchor="m")
    bake(t, lay); strip(lay, (T_TITLE,))
    for ph in lay.placeholders:
        if ph.placeholder_format.type == T_TITLE:
            ph_style(ph, 0.7, 2.0, 8.6, 1.15, 44, WHITE, True, "c"); prompt(ph, "감사합니다")
    p = clone_ph(BODY_SRC, lay, 20, "연락처")
    ph_style(p, 0.7, 3.48, 8.6, 0.6, 13, "E3E4FF", False, "c", "t"); prompt(p, "질문 · 연락처 (선택)")

    # ---- 7. 빈 화면
    lay = L[6]; lay.name = "LB 빈 화면"; bg(lay, WHITE)
    t = tmp(); footer(t); bake(t, lay); strip(lay, (T_SLDNUM,)); sldnum(lay)

    keep = [L[0], L[3], L[2], L[5], L[1], L[4], L[6]]
    for l in list(prs.slide_layouts):
        if l not in keep:
            prs.slide_layouts.remove(l)
    lst = ms._element.find(qn("p:sldLayoutIdLst"))
    els = {ms.part.related_part(e.get(qn("r:id"))): e for e in lst}
    for l in keep:
        e = els[l.part]; lst.remove(e); lst.append(e)
    return prs


# ------------------------------------------------------------------ 안내 · 예시 슬라이드
def samples(prs):
    Lm = {l.name: l for l in prs.slide_layouts}

    def new(name):
        s = prs.slides.add_slide(Lm[name]); pin(s); slide_number(s); return s

    # 1 표지
    s = new("LB 표지")
    put(s, 0, "강의 제목을 입력하세요\n두 줄까지 괜찮습니다"); put(s, 1, "부제 또는 한 줄 설명 (예: 실무에 바로 쓰는 생성형 AI)")
    put(s, 20, "기관명 · 과정명"); put(s, 21, "2026. 00. 00 · 장소\n강사 김경훈 (Kyeonghun Kim)")
    put(s, 22, "")   # 그림 없는 예시: 개체 틀 제거

    # 2 목차
    s = new("LB 목차")
    toc_rows(s, ["템플릿 안내", "색 · 글꼴 기준", "본문 예시 ① 표 + 카드", "본문 예시 ② 지표 카드", "본문 예시 ③ 단계 흐름"])

    # 3 쓰는 법
    s = new("LB 본문 (헤드라인)")
    put(s, 0, "0. 템플릿 안내 - 이 템플릿 쓰는 법"); put(s, 20, "✔ [홈] → [새 슬라이드]에서 ‘LB’ 레이아웃을 고르면 제목 · 밑줄 · 하단 바가 자동으로 붙습니다")
    rows = [["LB 표지", "첫 장", "왼쪽 위 태그에 기관 · 과정명, 오른쪽 그림은 선택"],
            ["LB 목차", "둘째 장", "번호 줄을 복사해 늘리고 줄이기 (최대 6줄)"],
            ["LB 구역", "큰 목차가 바뀔 때", "큰 번호 01, 02 … + 아래 칩에 소목차"],
            ["LB 본문 (헤드라인)", "대부분의 본문", "제목 ‘1. 큰 목차 - 1-1 작은 목차’ + ✔ 핵심 메시지"],
            ["LB 본문 (자유)", "표 · 그림이 큰 장", "헤드라인 없이 내용 영역을 넓게"],
            ["LB 마무리 · 빈 화면", "끝 장 · 휴식 · 전체 그림", "인디고 배경 / 하단 바만 남김"]]
    table(s, M, 1.3, CW, ["레이아웃", "언제 쓰나", "규칙"], rows, [2.3, 2.1, 5.0], fs=11, rowh=0.4)
    note(s, "• 하단 바의 강의명은 [보기] → [슬라이드 마스터]에서 한 번만 고치면 모든 장에 반영됩니다.  • 슬라이드 번호가 안 보이면 [삽입] → [머리글/바닥글] → 슬라이드 번호", 4.25)
    text(s, M, 4.55, CW, 0.6, [[("코드로 만들기  ", {"bold": True, "color": ACCENT}), ("lib.py 의 Deck() 으로 같은 레이아웃 · 카드 · 표를 python-pptx 코드로 만들 수 있습니다 (README 참고).", {})]], 10.5, BODY)

    # 4 색 · 글꼴
    s = new("LB 본문 (헤드라인)")
    put(s, 0, "0. 템플릿 안내 - 색 · 글꼴 · 여백 기준"); put(s, 20, "✔ 인디고는 구조와 강조, 연보라는 카드 배경, 회색은 보조 — 이 세 가지로 대부분 해결됩니다")
    sw = [("인디고", ACCENT, "제목 · 밑줄 · 번호 · 강조"), ("딥 네이비", DEEP, "표지 제목"), ("연보라", TINT, "카드 · 칩 배경"), ("라벤더", BG2, "목차 · 표지 배경"),
          ("표 머리글", THEAD, "표 첫 줄"), ("회색 카드", GRAY, "문제 · 보조 상자"), ("코랄", CORAL, "포인트 (한 장 한 번)"), ("빨강", BAD, "주의 · 틀린 예")]
    for i, (n, c, u) in enumerate(sw):
        r, cc = divmod(i, 4); x = M + cc * 2.38; y = 1.35 + r * 1.1
        box(s, x, y, 0.72, 0.72, fill=c, line=LINE, radius=0.1)
        text(s, x + 0.84, y + 0.02, 1.5, 0.25, n, 11, INK, True)
        text(s, x + 0.84, y + 0.27, 1.5, 0.2, "#" + c, 8.5, MUTED)
        text(s, x + 0.84, y + 0.46, 1.5, 0.3, u, 8.5, MUTED, spacing=1.0)
    box(s, M, 3.65, CW, 1.4, fill=TINT, radius=0.12)
    text(s, M + 0.25, 3.78, CW - 0.5, 1.2, [
        [("글꼴  ", {"bold": True, "color": ACCENT}), ("Noto Sans KR — 제목 21pt 굵게 · 헤드라인 14pt SemiBold · 본문 11–14pt · 표 10–12pt · 주석 8.5pt", {})],
        [("여백  ", {"bold": True, "color": ACCENT}), ("좌우 0.28in · 내용은 1.3in(헤드라인 아래)부터 5.25in(하단 바 위)까지", {})],
        [("모양  ", {"bold": True, "color": ACCENT}), ("카드는 둥근 모서리 · 그림자 없음 · 테두리 없음 · 표는 가로선만", {})],
        [("저작권  ", {"bold": True, "color": ACCENT}), (COPY + " (하단 바에 자동 표시)", {})]], 11, BODY, spacing=1.45)

    # 5 구역
    s = new("LB 구역")
    put(s, 0, "본문 예시 모음"); put(s, 20, "01")
    chips(s, ["1-1  표 + 카드", "1-2  지표 카드", "1-3  단계 흐름"], 4.03)

    # 6 표 + 카드
    s = new("LB 본문 (헤드라인)")
    put(s, 0, "1. 본문 예시 - 1-1 표 + 카드"); put(s, 20, "✔ 왼쪽은 개요 표와 문제, 오른쪽은 구조 띠 + 카드 3장")
    table(s, M, 1.31, 4.31, ["구분", "내용"], [["강의명", "실무에 바로 쓰는 생성형 AI"], ["대상", "현업 실무자 30명"], ["일정", "2026. 00. 00 ~ 00. 00 (주 1회)"],
                                              ["시간", "회당 3시간 · 총 4회"], ["준비물", "노트북 · ChatGPT 계정"]], [1.1, 3.2], fs=10.5, rowh=0.4)
    bullets_box(s, M, 3.89, 4.31, 1.28, "이 강의가 푸는 문제", ["도구는 많지만 업무에 어떻게 붙일지 모름", "결과물 품질을 판단할 기준이 없음", "보안 · 비용 걱정으로 시작을 못 함"], size=10.5)
    banner(s, 4.86, 1.31, 4.86, 0.56, "핵심 구조 한 줄 요약", "부가 설명 · 조건 · 범위")
    for i, (tt, tg, b) in enumerate([("모듈 1 · 개념", "30분", "핵심 개념과 용어를 그림 하나로 정리"),
                                     ("모듈 2 · 실습", "90분", "내 업무 자료로 직접 따라 하기"),
                                     ("모듈 3 · 적용", "60분", "팀에 가져갈 체크리스트 만들기")]):
        card(s, 4.86, 2.03 + i * 1.06, 4.86, 0.92, tt, b, tg, size=11)

    # 7 지표 카드
    s = new("LB 본문 (헤드라인)")
    put(s, 0, "1. 본문 예시 - 1-2 지표 카드"); put(s, 20, "✔ 숫자는 크게, 기준은 작게 — 카드 한 장에 지표 하나")
    summary_chips(s, [("3개", "지표 모두 목표 충족"), ("88.3%", "평균 달성률"), ("2배", "작업 속도")])
    for i, (n, v, sub, nt) in enumerate([("품질 점수", "88.3%", "목표 80% 이상", "평가자 2명 · 200건 기준"),
                                         ("작업 시간", "36.5초", "기존 대비 96.7% 단축", "동일 문서 10건 평균"),
                                         ("만족도", "4.56", "5점 만점 · 응답 12명", "사후 설문 (2026. 00)")]):
        kpi(s, M + i * 3.17, 1.62, 3.1, 1.9, n, v, sub, note=nt)
    box(s, M, 3.72, CW, 1.3, fill=GRAY, radius=0.12)
    text(s, M + 0.25, 3.85, CW - 0.5, 1.1, [[("해석  ", {"bold": True, "color": ACCENT}), ("세 지표 모두 기준을 넘었고, 작업 시간 단축이 가장 큽니다.", {})],
                                           [("다음  ", {"bold": True, "color": ACCENT}), ("품질 점수 10% 추가 개선을 위해 예시 데이터를 늘립니다.", {})]], 11.5, BODY, spacing=1.5)
    note(s, "※ 수치는 예시입니다. 출처 · 기준일은 이 자리에 작게 적습니다.")

    # 8 단계 흐름
    s = new("LB 본문 (헤드라인)")
    put(s, 0, "1. 본문 예시 - 1-3 단계 흐름"); put(s, 20, "✔ 데이터 준비 → 모델 선택 → 서비스 연결 → 검증, 4단계로 진행합니다")
    steps(s, M, 1.4, CW, 2.2, [("데이터 준비", "업무 문서 모으기\n개인정보 지우기\n질문 · 답 예시 50개"),
                              ("모델 선택", "용도별 모델 비교\n비용 · 속도 · 품질\n하나로 결정"),
                              ("서비스 연결", "사내 도구와 연결\n프롬프트 정리\n권한 설정"),
                              ("검증", "실사용자 테스트\n지표 측정\n개선 반영")])
    pill(s, M, 3.85, 1.0, 0.32, "담당", size=10)
    text(s, M + 1.15, 3.85, CW - 1.2, 0.32, "강사 1명 · 조교 1명 · 참가자 팀별 3–4명", 11, BODY, anchor="m")
    pill(s, M, 4.3, 1.0, 0.32, "결과물", size=10)
    text(s, M + 1.15, 4.3, CW - 1.2, 0.32, "팀별 시연 3분 + 적용 계획 1장", 11, BODY, anchor="m")

    # 9 자유
    s = new("LB 본문 (자유)")
    put(s, 0, "1. 본문 예시 - 1-4 큰 그림 · 표 (자유 배치)")
    put(s, 1, "")
    box(s, M, 0.95, CW, 4.25, fill=BG, line=SOFT, radius=0.12)
    text(s, M, 0.95, CW, 4.25, [[("그림 · 스크린샷 · 큰 표 자리", {"bold": True, "color": ACCENT, "size": 16})], "헤드라인 없이 제목 아래 전체를 씁니다"], 12, MUTED, align="c", anchor="m", spacing=1.6)

    # 10 마무리
    s = new("LB 마무리")
    put(s, 0, "감사합니다"); put(s, 20, "질문 · 연락처 (선택)")


if __name__ == "__main__":
    prs = build()
    samples(prs)
    cp = prs.core_properties; cp.author = "인트윈"; cp.title = "검토 의견서 기본 레이아웃"
    prs.save(OUT)
    print("saved", OUT, len(prs.slides), "slides")

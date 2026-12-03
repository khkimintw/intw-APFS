# -*- coding: utf-8 -*-
"""검토 의견서 기본 PPT 양식 만들기 (LightBlue 레이아웃 · Noto Sans KR).

    python3 make_template.py   # base-lightblue.pptx (레이아웃 7종) 다시 만들기
    python3 build.py ../../public/templates/investor-review-template.pptx ../../public/brand/intween-logo.png

채우는 규칙 (modules/investorReview.js):
  {{COMPANY}} {{ROUND}} {{IR_DATE}} {{DATE}} {{CONSULTANT}} {{INVESTOR_COUNT}} {{AVG_SCORE}} {{FOLLOWUP_YES}}
  투자사 n번: {{INVESTOR_n}} {{SCORE_n}} {{FOLLOWUP_n}} {{OPINION_n}} {{REQUEST_n}}
  SLOT_n_* 이름의 도형은 투자사가 n곳보다 적으면 지워지고, COMMENT_PAGE 표시가 있는 장에 남은 칸이 없으면 장째 빠집니다.
  쪽 번호는 레이아웃의 슬라이드 번호 칸이라 자동으로 다시 매겨집니다.
"""
import sys
from pptx.util import Inches
from lib import *

CAPACITY, PER_PAGE = 8, 2
OUT = sys.argv[1] if len(sys.argv) > 1 else "investor-review-template.pptx"
LOGO = sys.argv[2] if len(sys.argv) > 2 else None


def named(shape, name):
    shape._element.xpath("./*[1]/p:cNvPr")[0].set("name", name)
    return shape


d = Deck()

# 1. 표지
s = d.cover("{{COMPANY}}\nIR 투자사 검토 의견서", "{{ROUND}} 농식품 투자 IR  ·  발표 {{IR_DATE}}",
            tag="농업정책보험금융원 투자 전 지원사업", info="작성 {{DATE}}\n담당 컨설턴트 {{CONSULTANT}}  ·  인트윈")
put(s, 22, "")
if LOGO:
    s.shapes.add_picture(LOGO, Inches(8.35), Inches(0.55), height=Inches(0.62))

# 2. 평가 요약
s = d.body("1. 투자사 평가 요약", "✔ 참여 투자사 {{INVESTOR_COUNT}}곳 중 {{FOLLOWUP_YES}}곳이 후속 미팅을 희망했습니다")
kw = (CW - 0.3) / 3
for i, (name, value, sub) in enumerate([("참여 투자사", "{{INVESTOR_COUNT}}곳", "검토 의견서 기준"),
                                        ("평균 점수", "{{AVG_SCORE}}", "숫자로 적힌 점수 평균"),
                                        ("후속 미팅 희망", "{{FOLLOWUP_YES}}곳", "‘희망’으로 표시한 투자사")]):
    x = M + i * (kw + 0.15)
    box(s, x, 1.3, kw, 0.92, fill=TINT, radius=0.12)
    text(s, x + 0.2, 1.4, kw - 0.4, 0.25, name, 10.5, INK, True)
    text(s, x + 0.2, 1.4, kw - 0.4, 0.25, sub, 8.5, MUTED, align="r")
    text(s, x + 0.2, 1.66, kw - 0.4, 0.48, value, 24, ACCENT, True)
rows = [[str(n), "{{INVESTOR_%d}}" % n, "{{SCORE_%d}}" % n, "{{FOLLOWUP_%d}}" % n] for n in range(1, CAPACITY + 1)]
table(s, M, 2.38, CW, ["#", "투자사", "평가 점수", "후속 미팅 의향"], rows, [0.6, 4.6, 1.9, 2.3], fs=10.5, rowh=0.3,
      first_bold=False, aligns=["c", "l", "c", "c"])
note(s, "※ 점수와 의향은 농금원 검토 의견서 원문을 옮긴 값입니다. 자세한 의견은 다음 장부터 투자사별로 정리했습니다.", 5.12)

# 3~6. 투자사별 의견 (한 장에 2곳)
cw, gap, y0, ch = (CW - 0.24) / 2, 0.24, 1.3, 3.72
for page in range(CAPACITY // PER_PAGE):
    s = d.body("2. 투자사별 의견", "✔ 투자사가 남긴 점수 · 후속 미팅 의향 · 종합 의견 · 보완 요청을 원문 그대로 옮겼습니다")
    named(text(s, 0, 0, 0.1, 0.1, " ", 1, WHITE), "COMMENT_PAGE")
    for j in range(PER_PAGE):
        n = page * PER_PAGE + j + 1
        x = M + j * (cw + gap)
        tag = "SLOT_%d_" % n
        named(box(s, x, y0, cw, ch, fill=WHITE, line=SOFT, radius=0.12, lw=1), tag + "card")
        named(box(s, x, y0, cw, 0.62, fill=TINT, radius=0.12), tag + "head")
        named(box(s, x, y0 + 0.4, cw, 0.22, fill=TINT), tag + "headfix")
        named(text(s, x + 0.2, y0, cw - 1.5, 0.62, "{{INVESTOR_%d}}" % n, 13, INK, True, anchor="m"), tag + "name")
        named(pill(s, x + cw - 1.18, y0 + 0.16, 1.0, 0.3, "{{SCORE_%d}}" % n, fill=ACCENT, color=WHITE, size=11), tag + "score")
        named(text(s, x + 0.2, y0 + 0.74, cw - 0.4, 0.24,
                   [[("후속 미팅  ", {"bold": True, "color": ACCENT}), ("{{FOLLOWUP_%d}}" % n, {"bold": True, "color": INK})]], 10.5), tag + "follow")
        named(text(s, x + 0.2, y0 + 1.08, cw - 0.4, 0.22, "종합 의견", 9.5, MUTED, True), tag + "oplabel")
        named(text(s, x + 0.2, y0 + 1.32, cw - 0.4, 1.5, "{{OPINION_%d}}" % n, 11, BODY, spacing=1.35), tag + "opinion")
        named(box(s, x + 0.16, y0 + ch - 0.84, cw - 0.32, 0.68, fill=GRAY, radius=0.08), tag + "reqbg")
        named(text(s, x + 0.32, y0 + ch - 0.78, cw - 0.64, 0.58,
                   [[("보완 요청", {"bold": True, "color": ACCENT, "size": 9.5})], [("{{REQUEST_%d}}" % n, {})]], 9.5, BODY, spacing=1.25, anchor="m"), tag + "request")

# 7. 다음 단계
s = d.body("3. 다음 단계", "✔ 보완 요청을 반영하고, 후속 미팅을 희망한 투자사와 일정을 잡습니다")
steps(s, M, 1.45, CW, 1.55, [("의견 정리", "투자사별 보완 요청을\n사업계획서 · IR 자료에 반영"),
                             ("후속 미팅", "‘희망’ 투자사와의 일정 조율은\n담당 컨설턴트가 지원"),
                             ("자료 회신", "보완한 IR 자료를\n인트윈(sasurae@intw.co.kr)으로 회신")])
box(s, M, 3.3, CW, 0.56, fill=TINT, radius=0.1)
text(s, M + 0.25, 3.3, CW - 0.5, 0.56, [[("문의  ", {"bold": True, "color": ACCENT}),
                                          ("담당 컨설턴트 {{CONSULTANT}}  ·  인트윈 투자 전 지원사업 운영팀", {"color": INK})]], 11.5, anchor="m")

# 8. 마무리
d.end("감사합니다", "{{COMPANY}}의 다음 단계를 인트윈이 함께 준비하겠습니다")

d.save(OUT, "IR 투자사 검토 의견서")
print("saved", OUT, len(d.prs.slides._sldIdLst), "slides")

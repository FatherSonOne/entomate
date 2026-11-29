"""Build the public User's Guide PDF from the interactive guide.

Run with Python (reportlab installed) and Node.js 22.18 or later.
"""

import json
import re
import subprocess
from datetime import date
from html import escape
from pathlib import Path

import reportlab
from reportlab import rl_config
from reportlab.lib import colors
from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import ParagraphStyle
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import (
    Image, KeepTogether, PageBreak, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle,
)


FRONTEND = Path(__file__).resolve().parent.parent
PUBLIC = FRONTEND / "public"
OUTPUT = PUBLIC / "assets" / "entomate-users-guide.pdf"
INK = colors.HexColor("#1d1e28")
SECONDARY = colors.HexColor("#4d4e5c")
ACCENT = colors.HexColor("#a7143e")
LINE = colors.HexColor("#ddd6d8")
BODY_WIDTH = 500
FONT_DIR = Path(reportlab.__file__).with_name("fonts")
pdfmetrics.registerFont(TTFont("Guide", str(FONT_DIR / "Vera.ttf")))
pdfmetrics.registerFont(TTFont("Guide Bold", str(FONT_DIR / "VeraBd.ttf")))
pdfmetrics.registerFontFamily("Guide", normal="Guide", bold="Guide Bold")
STYLES = {
    "title": ParagraphStyle("title", fontName="Guide Bold", fontSize=35, leading=38, textColor=INK),
    "group": ParagraphStyle("group", fontName="Guide Bold", fontSize=12, leading=16, textColor=ACCENT, spaceAfter=8, keepWithNext=True),
    "chapter": ParagraphStyle("chapter", fontName="Guide Bold", fontSize=12, leading=16, textColor=ACCENT, spaceBefore=21, keepWithNext=True),
    "heading": ParagraphStyle("heading", fontName="Guide Bold", fontSize=18, leading=22, textColor=INK, spaceBefore=11, spaceAfter=6, keepWithNext=True),
    "sub": ParagraphStyle("sub", fontName="Guide Bold", fontSize=11, leading=14, textColor=INK, spaceBefore=9, spaceAfter=4, keepWithNext=True),
    "body": ParagraphStyle("body", fontName="Guide", fontSize=10, leading=13.7, textColor=INK, spaceAfter=6),
    "step": ParagraphStyle("step", fontName="Guide", bulletFontName="Guide", fontSize=10, leading=13.7, leftIndent=19, bulletIndent=0, textColor=INK, spaceAfter=3),
    "caption": ParagraphStyle("caption", fontName="Guide", fontSize=8.8, leading=11.6, textColor=SECONDARY, spaceBefore=4, spaceAfter=8),
    "link": ParagraphStyle("link", fontName="Guide", fontSize=10.5, leading=14, textColor=ACCENT, spaceAfter=3),
}
PRINT_GLYPHS = str.maketrans({"⌘": "Cmd", "↵": "Enter", "→": " to ", "↑": "Up", "↓": "Down", "▶": "Play", "◀": "Back"})


def safe(value):
    return escape(re.sub(r"⌘(?=\S)", "Cmd+", value).translate(PRINT_GLYPHS))


def paragraph(value, style="body"):
    return Paragraph(safe(value), STYLES[style])


def steps(items):
    return [Paragraph(safe(step), STYLES["step"], bulletText=f"{number}.")
            for number, step in enumerate(items, start=1)]


def load_guide():
    result = subprocess.run(
        ["node", "--input-type=module", "-e", """
            import * as guide from './src/components/UsersGuide/guideData.js'
            import { GUIDE_SHOTS } from './src/components/UsersGuide/guideShots.ts'
            console.log(JSON.stringify({ ...guide, shots: GUIDE_SHOTS }))
        """],
        cwd=FRONTEND, check=True, capture_output=True, encoding="utf-8",
    )
    return json.loads(result.stdout)


def screenshot(section_id, shots):
    shot = shots.get(section_id)
    if not shot:
        return []
    path = PUBLIC / "guide" / f"{section_id}-light.webp"
    scale = min(BODY_WIDTH / shot["w"], 265 / shot["h"])
    picture = Image(str(path), width=shot["w"] * scale, height=shot["h"] * scale, hAlign="LEFT")
    return [KeepTogether([Spacer(1, 5), picture, paragraph(shot["caption"], "caption")])]


class GuideDocument(SimpleDocTemplate):
    def afterFlowable(self, flowable):
        key = getattr(flowable, "guide_key", None)
        if key:
            self.canv.addOutlineEntry(flowable.getPlainText(), key)


class GuideHeading(Paragraph):
    def __init__(self, value, key):
        super().__init__(safe(value), STYLES["heading"])
        self.guide_key = key

    def draw(self):
        self.canv.bookmarkHorizontal(self.guide_key, 0, self.height)
        super().draw()


def page_furniture(canvas, doc):
    canvas.setStrokeColor(LINE)
    canvas.line(50, 42, 562, 42)
    canvas.setFillColor(SECONDARY)
    canvas.setFont("Guide", 9)
    canvas.drawString(50, 28, "Entomate User’s Guide")
    canvas.drawRightString(562, 28, str(doc.page))


def cover(data, sections):
    columns = [[], []]
    for index, category in enumerate(data["CATEGORIES"]):
        column = columns[index // 3]
        column.append(paragraph(category["label"], "group"))
        for key in category["ids"]:
            column.append(Paragraph(f'<link href="#{key}">{safe(sections[key]["title"])}</link>', STYLES["link"]))
        column.append(Spacer(1, 11))
    columns[1].append(Paragraph('<link href="#whats-new">What’s new</link>', STYLES["link"]))
    contents = Table([columns], colWidths=[250, 250], hAlign="LEFT")
    contents.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"), ("LEFTPADDING", (0, 0), (-1, -1), 0)]))
    updated = date.fromisoformat(data["guideUpdated"])
    return [
        Spacer(1, 29),
        paragraph("ENTOMATE", "group"),
        paragraph("User’s Guide", "title"),
        Spacer(1, 14),
        paragraph("Record and review meetings, find answers in your workspace, and follow through on decisions."),
        paragraph(f"Updated {updated:%B} {updated.day}, {updated.year}", "caption"),
        Paragraph('<link href="https://entomate.logosvision.org/users-guide">Open the web guide</link>', STYLES["link"]),
        Spacer(1, 24),
        paragraph("Contents", "heading"),
        contents,
        paragraph("Screenshots show sample workspaces. Available controls depend on your role and recording setup.", "caption"),
    ]


def section_body(section, data):
    key = section["id"]
    story = [GuideHeading(section["title"], key), paragraph(section["summary"])]
    story.extend(steps(section.get("steps", [])))
    story.extend(screenshot(key, data["shots"]))
    for sub in section.get("subsections", []):
        story.append(paragraph(sub["title"], "sub"))
        if sub.get("description"):
            story.append(paragraph(sub["description"]))
        story.extend(steps(sub.get("steps", [])))
        if sub.get("note"):
            story.append(paragraph(sub["note"], "caption"))
        story.extend(screenshot(sub["id"], data["shots"]))
    if key == "keyboard-shortcuts":
        rows = [[paragraph("Keys", "sub"), paragraph("What they do", "sub")]]
        rows.extend([paragraph(" + ".join(entry["keys"])), paragraph(entry["label"])] for entry in data["SHORTCUTS"])
        table = Table(rows, colWidths=[125, 375], repeatRows=1)
        table.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"), ("LINEBELOW", (0, 0), (-1, 0), 0.7, LINE)]))
        story.append(table)
    for use_case in section.get("useCases", []):
        story.append(paragraph(use_case["title"], "sub"))
        story.append(paragraph(use_case["scenario"]))
        story.extend(steps(use_case.get("steps", [])))
    for tip in section.get("tips", []):
        story.append(Paragraph(f"<b>Tip</b> · {safe(tip)}", STYLES["body"]))
    return story


def main():
    rl_config.useA85 = 0
    data = load_guide()
    sections = {section["id"]: section for section in data["guideSections"]}
    story = cover(data, sections) + [PageBreak()]
    for category in data["CATEGORIES"]:
        story.append(paragraph(category["label"].upper(), "chapter"))
        for key in category["ids"]:
            story.extend(section_body(sections[key], data))
    story.append(GuideHeading("What’s new", "whats-new"))
    release_date = max(change["date"] for change in data["GUIDE_CHANGES"])
    for change in data["GUIDE_CHANGES"]:
        if change["date"] != release_date:
            continue
        key = change["section"]
        story.append(Paragraph(
            f'<link href="#{key}" color="{ACCENT.hexval()}">{safe(sections[key]["title"])}</link>'
            f' · {safe(change["text"])}', STYLES["body"],
        ))
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    document = GuideDocument(
        str(OUTPUT), pagesize=letter, title="Entomate User’s Guide", author="Entomate",
        leftMargin=50, rightMargin=50, topMargin=49, bottomMargin=56,
    )
    document.build(story, onFirstPage=page_furniture, onLaterPages=page_furniture)
    print(f"Wrote {OUTPUT}")


if __name__ == "__main__":
    main()

"""Build the public User's Guide PDF from the interactive guide.

Run with Python (reportlab installed) and Node.js 22.18 or later.
"""

import json
import re
import subprocess
from datetime import date
from html import escape
from pathlib import Path
from xml.etree import ElementTree

from reportlab import rl_config
from reportlab.graphics import renderPDF
from reportlab.graphics.shapes import Drawing, Group
from reportlab.graphics.svgpath import SvgPath
from reportlab.lib import colors
from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.utils import ImageReader
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import (
    Flowable, Image, KeepTogether, PageBreak, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle,
)


FRONTEND = Path(__file__).resolve().parent.parent
PUBLIC = FRONTEND / "public"
OUTPUT = PUBLIC / "assets" / "entomate-users-guide.pdf"
PAGE_WIDTH, PAGE_HEIGHT = letter
MARGIN = 52
BODY_WIDTH = PAGE_WIDTH - 2 * MARGIN - 12  # Platypus's frame insets are 6 pt each.
INK = colors.HexColor("#151316")
SECONDARY = colors.HexColor("#51474d")
ACCENT = colors.HexColor("#a30036")
LINE = colors.HexColor("#d5c9cf")
PAPER = colors.HexColor("#fcfbf9")
MASTHEAD = colors.HexColor("#141215")
MASTHEAD_INK = colors.HexColor("#f8f0f2")
MASTHEAD_MUTED = colors.HexColor("#d6cacf")
MASTHEAD_ACCENT = colors.HexColor("#ff2d6b")
# Latin subsets of Inter, Syne and JetBrains Mono. The directory includes their licenses.
FONT_DIR = Path(__file__).with_name("guide-fonts")
for name, file in (("Guide", "Body"), ("Guide Bold", "BodyBold"), ("Guide Display", "Display"), ("Guide Mono", "Mono")):
    pdfmetrics.registerFont(TTFont(name, str(FONT_DIR / (file + ".ttf"))))
pdfmetrics.registerFontFamily("Guide", normal="Guide", bold="Guide Bold")
STYLES = {
    "group": ParagraphStyle("group", fontName="Guide Bold", fontSize=12, leading=16, textColor=ACCENT, spaceAfter=8, keepWithNext=True),
    "chapter": ParagraphStyle("chapter", fontName="Guide Mono", fontSize=10, leading=14, textColor=ACCENT, spaceBefore=21, keepWithNext=True),
    "heading": ParagraphStyle("heading", fontName="Guide Display", fontSize=18, leading=22, textColor=INK, spaceBefore=11, spaceAfter=6, keepWithNext=True),
    "sub": ParagraphStyle("sub", fontName="Guide Bold", fontSize=11, leading=14, textColor=INK, spaceBefore=9, spaceAfter=4, keepWithNext=True),
    "body": ParagraphStyle("body", fontName="Guide", fontSize=10, leading=13.7, textColor=INK, spaceAfter=6),
    "step": ParagraphStyle("step", fontName="Guide", bulletFontName="Guide Bold", bulletColor=ACCENT, fontSize=10, leading=13.7, leftIndent=19, bulletIndent=0, textColor=INK, spaceAfter=3),
    "caption": ParagraphStyle("caption", fontName="Guide", fontSize=8.8, leading=11.6, textColor=SECONDARY, spaceBefore=4, spaceAfter=8),
    "figure-label": ParagraphStyle("figure-label", fontName="Guide Mono", fontSize=8.3, leading=11, textColor=INK),
    "link": ParagraphStyle("link", fontName="Guide", fontSize=10.5, leading=14, textColor=ACCENT, spaceAfter=3),
    "cover-title": ParagraphStyle("cover-title", fontName="Guide Display", fontSize=56, leading=56, textColor=MASTHEAD_INK),
    "cover-description": ParagraphStyle("cover-description", fontName="Guide", fontSize=13.5, leading=20, textColor=MASTHEAD_MUTED),
}
PRINT_GLYPHS = str.maketrans({"⌘": "Cmd", "↵": "Enter", "→": " to ", "↑": "Up", "↓": "Down", "▶": "Play", "◀": "Back"})
MARK = ImageReader(str(PUBLIC / "brand" / "circuit-e-small.webp"))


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


class ScreenshotFrame(Flowable):
    """Keep the label, image, padding and caption on the same page."""

    spaceBefore = 8
    spaceAfter = 12
    inset = 15
    gap = 9

    def __init__(self, key, title, shot):
        super().__init__()
        self.path = PUBLIC / "guide" / f"{key}-light.webp"
        self.source_width = shot["w"]
        self.source_height = shot["h"]
        self.label = paragraph(title.upper(), "figure-label")
        self.caption = paragraph(shot["caption"], "caption")

    @property
    def portrait(self):
        return self.source_height > self.source_width

    def wrap(self, width, _height):
        self.width = width
        inner = width - 2 * self.inset
        scale = min(inner / self.source_width, 295 / self.source_height)
        self.picture = Image(str(self.path), self.source_width * scale, self.source_height * scale)
        _, self.label_height = self.label.wrap(inner, PAGE_HEIGHT)
        _, self.caption_height = self.caption.wrap(inner, PAGE_HEIGHT)
        self.height = 2 * (self.inset + self.gap) + self.label_height + self.picture.drawHeight + self.caption_height
        return self.width, self.height

    def draw(self):
        canvas = self.canv
        canvas.setFillColor(colors.white)
        canvas.setStrokeColor(LINE)
        canvas.setLineWidth(0.75)
        canvas.roundRect(0, 0, self.width, self.height, 8, stroke=1, fill=1)
        self.label.drawOn(canvas, self.inset, self.height - self.inset - self.label_height)
        picture_x = (self.width - self.picture.drawWidth) / 2
        picture_y = self.inset + self.caption_height + self.gap
        self.picture.drawOn(canvas, picture_x, picture_y)
        canvas.setLineWidth(0.5)
        canvas.rect(picture_x, picture_y, self.picture.drawWidth, self.picture.drawHeight, stroke=1, fill=0)
        self.caption.drawOn(canvas, self.inset, self.inset)


def screenshot(key, title, shots):
    shot = shots.get(key)
    return ScreenshotFrame(key, title, shot) if shot else None


def read_wordmark():
    source = ElementTree.parse(PUBLIC / "brand-lab/assets/logos/entomate-wordmark-white.svg").getroot()
    _, _, width, height = map(float, source.attrib["viewBox"].split())
    drawing = Drawing(width, height)
    paths = Group()
    paths.translate(0, height)
    paths.scale(1, -1)
    for node in source[0]:
        glyph = Group()
        offsets = node.attrib["transform"].removeprefix("translate(").removesuffix(")").split()
        glyph.translate(*map(float, offsets))
        glyph.add(SvgPath(
            node.attrib["d"], fillColor=None, strokeColor=MASTHEAD_INK,
            strokeWidth=8, strokeLineCap=1, strokeLineJoin=1,
        ))
        paths.add(glyph)
    drawing.add(paths)
    return drawing


WORDMARK = read_wordmark()


def draw_logo(canvas, x, top, mark_size):
    canvas.drawImage(MARK, x, PAGE_HEIGHT - top - mark_size, mark_size, mark_size, mask="auto")
    scale = mark_size * 3.32 / WORDMARK.width
    canvas.saveState()
    canvas.translate(x + mark_size * 1.22, PAGE_HEIGHT - top - (mark_size + WORDMARK.height * scale) / 2)
    canvas.scale(scale, scale)
    renderPDF.draw(WORDMARK, canvas, 0, 0)
    canvas.restoreState()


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


def page_background(canvas):
    canvas.setFillColor(PAPER)
    canvas.rect(0, 0, PAGE_WIDTH, PAGE_HEIGHT, fill=1, stroke=0)


def masthead(canvas, height):
    canvas.setFillColor(MASTHEAD)
    canvas.rect(0, PAGE_HEIGHT - height, PAGE_WIDTH, height, fill=1, stroke=0)
    canvas.setFillColor(MASTHEAD_ACCENT)
    canvas.rect(0, PAGE_HEIGHT - 4, PAGE_WIDTH, 4, fill=1, stroke=0)


def page_footer(canvas, doc):
    canvas.setStrokeColor(LINE)
    canvas.line(MARGIN, 42, PAGE_WIDTH - MARGIN, 42)
    canvas.setFillColor(SECONDARY)
    canvas.setFont("Guide", 9)
    canvas.drawString(MARGIN, 28, "Entomate User’s Guide")
    canvas.drawRightString(PAGE_WIDTH - MARGIN, 28, str(doc.page))


def page_furniture(canvas, doc):
    page_background(canvas)
    masthead(canvas, 65)
    draw_logo(canvas, MARGIN, 19, 27)
    canvas.setFillColor(MASTHEAD_MUTED)
    canvas.setFont("Guide Mono", 9)
    canvas.drawRightString(PAGE_WIDTH - MARGIN, PAGE_HEIGHT - 36, "USER GUIDE")
    page_footer(canvas, doc)


def cover_page(canvas, doc):
    page_background(canvas)
    masthead(canvas, 282)
    draw_logo(canvas, MARGIN, 36, 52)
    title = Paragraph("User’s<br/>Guide", STYLES["cover-title"])
    _, height = title.wrap(BODY_WIDTH, PAGE_HEIGHT)
    title.drawOn(canvas, MARGIN, PAGE_HEIGHT - 96 - height)
    description = paragraph(
        "Record and review meetings, find answers in your workspace, and follow through on decisions.",
        "cover-description",
    )
    _, height = description.wrap(392, PAGE_HEIGHT)
    description.drawOn(canvas, MARGIN, PAGE_HEIGHT - 218 - height)
    page_footer(canvas, doc)


def cover(data, sections):
    columns = [[], []]
    for index, category in enumerate(data["CATEGORIES"]):
        column = columns[index // 3]
        column.append(paragraph(category["label"], "group"))
        for key in category["ids"]:
            column.append(Paragraph(f'<link href="#{key}">{safe(sections[key]["title"])}</link>', STYLES["link"]))
        column.append(Spacer(1, 11))
    columns[1].append(Paragraph('<link href="#whats-new">What’s new</link>', STYLES["link"]))
    contents = Table([columns], colWidths=[BODY_WIDTH / 2] * 2, hAlign="LEFT")
    contents.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"), ("LEFTPADDING", (0, 0), (-1, -1), 0)]))
    updated = date.fromisoformat(data["guideUpdated"])
    return [
        Spacer(1, 201),
        paragraph("Contents", "heading"),
        contents,
        paragraph(f"Updated {updated:%B} {updated.day}, {updated.year}", "caption"),
        paragraph("Screenshots show sample workspaces. Available controls depend on your role and recording setup.", "caption"),
        Paragraph('<link href="https://entomate.logosvision.org/users-guide">Open the web guide</link>', STYLES["link"]),
    ]


def subsection_body(sub, shots):
    story = [paragraph(sub["title"], "sub")]
    details = []
    if sub.get("description"):
        details.append(paragraph(sub["description"]))
    details.extend(steps(sub.get("steps", [])))
    if sub.get("note"):
        details.append(paragraph(sub["note"], "caption"))
    figure = screenshot(sub["id"], sub["title"], shots)
    if figure and figure.portrait and details:
        # Keep short instructions beside the guest lobby's tall capture.
        columns = Table([[story + details, "", figure]], colWidths=[184, 20, BODY_WIDTH - 204], spaceBefore=9)
        columns.setStyle(TableStyle([
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ("LEFTPADDING", (0, 0), (-1, -1), 0),
            ("RIGHTPADDING", (0, 0), (-1, -1), 0),
            ("TOPPADDING", (0, 0), (-1, -1), 0),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 8),
        ]))
        return [columns]
    return story + details + ([figure] if figure else [])


def section_body(section, data):
    key = section["id"]
    summary = paragraph(section["summary"])
    story = [GuideHeading(section["title"], key), summary]
    figure = screenshot(key, section["title"], data["shots"])
    if figure:
        summary.keepWithNext = True
        story.append(figure)
    story.extend(steps(section.get("steps", [])))
    for sub in section.get("subsections", []):
        story.extend(subsection_body(sub, data["shots"]))
    if key == "keyboard-shortcuts":
        rows = [[paragraph("Keys", "sub"), paragraph("What they do", "sub")]]
        rows.extend([paragraph(" + ".join(entry["keys"])), paragraph(entry["label"])] for entry in data["SHORTCUTS"])
        table = Table(rows, colWidths=[125, BODY_WIDTH - 125], repeatRows=1)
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
    news = [GuideHeading("What’s new", "whats-new")]
    release_date = max(change["date"] for change in data["GUIDE_CHANGES"])
    for change in data["GUIDE_CHANGES"]:
        if change["date"] != release_date:
            continue
        key = change["section"]
        news.append(Paragraph(
            f'<link href="#{key}" color="{ACCENT.hexval()}">{safe(sections[key]["title"])}</link>'
            f' · {safe(change["text"])}', STYLES["body"],
        ))
    story.append(KeepTogether(news))
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    document = GuideDocument(
        str(OUTPUT), pagesize=letter, title="Entomate User’s Guide", author="Entomate",
        leftMargin=MARGIN, rightMargin=MARGIN, topMargin=84, bottomMargin=56,
    )
    document.build(story, onFirstPage=cover_page, onLaterPages=page_furniture)
    print(f"Wrote {OUTPUT}")


if __name__ == "__main__":
    main()

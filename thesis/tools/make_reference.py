"""Writes thesis/reference.docx: the styles pandoc uses for the thesis (rules 2026/27, section 7).

    python thesis/tools/make_reference.py

Starts from pandoc's own reference document and sets every style that the thesis uses: Times New Roman 12 pt, line
spacing 1.5, justified, A4, margins 25/10/20/20 mm, footnotes 10 pt single, headings per 7.4-7.5, bibliography with a hanging
indent of 1.25 cm. Change a rule here, run the script, commit the result.
"""
import os
import subprocess
import tempfile

import docx
from docx.enum.style import WD_STYLE_TYPE
from docx.enum.text import WD_ALIGN_PARAGRAPH as AL
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Mm, Pt, RGBColor

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
FONT = "Times New Roman"
INDENT = Cm(1.25)


def set_font(style, size=None, bold=None, italic=None):
    rpr = style.element.get_or_add_rPr()
    for tag in ("w:rFonts", "w:color", "w:lang"):
        for e in rpr.findall(qn(tag)):
            rpr.remove(e)
    fonts = OxmlElement("w:rFonts")
    for a in ("ascii", "hAnsi", "cs", "eastAsia"):
        fonts.set(qn("w:" + a), FONT)
    rpr.insert(0, fonts)
    style.font.color.rgb = RGBColor(0, 0, 0)
    if size is not None:
        style.font.size = Pt(size)
        for e in rpr.findall(qn("w:szCs")):
            e.set(qn("w:val"), str(int(size * 2)))
    if bold is not None:
        style.font.bold = bold
    if italic is not None:
        style.font.italic = italic


def para(style, align=AL.JUSTIFY, first=None, left=0, before=0, after=0, line=1.5, keep=False, page_break=False, outline=None):
    f = style.paragraph_format
    f.alignment, f.space_before, f.space_after, f.line_spacing = align, Pt(before), Pt(after), line
    f.first_line_indent = first if first is not None else Pt(0)
    f.left_indent = left
    f.keep_with_next, f.page_break_before = keep, page_break
    f.widow_control = True
    if outline is not None:
        ppr = style.element.get_or_add_pPr()
        for e in ppr.findall(qn("w:outlineLvl")):
            ppr.remove(e)
        e = OxmlElement("w:outlineLvl")
        e.set(qn("w:val"), str(outline))
        ppr.append(e)


def main():
    with tempfile.TemporaryDirectory() as tmp:
        base = os.path.join(tmp, "base.docx")
        with open(base, "wb") as f:
            f.write(subprocess.run(["pandoc", "--print-default-data-file", "reference.docx"], check=True, capture_output=True).stdout)
        d = docx.Document(base)
    styles = d.styles

    class ByName:                                       # pandoc writes "Heading 1", python-docx looks for "heading 1"
        def __getitem__(self, name):
            for s in styles:
                if (s.name or "").lower() == name.lower():
                    return s
            raise KeyError(name)

        def __iter__(self):
            return iter(styles)

    st = ByName()

    def get(name, based="Normal", kind=WD_STYLE_TYPE.PARAGRAPH):
        try:
            return st[name]
        except KeyError:
            s = styles.add_style(name, kind)
            s.base_style = st[based]
            s.quick_style = True
            return s

    for s in st:                                        # one font everywhere, no theme colours
        if s.type in (WD_STYLE_TYPE.PARAGRAPH, WD_STYLE_TYPE.CHARACTER) and s.name not in ("Verbatim Char", "Source Code"):
            set_font(s)
    set_font(st["Normal"], 12)
    para(st["Normal"])
    for n in ("Body Text", "First Paragraph"):
        set_font(st[n], 12)
        para(st[n], first=INDENT)
    set_font(st["Compact"], 12)
    para(st["Compact"])
    set_font(st["Heading 1"], 12, True, False)
    para(st["Heading 1"], AL.CENTER, after=12, keep=True, page_break=True, outline=0)
    set_font(st["Heading 2"], 12, True, False)
    para(st["Heading 2"], AL.LEFT, first=INDENT, before=12, after=6, keep=True, outline=1)
    set_font(st["Heading 3"], 12, True, True)
    para(st["Heading 3"], AL.LEFT, first=INDENT, before=6, after=3, keep=True, outline=2)
    set_font(st["Footnote Text"], 10)
    para(st["Footnote Text"], AL.LEFT, line=1.0)      # left: long addresses would tear justified lines apart
    set_font(st["Bibliography"], 12)
    para(st["Bibliography"], AL.LEFT, first=-INDENT, left=INDENT)
    for n, kw in {
        "Table Number": dict(align=AL.RIGHT, before=8, keep=True, line=1.0),
        "Table Title": dict(align=AL.CENTER, before=2, after=4, keep=True, line=1.0),
        "Table Text": dict(align=AL.LEFT, line=1.0, before=1, after=1),
        "After Table": dict(align=AL.LEFT, line=1.0),
        "Figure": dict(align=AL.CENTER, before=8, keep=True, line=1.0),
        "Figure Caption": dict(align=AL.CENTER, before=4, after=10, line=1.0),
        "Contents Heading": dict(align=AL.CENTER, after=12, page_break=True),
        "Front Heading": dict(align=AL.CENTER, after=12, page_break=True),
        "Front Line": dict(align=AL.CENTER, after=6),
        "Front Note": dict(align=AL.CENTER, after=18, line=1.0),
        "Front Text": dict(first=INDENT, line=1.5),
        "Front Text RU": dict(first=INDENT, line=1.5),
        "Front Signature": dict(align=AL.CENTER, before=60),
        "Appendix Label": dict(align=AL.RIGHT, keep=True, page_break=True),
        "Appendix Title": dict(align=AL.CENTER, after=8, keep=True, outline=1),
        "Title Line": dict(align=AL.CENTER),
        "Title Line Author": dict(align=AL.CENTER, before=130),
        "Title Line Topic": dict(align=AL.CENTER, before=70, after=36),
        "Title Line Supervisor": dict(align=AL.CENTER, before=60),
        "Title Line Place": dict(align=AL.CENTER, before=130),
    }.items():
        s = get(n)
        size = 10 if n in ("Table Text",) else 3 if n == "After Table" else 11 if n in ("Table Number", "Table Title", "Figure Caption", "Front Note") else 12
        set_font(s, size, bold=n in ("Contents Heading", "Front Heading", "Appendix Title", "Title Line Author", "Title Line Topic", "Table Title"), italic=False)
        para(s, **kw)
    lang = OxmlElement("w:lang")                        # the resume is the only text in another language
    lang.set(qn("w:val"), "ru-RU")
    st["Front Text RU"].element.get_or_add_rPr().append(lang)
    mark = get("Provisional", "Default Paragraph Font", WD_STYLE_TYPE.CHARACTER)      # numbers that session F1 still replaces
    shade = OxmlElement("w:shd")
    for k, v in (("val", "clear"), ("color", "auto"), ("fill", "FFF2A8")):
        shade.set(qn("w:" + k), v)
    mark.element.get_or_add_rPr().append(shade)
    for n, left in (("TOC 1", 0), ("TOC 2", 0.75)):
        s = get(n)
        set_font(s, 12, False, False)
        para(s, AL.LEFT, left=Cm(left), line=1.15)
        s.paragraph_format.right_indent = Cm(1)
        s.paragraph_format.tab_stops.add_tab_stop(Mm(175), docx.enum.text.WD_TAB_ALIGNMENT.RIGHT, docx.enum.text.WD_TAB_LEADER.DOTS)
    sec = d.sections[0]
    sec.page_width, sec.page_height = Mm(210), Mm(297)
    sec.left_margin, sec.right_margin, sec.top_margin, sec.bottom_margin = Mm(25.02), Mm(10.02), Mm(20.02), Mm(20.02)   # Word rounds down
    sec.header_distance, sec.footer_distance = Mm(10), Mm(10)
    d.save(os.path.join(ROOT, "reference.docx"))
    print("reference.docx written")


if __name__ == "__main__":
    main()

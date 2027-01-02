"""Builds the thesis: Markdown -> DOCX -> PDF, and checks it against the rules of 2026/27.

    python thesis/tools/build.py part1            thesis/build/<name>.docx, .pdf and <name>-report.txt
    python thesis/tools/build.py full

Needs pandoc >= 3, LibreOffice (soffice), Python with python-docx and pypdf. The steps:
  1. number sections, tables, images and appendices, and resolve the @@references (own small syntax, see README.md);
  2. pandoc with the Chicago notes style: every [@source] becomes a footnote, "Ibid." included, plus the list of references;
  3. python-docx: title page, contents, page numbers, table format, landscape appendices;
  4. LibreOffice makes the PDF; the page numbers of the contents are read from it and written into the DOCX; second pass;
  5. count characters and sheets, run the checks. The exit code is 1 when a check fails.
"""
import copy
import fnmatch
import json
import os
import pathlib
import re
import shutil
import subprocess
import sys

import docx
import pypdf
from docx.enum.section import WD_ORIENT
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Mm, Pt

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
OUT = os.path.join(ROOT, "build")
UNNUMBERED = {"INTRODUCTION", "CONCLUSION", "ABBREVIATIONS"}
APPENDIX_PREFIX = "П."      # rule 7.9 gives the pattern "П.1.2" for images and tables of appendices
MAX_CHARS, MIN_CHARS, MAX_SHEETS = 54000, 36000, 30
PORTRAIT, LANDSCAPE = 175, 262    # text width in mm
errors, warnings = [], []
VALUES, used_values = {}, set()   # texts that replace {{name}}
provisional = set()               # names whose value is not final yet; marked yellow in the document
MAX_ABSTRACT = 2000               # rule 2.3: abstract and resume, characters each


# ---------------------------------------------------------------- 1. numbering and references
class Numbering:
    def __init__(self, manifest):
        self.refs, self.used, self.defined = {}, set(), {}
        section = 0
        text = {}
        for path in manifest["main"]:
            text[path] = read(path)
        for path, t in text.items():
            for line in t.splitlines():
                m = re.match(r"^# (.+?)\s*(\{.*\})?$", line)
                if m and m.group(1) not in UNNUMBERED:
                    section, sub, fig, tbl = section + 1, 0, 0, 0
                    self._id(m.group(2), "sec", f"section {section}")
                elif m:
                    sub = fig = tbl = 0
                m = re.match(r"^## (.+?)\s*(\{.*\})?$", line)
                if m:
                    sub += 1
                    self._id(m.group(2), "sec", f"section {section}.{sub}")
                m = re.match(r"^:::(figure|table) (\S+)", line)
                if m:
                    if m.group(1) == "figure":
                        fig += 1
                        self._set(m.group(2), f"Image {section}.{fig}")
                    else:
                        tbl += 1
                        self._set(m.group(2), f"Table {section}.{tbl}")
        app = {}
        for path in manifest["appendices"] + manifest["appendices_last"]:
            m = re.search(r"#(app:[\w-]+)", read(path))
            app[m.group(1)] = path
        order = []
        last = [k for k, p in app.items() if p in manifest["appendices_last"]]
        for t in text.values():
            for r in re.findall(r"@@(app:[\w-]+)", t):
                if r not in order and r not in last:
                    order.append(r)
        for k in app:
            if k not in order and k not in last:
                errors.append(f"appendix {k} is not referenced in the main text (rule 7.9: order of the first reference)")
                order.append(k)
        self.appendices = [(k, app[k]) for k in order + last if k in app]
        for n, (k, path) in enumerate(self.appendices, 1):
            self._set(k, f"Appendix {n}")
            fig = tbl = 0
            for m in re.finditer(r"^:::(figure|table) (\S+)", read(path), re.M):
                if m.group(1) == "figure":
                    fig += 1
                    self._set(m.group(2), f"Image {APPENDIX_PREFIX}{n}.{fig}")
                else:
                    tbl += 1
                    self._set(m.group(2), f"Table {APPENDIX_PREFIX}{n}.{tbl}")

    def _id(self, attr, kind, label):
        m = re.search(rf"#({kind}:[\w-]+)", attr or "")
        if m:
            self._set(m.group(1), label)

    def _set(self, key, label):
        if key in self.refs:
            errors.append(f"identifier {key} is defined twice")
        self.refs[key] = label

    def resolve(self, text):
        def one(m):
            key = m.group(1)
            self.used.add(key)
            if key not in self.refs:
                errors.append(f"unknown reference @@{key}")
                return f"[?? {key}]"
            label = self.refs[key].replace(" ", "\u00a0")
            before = text[:m.start()].rstrip()
            starts = not before or before[-1] in ".:!?" or text[:m.start()].endswith("\n\n")
            return label if not starts else label[0].upper() + label[1:]
        return re.sub(r"@@((?:fig|tbl|app|sec):[\w-]+)", one, text)


def read(path):
    with open(os.path.join(ROOT, path), encoding="utf-8") as f:
        text = f.read()
    if not path.endswith(".md"):
        return text

    def value(m):                                       # {{name}}: a test number of numbers.json or a constant of manifest.json
        used_values.add(m.group(1))
        if m.group(1) not in VALUES:
            message = f"{path}: unknown value {m.group(0)} (numbers.json, manifest.json)"
            if message not in errors:
                errors.append(message)
            return "[?? " + m.group(1) + "]"
        if m.group(1) in provisional:
            return f'[{VALUES[m.group(1)]}]{{custom-style="Provisional"}}'
        return VALUES[m.group(1)]
    text = re.sub(r"\{\{(\w+)\}\}", value, text)
    if "{{" in text and f"{path}: broken {{{{name}}}}" not in errors:
        errors.append(f"{path}: broken {{{{name}}}}")
    return text


def style(name, text):
    return f'::: {{custom-style="{name}"}}\n{text}\n:::\n'


def transform(path, num, headings, state, appendix_no=None):
    """One source file -> pandoc Markdown with fixed numbers. state: section and subsection numbers so far."""
    text = re.sub(r"<!--.*?-->", "", read(path), flags=re.S)
    out, table = [], None
    lines = text.splitlines()
    i = 0
    while i < len(lines):
        line = lines[i]
        m = re.match(r"^(#{1,3}) (.+?)\s*(\{.*\})?$", line)
        if m and appendix_no and len(m.group(1)) == 1:
            title = m.group(2)
            out.append(style("Appendix Label", f"APPENDIX {appendix_no}"))
            out.append(style("Appendix Title", title))
            headings.append((2, f"APPENDIX {appendix_no}. {title}", title))
        elif m:
            level, title = len(m.group(1)), m.group(2)
            if title.endswith("."):
                errors.append(f"heading ends with a full stop (rule 7.4): {title}")
            if level == 1:
                if title != title.upper():
                    errors.append(f"section heading is not in capitals (rule 7.4): {title}")
                state["sub"] = 0
                if title in UNNUMBERED:
                    label = title
                else:
                    state["sec"] += 1
                    label = f'{state["sec"]}. {title}'
            elif level == 2:
                state["sub"] += 1
                label = f'{state["sec"]}.{state["sub"]}. {title}'
            else:
                label = title
            if level < 3:
                headings.append((level, label, label))
            out.append(f'{m.group(1)} {label.replace(". ", chr(92) + ". ", 1) if label[0].isdigit() else label}')
        elif line.startswith(":::figure "):
            _, key, file, width = line.split(" ")
            caption = lines[i + 1].strip()
            label = num.refs[key].replace(" ", "\u00a0")
            out.append(style("Figure", f"![{caption}](figures/{file}){{width={width}}}"))
            out.append(style("Figure Caption", f"{label}. {caption}"))
            i += 2
        elif line.startswith(":::table "):
            _, key, caption = line.split(" ", 2)
            out.append(style("Table Number", num.refs[key].replace(" ", "\u00a0")))
            out.append(style("Table Title", caption))
            table = key
        elif line.strip() == ":::" and table:
            table = None
            out.append(style("After Table", "\u00a0"))
        else:
            out.append(line)
        i += 1
    body = re.sub(r"\b(US|NFR|UC|BG|UP)-(\d)", "\\1\u2011\\2", "\n".join(out))      # identifiers are not broken at the hyphen
    return num.resolve(body) + "\n\n"


# ---------------------------------------------------------------- 3. python-docx
def el(tag, **attrs):
    e = OxmlElement(tag)
    for k, v in attrs.items():
        e.set(qn("w:" + k), str(v))
    return e


def field_run(paragraph, instr, text=""):
    for kind in ("begin", None, "separate", "text", "end"):
        r = paragraph.add_run()
        if kind in ("begin", "separate", "end"):
            r._r.append(el("w:fldChar", fldCharType=kind))
        elif kind is None:
            t = el("w:instrText")
            t.set(qn("xml:space"), "preserve")
            t.text = f" {instr} "
            r._r.append(t)
        else:
            r.text = text


def style_of(d, name):
    for s in d.styles:
        if (s.name or "").lower() == name.lower():
            return s
    raise KeyError(name)


def add_contents(d, anchor, headings, pages):
    """The contents as a TOC field whose entries are already filled in (Word can refresh it with F9)."""
    entries = [(lvl, label, pages.get(find, 0)) for lvl, label, find in headings]
    p = anchor
    for n, (lvl, label, page) in enumerate(entries):
        q = copy.deepcopy(anchor._p)
        for c in list(q):
            q.remove(c)
        p._p.addnext(q)
        p = docx.text.paragraph.Paragraph(q, anchor._parent)
        p.style = style_of(d, f"TOC {lvl}")
        if n == 0:
            for r in (el("w:fldChar", fldCharType="begin"), None, el("w:fldChar", fldCharType="separate")):
                run = p.add_run()
                if r is None:
                    r = el("w:instrText")
                    r.set(qn("xml:space"), "preserve")
                    r.text = ' TOC \\o "1-2" \\t "Appendix Title,2" \\z '
                run._r.append(r)
        p.add_run(label)
        p.add_run("\t")
        p.add_run(str(page))
        if n == len(entries) - 1:
            p.add_run()._r.append(el("w:fldChar", fldCharType="end"))
    anchor._p.getparent().remove(anchor._p)


def format_tables(d):
    body_width = PORTRAIT
    for t in d.tables:
        width = LANDSCAPE if in_landscape(t._tbl) else body_width
        tw = round(width / 25.4 * 1440)
        grid = t._tbl.tblGrid
        cols = [int(c.get(qn("w:w")) or 1) for c in grid.findall(qn("w:gridCol"))]
        total = sum(cols)
        cols = [round(c / total * tw) for c in cols]
        cols[-1] += tw - sum(cols)
        for c, w in zip(grid.findall(qn("w:gridCol")), cols):
            c.set(qn("w:w"), str(w))
        pr = t._tbl.tblPr
        for tag in ("w:tblW", "w:tblLayout", "w:tblBorders", "w:tblCellMar", "w:jc", "w:tblInd", "w:tblLook", "w:tblStyle", "w:tblCaption"):
            for e in pr.findall(qn(tag)):
                pr.remove(e)
        pr.append(el("w:tblW", w=tw, type="dxa"))
        pr.append(el("w:jc", val="left"))
        b = el("w:tblBorders")
        for side in ("top", "left", "bottom", "right", "insideH", "insideV"):
            b.append(el("w:" + side, val="single", sz=4, space=0, color="808080"))
        pr.append(b)
        pr.append(el("w:tblLayout", type="fixed"))
        mar = el("w:tblCellMar")
        for side, w in (("top", 30), ("left", 85), ("bottom", 30), ("right", 85)):
            mar.append(el("w:" + side, w=w, type="dxa"))
        pr.append(mar)
        for ri, row in enumerate(t.rows):
            rpr = row._tr.get_or_add_trPr()
            rpr.append(el("w:cantSplit"))
            if ri == 0:
                for e in rpr.findall(qn("w:tblHeader")):
                    rpr.remove(e)
                rpr.append(el("w:tblHeader"))
            for ci, cell in enumerate(row.cells):
                tcpr = cell._tc.get_or_add_tcPr()
                for e in tcpr.findall(qn("w:tcW")):
                    tcpr.remove(e)
                tcpr.insert(0, el("w:tcW", w=cols[ci], type="dxa"))
                if ri == 0:
                    tcpr.append(el("w:shd", val="clear", color="auto", fill="EEF2F8"))
                for p in cell.paragraphs:
                    p.style = style_of(d, "Table Text")
                    for e in p._p.get_or_add_pPr().findall(qn("w:jc")):
                        p._p.pPr.remove(e)
                    if ri == 0:
                        for r in p.runs:
                            r.bold = True
            # keep short tables on one page: every row but the last stays with the next one
            if len(t.rows) <= 9 and ri < len(t.rows) - 1:
                for cell in row.cells:
                    for p in cell.paragraphs:
                        p.paragraph_format.keep_with_next = True


landscape_ranges = []


def in_landscape(node):
    return any(k is node for r in landscape_ranges for k in r)


def page_setup(d, land_titles):
    """Page number top right on every page but the first; landscape sections for the wide appendices."""
    body = d.element.body
    last = body.sectPr
    kids = [k for k in body if k is not last]
    # blocks of appendices: from the paragraph "APPENDIX n" to the element before the next one
    starts = [i for i, k in enumerate(kids) if k.tag == qn("w:p") and style_id(k) == "AppendixLabel"]
    blocks = [(s, (starts[n + 1] if n + 1 < len(starts) else len(kids))) for n, s in enumerate(starts)]

    def sect(landscape):
        s = copy.deepcopy(last)
        for e in list(s):
            if e.tag in (qn("w:pgSz"), qn("w:headerReference"), qn("w:footerReference"), qn("w:titlePg"), qn("w:type")):
                s.remove(e)
        w, h = round(210 / 25.4 * 1440), round(297 / 25.4 * 1440)
        size = el("w:pgSz", w=h, h=w, orient="landscape") if landscape else el("w:pgSz", w=w, h=h)
        s.insert(0, size)
        s.insert(0, el("w:type", val="nextPage"))
        return s

    def close_before(index, landscape):
        """Ends a section with the element kids[index - 1]."""
        prev = kids[index - 1]
        if prev.tag != qn("w:p"):
            p = el("w:p")
            prev.addnext(p)
            prev = p
        ppr = prev.find(qn("w:pPr"))
        if ppr is None:
            ppr = el("w:pPr")
            prev.insert(0, ppr)
        if ppr.find(qn("w:sectPr")) is None:
            ppr.append(sect(landscape))

    # the title page is a section of its own without a header (a "different first page" loses numbers in LibreOffice)
    second = next(i for i, k in enumerate(kids) if k.tag == qn("w:p") and style_id(k) in ("FrontHeading", "ContentsHeading"))
    close_before(second, False)
    ends_landscape = False
    for s, e in blocks:
        title = "".join(t.text or "" for t in kids[s + 1].iter(qn("w:t")))
        if title not in land_titles:
            continue
        landscape_ranges.append(kids[s:e])
        close_before(s, any(kids[s - 1] is k for r in landscape_ranges[:-1] for k in r))
        if e < len(kids):
            close_before(e, True)
        else:
            ends_landscape = True
    if ends_landscape:
        for old in last.findall(qn("w:pgSz")):
            last.remove(old)
        last.insert(0, el("w:pgSz", w=round(297 / 25.4 * 1440), h=round(210 / 25.4 * 1440), orient="landscape"))
    numbered = d.sections[1]
    numbered.header.is_linked_to_previous = False
    hp = numbered.header.paragraphs[0]
    hp.alignment = docx.enum.text.WD_ALIGN_PARAGRAPH.RIGHT
    hp.paragraph_format.first_line_indent = Pt(0)
    field_run(hp, "PAGE", "2")


def style_id(p):
    ppr = p.find(qn("w:pPr"))
    s = ppr.find(qn("w:pStyle")) if ppr is not None else None
    return s.get(qn("w:val")) if s is not None else None


# order of child elements that the OOXML schema prescribes; Word may refuse or "repair" a file that breaks it
ORDER = {
    "pPr": "pStyle keepNext keepLines pageBreakBefore framePr widowControl numPr suppressLineNumbers pBdr shd tabs suppressAutoHyphens kinsoku wordWrap overflowPunct "
           "topLinePunct autoSpaceDE autoSpaceDN bidi adjustRightInd snapToGrid spacing ind contextualSpacing mirrorIndents suppressOverlap jc textDirection textAlignment "
           "textboxTightWrap outlineLvl divId cnfStyle rPr sectPr pPrChange",
    "rPr": "rStyle rFonts b bCs i iCs caps smallCaps strike dstrike outline shadow emboss imprint noProof snapToGrid vanish webHidden color spacing w kern position sz szCs "
           "highlight u effect bdr shd fitText vertAlign rtl cs em lang eastAsianLayout specVanish oMath",
    "tblPr": "tblStyle tblpPr tblOverlap bidiVisual tblStyleRowBandSize tblStyleColBandSize tblW jc tblCellSpacing tblInd tblBorders shd tblLayout tblCellMar tblLook tblCaption",
    "tcPr": "cnfStyle tcW gridSpan hMerge vMerge tcBorders shd noWrap tcMar textDirection tcFitText vAlign hideMark",
    "sectPr": "headerReference footerReference footnotePr endnotePr type pgSz pgMar paperSrc pgBorders lnNumType pgNumType cols formProt vAlign noEndnote titlePg",
    "settings": "zoom stylePaneFormatFilter doNotTrackMoves defaultTabStop drawingGridHorizontalSpacing drawingGridVerticalSpacing displayHorizontalDrawingGridEvery "
                "displayVerticalDrawingGridEvery characterSpacingControl savePreviewPicture footnotePr endnotePr compat rsids mathPr themeFontLang clrSchemeMapping "
                "decimalSymbol listSeparator",
    "style": "name aliases basedOn next link autoRedefine hidden uiPriority semiHidden unhideWhenUsed qFormat locked personal personalCompose personalReply rsid pPr rPr tblPr trPr tcPr tblStylePr",
}


def tidy(d):
    roots = [d.element, d.styles.element, d.settings.element, d.part.numbering_part.element]
    for e in d.settings.element.iter("{http://schemas.openxmlformats.org/officeDocument/2006/math}mathPr"):
        e.getparent().remove(e)
    roots += [s.header._element for s in d.sections[1:2]]
    for root in roots:
        for name, order in ORDER.items():
            rank = {qn("w:" + t): i for i, t in enumerate(order.split())}
            for e in root.iter(qn("w:" + name)):
                kids = list(e)
                kids_sorted = sorted(kids, key=lambda k: rank.get(k.tag, 99))
                if kids != kids_sorted:
                    for k in kids:
                        e.remove(k)
                    e.extend(kids_sorted)
        for e in root.iter(qn("w:pgMar")):
            e.set(qn("w:gutter"), "0")
        for e in root.iter(qn("w:nsid")):
            e.set(qn("w:val"), e.get(qn("w:val")).rjust(8, "0"))
    for tag in ("w:embedSystemFonts", "w:proofState"):
        for e in d.settings.element.findall(qn(tag)):
            d.settings.element.remove(e)


def finish_docx(src, dst, manifest, headings, pages, land_titles):
    landscape_ranges.clear()
    d = docx.Document(src)
    page_setup(d, land_titles)
    format_tables(d)
    for p in d.paragraphs:                              # an introduction to a list stays with the list
        if p.text.rstrip().endswith(":") and p.style.name in ("Body Text", "First Paragraph"):
            p.paragraph_format.keep_with_next = True
    for p in d.paragraphs:
        if p.text.strip() == "[[CONTENTS]]":
            add_contents(d, p, headings, pages)
            break
    for s in d.styles.element.iter(qn("w:lang")):
        if s.get(qn("w:val")) != "ru-RU":                # the resume has a style of its own
            s.set(qn("w:val"), "en-GB")
    rpr = d.styles.element.find(qn("w:docDefaults")).find(qn("w:rPrDefault")).find(qn("w:rPr"))
    if rpr.find(qn("w:lang")) is None:
        rpr.append(el("w:lang", val="en-GB"))
    d.core_properties.title, d.core_properties.author = manifest["title"], manifest["author"]
    tidy(d)
    d.save(dst)


# ---------------------------------------------------------------- 4. PDF
def to_pdf(path):
    prof = os.path.join(OUT, ".lo-profile")
    subprocess.run(["soffice", f"-env:UserInstallation={pathlib.Path(prof).as_uri()}", "--headless", "--convert-to",
                    'pdf:writer_pdf_Export:{"ExportBookmarks":{"type":"boolean","value":"true"}}', "--outdir", OUT, path],
                   check=True, capture_output=True, timeout=240)
    return path[:-5] + ".pdf"


def norm(s):
    return re.sub(r"\s+", " ", s.replace("\u00a0", " ")).strip()


def outline_pages(pdf):
    r = pypdf.PdfReader(pdf)
    out = {}

    def walk(items):
        for x in items:
            if isinstance(x, list):
                walk(x)
            else:
                out.setdefault(norm(x.title), r.get_destination_page_number(x) + 1)
    walk(r.outline)
    return out, len(r.pages)


# ---------------------------------------------------------------- 5. counts and checks
def count(docx_path):
    """Characters with spaces per section: running text, headings, captions and tables; footnotes separately."""
    d = docx.Document(docx_path)
    notes = {}
    for rel in d.part.rels.values():
        if rel.reltype.endswith("/footnotes"):
            root = docx.oxml.parse_xml(rel.target_part.blob)
            for f in root.findall(qn("w:footnote")):
                notes[f.get(qn("w:id"))] = "".join(t.text or "" for t in f.iter(qn("w:t"))).strip()
    res, order, cur, note_list, front, front_no = {}, [], None, [], {}, -1
    for k in d.element.body:
        text = lambda n: "".join((t.text or "") if t.tag == qn("w:t") else " " for t in n.iter(qn("w:t"), qn("w:br"), qn("w:tab")))
        if k.tag == qn("w:p") and style_id(k) == "Heading1":
            cur = re.sub(r"^\d+\. ", "", text(k))
            order.append(cur)
            res[cur] = [0, 0]
        if cur is None:
            if k.tag == qn("w:p") and style_id(k) == "FrontHeading":
                front_no += 1
            elif k.tag == qn("w:p") and style_id(k) == "ContentsHeading":
                front_no = 99
            if 0 <= front_no < 99 and k.tag == qn("w:p"):
                front[front_no] = front.get(front_no, 0) + len(text(k))
            continue
        ps = [k] if k.tag == qn("w:p") else list(k.iter(qn("w:p")))
        for p in ps:
            if style_id(p) == "AfterTable":
                continue
            res[cur][0] += len(text(p))
            for ref in p.iter(qn("w:footnoteReference")):
                n = notes.get(ref.get(qn("w:id")), "")
                note_list.append(n)
                res[cur][1] += len(n)
    return res, order, note_list, list(front.values())


def checks(num, main_text, app_text, notes):
    for key in num.refs:
        if key.split(":")[0] in ("tbl", "fig") and f":::table {key} " in main_text + app_text or f":::figure {key} " in main_text + app_text:
            if key not in num.used:
                errors.append(f"{num.refs[key]} ({key}) is never referred to in the text (rule 7.6)")
    for m in re.finditer(r"^#.*\b(Chapter|Section)\b.*", main_text, re.M):
        errors.append(f'heading "{m.group(0)}": no word "Chapter" or "Section" (rule 3.3)')
    for m in re.finditer(r"[А-Яа-яЁё]+", main_text + app_text):
        errors.append(f"Cyrillic text in the English part: {m.group(0)}")
    for a, b in zip(notes, notes[1:]):
        if b.lower().startswith("ibid") and ("e-mail" in a or a.count(";") > 0):
            errors.append(f'"Ibid." after a note that is not one single source: {a[:80]}')
    for n in notes:
        if "??" in n or re.search(r"\?\)|\*\*", n):
            errors.append(f"broken note: {n[:80]}")


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    manifest = json.loads(read("manifest.json"))
    numbers = json.loads(read("numbers.json"))
    pending = {k: v for k, v in json.loads(read("pending.json"))["values"].items()}
    for k in sorted(set(pending) & set(numbers["values"])):
        warnings.append(f"pending.json: {k} is now in numbers.json, which is used; delete it from pending.json")
    VALUES.update({k: v[0] for k, v in pending.items()})
    VALUES.update({k: v[0] for k, v in numbers["values"].items()}, numbers_commit=numbers["commit"], numbers_date=numbers["date"])
    provisional.update(set(pending) - set(numbers["values"]), set() if numbers["final"] else numbers["values"])
    VALUES.update({k: re.sub(r"\{\{(\w+)\}\}", lambda m: VALUES[m.group(1)], v) for k, v in manifest["texts"].items()})
    build = manifest["builds"][sys.argv[1]]
    os.makedirs(OUT, exist_ok=True)
    num = Numbering(manifest)
    headings, state = [], {"sec": 0, "sub": 0}
    chosen = lambda p: any(fnmatch.fnmatch(p, g) for g in build["main"])
    front = "\n".join(read(p) for p in build.get("front", manifest["front"]))
    front += "\n" + style("Contents Heading", "CONTENTS") + "\n[[CONTENTS]]\n\n"
    main_md, main_src = "", ""
    for p in manifest["main"]:
        h = []
        t = transform(p, num, h, state)
        if chosen(p):
            main_md += t
            main_src += read(p)
            headings += h
    refs_md = "# REFERENCES\n\n::: {#refs}\n:::\n\n"
    headings.append((1, "REFERENCES", "REFERENCES"))
    app_md, app_src, land, listed = "", "", [], []
    wanted = set(re.findall(r"@@(app:[\w-]+)", main_src))
    app_heads = []
    for n, (key, path) in enumerate(num.appendices, 1):
        if key in wanted or sys.argv[1] == "full":
            src = read(path)
            head = re.search(r"^# (.+?)\s*\{(.*)\}", src, re.M)
            if ".landscape" in head.group(2):
                land.append(head.group(1))
            listed.append(f"Appendix {n}. {head.group(1)}")
            app_md += transform(path, num, app_heads, {"sec": 0, "sub": 0}, n)
            app_src += src
    if app_md:
        headings.append((1, "APPENDICES", "APPENDICES"))
        headings += app_heads
        app_md = "# APPENDICES\n\n" + "\n\n".join(listed) + "\n\n" + app_md
    checks_src = (main_src, app_src)
    md = os.path.join(OUT, build["file"] + ".md")
    with open(md, "w", encoding="utf-8", newline="\n") as f:
        f.write(front + main_md + refs_md + app_md)
    raw = os.path.join(OUT, "raw.docx")
    run = subprocess.run(["pandoc", md, "-f", "markdown-implicit_figures-tex_math_dollars", "-t", "docx", "-o", raw, "--citeproc", "--bibliography", "references.bib",
                          "--csl", "csl/chicago-notes-bibliography-16th-edition.csl", "--reference-doc", "reference.docx", "-M", "lang=en-US", "-M", "link-citations=false",
                          "--resource-path", "."], cwd=ROOT, capture_output=True, text=True)
    if run.returncode or run.stderr.strip():
        # an unknown [@key] is only a warning for pandoc; here it fails the build
        (errors if run.returncode or "not found" in run.stderr else warnings).append("pandoc: " + run.stderr.strip())
    if run.returncode:
        report([], {}, 0, build)
    dst = os.path.join(OUT, build["file"] + ".docx")
    pages, total = {}, 0
    for _ in range(3):
        finish_docx(raw, dst, manifest, headings, pages, land)
        found, total = outline_pages(to_pdf(dst))
        new = {find: found.get(norm(find), 0) for _, _, find in headings}
        if new == pages:
            break
        pages = new
    for k, v in pages.items():
        if not v:
            errors.append(f"heading not found in the PDF: {k}")
    for n, page in enumerate(pypdf.PdfReader(dst[:-5] + ".pdf").pages, 1):
        first = page.extract_text().strip().split("\n")[0].split()
        if (n > 1) != (bool(first) and first[0] == str(n)):
            errors.append(f"page {n}: the page number is missing or wrong (rule 7.3)")
    res, order, notes, front_chars = count(dst)
    checks(num, *checks_src, notes)
    if not numbers["final"]:
        warnings.append(f"numbers.json: test numbers of {numbers['commit']} ({numbers['date']}), not final; session F1 replaces them")
    if sys.argv[1] == "full":
        unused = sorted(set(numbers["values"]) - used_values)
        if unused:
            warnings.append("numbers.json: not used in the text: " + ", ".join(unused))
        waiting = sorted((set(pending) - set(numbers["values"])) & used_values)
        if waiting:
            warnings.append("pending.json: values that F1 has to confirm: " + ", ".join(waiting))
    os.remove(raw)
    shutil.rmtree(os.path.join(OUT, ".lo-profile"), ignore_errors=True)
    lines = [f"{build['file']}: {total} pages in the PDF", "", f"{'Section':28}{'text':>8}{'notes':>8}{'both':>8}{'budget':>8}{'sheets':>8}"]
    ordered = [(find, pages[find]) for lvl, _, find in headings if lvl == 1]
    ends = dict(zip([a for a, _ in ordered], [b for _, b in ordered[1:]] + [total + 1]))
    s_text = s_note = s_sheets = 0
    for name in order:
        if name in ("REFERENCES", "APPENDICES"):
            continue
        full = next(f for f, _ in ordered if re.sub(r"^\d+\. ", "", f) == name)
        sheets = ends[full] - pages[full]
        t, n = res[name]
        if name != "ABBREVIATIONS":                     # a list like the contents; table 3.1 of the rules gives it no volume
            s_text, s_note, s_sheets = s_text + t, s_note + n, s_sheets + sheets
        lines.append(f"{name[:27]:28}{t:8}{n:8}{t + n:8}{manifest['budgets'].get(name, 0):8}{sheets:8}")
    for name in order:
        budget = manifest["budgets"].get(name, 0)
        if budget and res[name][0] > budget * 1.1:
            warnings.append(f"{name}: {res[name][0]} characters, planned {budget}")
    lines.append(f"{'Main text':28}{s_text:8}{s_note:8}{s_text + s_note:8}{'':8}{s_sheets:8}")
    lines.append(f"Rule 6.1: {MIN_CHARS}-{MAX_CHARS} characters with spaces, 20-{MAX_SHEETS} sheets, without title, declaration, abstracts, references, appendices.")
    if front_chars:
        lines.append("Front pages (declaration, abstract, resume): " + ", ".join(map(str, front_chars)) + " characters")
        for n in front_chars[1:]:
            if n > MAX_ABSTRACT:
                errors.append(f"abstract or resume: {n} characters > {MAX_ABSTRACT} (rule 2.3)")
    if s_text > MAX_CHARS:
        errors.append(f"main text: {s_text} characters > {MAX_CHARS}")
    elif s_text + s_note > MAX_CHARS:                   # the rules do not say whether footnotes count
        warnings.append(f"main text with footnotes: {s_text + s_note} characters > {MAX_CHARS}")
    if s_sheets > MAX_SHEETS:
        errors.append(f"main text: {s_sheets} sheets > {MAX_SHEETS}")
    if sys.argv[1] == "full" and s_text < MIN_CHARS:
        errors.append(f"main text: {s_text} characters < {MIN_CHARS}")
    lines += ["", f"Footnotes: {len(notes)}, of them Ibid.: {sum(n.lower().startswith('ibid') for n in notes)}"]
    with open(os.path.join(OUT, build["file"] + "-notes.txt"), "w", encoding="utf-8") as f:
        f.write("\n".join(f"{i}. {n}" for i, n in enumerate(notes, 1)) + "\n")
    report(lines, res, total, build)


def report(lines, res, total, build):
    lines = lines + [""] + [f"WARNING {w}" for w in warnings] + [f"ERROR {e}" for e in errors] + ["CHECKS: " + ("FAILED" if errors else "passed")]
    text = "\n".join(lines) + "\n"
    with open(os.path.join(OUT, build["file"] + "-report.txt"), "w", encoding="utf-8") as f:
        f.write(text)
    print(text)
    sys.exit(1 if errors else 0)


if __name__ == "__main__":
    main()

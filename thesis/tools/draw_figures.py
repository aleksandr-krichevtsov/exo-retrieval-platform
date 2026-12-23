"""Draws the hand-laid diagrams of the thesis as SVG and renders them to PNG (300 dpi at 17 cm).

    python thesis/tools/draw_figures.py        writes thesis/figures/*.svg and *.png

Every figure is described here in code, so a change of text is one edit. Needs rsvg-convert (librsvg).
Units are 1/10 mm: a figure 1700 units wide is printed 17 cm wide; font size 35.3 = 10 pt in print.
"""
import html
import os
import subprocess

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "figures")
FONT = "Liberation Sans, Arial, Helvetica, sans-serif"
S = 36          # standard text size: 10.2 pt when the figure is printed 17 cm wide (rule 7.2: not below 10 pt)
GREY = "#5A6880"
INK, LINE, FILL, SOFT, RED, REDFILL = "#1E2633", "#3A4A63", "#EEF2F8", "#FFFFFF", "#A23030", "#FBEDED"

HALO = ' stroke="#FFFFFF" stroke-width="12" paint-order="stroke"'


class Fig:
    def __init__(self, w, h):
        self.w, self.h, self.b = w, h, []

    def add(self, s):
        self.b.append(s)

    def text(self, x, y, s, size=S, anchor="middle", color=INK, bold=False, italic=False, halo=False):
        lines = s.split("\n")
        step = size * 1.2
        y0 = y - step * (len(lines) - 1) / 2 + size * 0.35
        for i, t in enumerate(lines):
            self.add(f'<text x="{x}" y="{y0 + i * step:.1f}" font-size="{size}" text-anchor="{anchor}" fill="{color}"'
                     f'{" font-weight=" + chr(34) + "bold" + chr(34) if bold else ""}'
                     f'{" font-style=" + chr(34) + "italic" + chr(34) if italic else ""}'
                     f'{HALO if halo else ""}>{html.escape(t)}</text>')

    def box(self, x, y, w, h, s, fill=FILL, stroke=LINE, size=S, color=INK, dash=False, bold=False, r=14, sw=3):
        self.add(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}" fill="{fill}" stroke="{stroke}" stroke-width="{sw}"'
                 f'{" stroke-dasharray=" + chr(34) + "14 9" + chr(34) if dash else ""}/>')
        if s:
            self.text(x + w / 2, y + h / 2, s, size, color=color, bold=bold)

    def line(self, pts, dash=False, color=LINE, arrow=True, sw=3.2):
        p = " ".join(f"{x},{y}" for x, y in pts)
        self.add(f'<polyline points="{p}" fill="none" stroke="{color}" stroke-width="{sw}"'
                 f'{" stroke-dasharray=" + chr(34) + "12 9" + chr(34) if dash else ""}'
                 f'{" marker-end=" + chr(34) + ("url(#r)" if color == RED else "url(#a)") + chr(34) if arrow else ""}/>')

    def save(self, name):
        head = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {self.w} {self.h}" width="{self.w / 10}mm" height="{self.h / 10}mm" '
                f'font-family="{FONT}"><defs>'
                f'<marker id="a" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0L10,5L0,10z" fill="{LINE}"/></marker>'
                f'<marker id="r" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0L10,5L0,10z" fill="{RED}"/></marker>'
                f'</defs><rect width="{self.w}" height="{self.h}" fill="#FFFFFF"/>')
        svg = os.path.join(OUT, name + ".svg")
        with open(svg, "w", encoding="utf-8", newline="\n") as f:
            f.write(head + "\n".join(self.b) + "</svg>\n")
        px = round(self.w / 254 * 300)
        subprocess.run(["rsvg-convert", "-w", str(px), "-o", svg[:-4] + ".png", svg], check=True)
        print(name, self.w, "x", self.h, "->", px, "px")


def as_is():
    f = Fig(1700, 1130)
    w, h, y1, y2 = 500, 160, 90, 520
    xs = [20, 600, 1180]

    def who(x, y, s):
        f.text(x, y - 30, s, S, anchor="start", color=GREY, italic=True)

    who(xs[0], y1, "Observation team")
    f.box(xs[0], y1, w, h, "Observe a transit\nwith a space telescope")
    who(xs[1], y1, "Data reduction specialist")
    f.box(xs[1], y1, w, h, "Reduce detector frames\nto a transmission spectrum")
    who(xs[2], y1, "Retrieval scientist")
    f.box(xs[2], y1, w, h, "Choose forward model,\nopacities and priors")
    f.line([(xs[0] + w, y1 + h / 2), (xs[1], y1 + h / 2)])
    f.line([(xs[1] + w, y1 + h / 2), (xs[2], y1 + h / 2)])
    who(xs[2], y2, "Workstation or cluster")
    f.box(xs[2], y2, w, h, "Run nested sampling for\none spectrum, inspect fit")
    f.line([(xs[2] + 440, y1 + h), (xs[2] + 440, y2)])
    cx, cy = xs[1] + w / 2, y2 + h / 2
    f.add(f'<polygon points="{cx - 205},{cy} {cx},{cy - 110} {cx + 205},{cy} {cx},{cy + 110}" fill="{SOFT}" stroke="{LINE}" stroke-width="3"/>')
    f.text(cx, cy, "Is the model\nadequate?")
    f.line([(xs[2], cy), (cx + 205, cy)])
    f.line([(cx, cy - 110), (cx, 370), (xs[2] + 110, 370), (xs[2] + 110, y1 + h)], dash=True)
    f.text(cx + 210, 340, "no: full re-run")
    who(xs[0], y2, "Journal, public archive")
    f.box(xs[0], y2, w, h, "Publish the paper;\ndeposit the spectrum")
    f.line([(cx - 205, cy), (xs[0] + w, cy)])
    f.text((cx - 205 + xs[0] + w) / 2 + 5, cy - 32, "yes")
    note = dict(fill=REDFILL, stroke=RED, color=RED, r=4, sw=2.5)
    f.box(20, 300, 500, 120, "P5  Retrieved parameters\nare hard to reuse", **note)
    f.line([(480, 420), (480, y2 - 2)], dash=True, color=RED, arrow=False)
    f.box(20, 800, 530, 190, "P1  One spectrum at a time,\nwhile Ariel plans about\n1,000 planets", **note)
    f.box(585, 800, 530, 190, "P4  Every change of model\nor reduction means\na full re-run", **note)
    f.box(1150, 800, 530, 190, "P2  Large runs need a cluster\nP3  Minutes to hours for\none transmission spectrum", **note)
    f.line([(cx, 800), (cx, cy + 112)], dash=True, color=RED, arrow=False)
    f.line([(1430, 800), (1430, y2 + h + 3)], dash=True, color=RED, arrow=False)
    f.text(850, 1060, "P1 applies to the whole chain: each spectrum passes through all steps separately", S, color=GREY, italic=True)
    f.save("as-is-process")


def context():
    f = Fig(1700, 1290)
    ux, uw, sx, sw_, ex, ew = 15, 300, 615, 470, 1345, 340
    f.box(sx, 70, sw_, 1195, "", fill="#F6F8FC", sw=4)
    f.text(sx + sw_ / 2, 125, "Exo Retrieval platform", 40, bold=True)
    inner = ["Web interface", "Dataset and\nmodel catalogue", "Inference with\nreliability flag", "Results registry\nwith provenance", "Export (CSV, JSON)", "AI assistant and\nlive analytics"]
    for i, s in enumerate(inner):
        f.box(sx + 35, 180 + i * 179, sw_ - 70, 145, s)
    f.text(ux + uw / 2, 40, "Users", S, color=GREY, italic=True)
    f.text(ex + ew / 2, 40, "External systems", S, color=GREY, italic=True)
    users = [(130, "Retrieval\nscientist", "spectra,\nbatches", "parameters,\nintervals, flag"),
             (530, "Archive\ncurator", "search,\nexport", "records with\nprovenance"),
             (930, "Administrator\n(ML engineer)", "models,\ndatasets", "status,\nmetrics")]
    mid = (ux + uw + sx) / 2
    for y, s, a, b in users:
        f.box(ux, y, uw, 230, s, fill=SOFT, bold=True)
        f.line([(ux + uw, y + 85), (sx, y + 85)])
        f.line([(sx, y + 145), (ux + uw, y + 145)])
        f.text(mid, y + 28, a)
        f.text(mid, y + 202, b)
    ext = [(80, "Zenodo:\nABC database\n(CC BY 4.0)", "in", "spectra,\nposteriors", False),
           (390, "Kaggle: Ariel\nData Challenge\n(deferred)", "in", "instrument\ndata", True),
           (700, "Public archive,\nthrough\nreviewed papers", "out", "parameters,\nprovenance", False),
           (1010, "Language model\nservice for\nthe assistant", "both", "questions,\nanswers", False)]
    mid = (sx + sw_ + ex) / 2
    for y, s, d, lab, dash in ext:
        f.box(ex, y, ew, 210, s, fill=SOFT, dash=dash)
        a, b, c = (ex, y + 125), (sx + sw_, y + 125), 65
        if d == "in":
            f.line([a, b], dash=dash)
        elif d == "out":
            f.line([b, a])
        else:
            f.line([b, a])
            f.line([(a[0], y + 170), (b[0], y + 170)])
        f.text(mid, y + c, lab)
    f.save("context-diagram")


def sequence():
    f = Fig(1700, 1560)
    lanes = [("Retrieval scientist", 190), ("Web interface", 660), ("Inference", 1130), ("Results registry", 1510)]
    a, b, c, d = (x for _, x in lanes)
    for s, x in lanes:
        half = 180 if x < 1500 else 175
        f.box(x - half, 20, 2 * half, 95, s, bold=True)
        f.line([(x, 115), (x, 1545)], arrow=False, dash=True, color="#9AA7BC", sw=2.5)
    for y, h in ((400, 190), (1230, 200)):
        f.add(f'<rect x="20" y="{y}" width="740" height="{h}" fill="none" stroke="{LINE}" stroke-width="2.5" stroke-dasharray="6 6"/>')

    def msg(x1, x2, y, s, back=False):
        f.line([(x1, y), (x2, y)], dash=back)
        f.text((x1 + x2) / 2, y - 14 - 22 * len(s.split("\n")), s, halo=True)

    def own(x, y, s):
        f.line([(x, y), (x + 50, y), (x + 50, y + 50), (x + 4, y + 50)])
        f.text(x + 68, y + 25, s, anchor="start", halo=True)

    msg(a, b, 215, "1. upload a spectrum file")
    own(b, 275, "2. check the format and\nthe wavelength grid")
    f.text(40, 435, "A1: the file is invalid", anchor="start", italic=True, halo=True)
    msg(b, a, 550, "error and expected format", True)
    msg(b, c, 680, "3. spectrum, model version")
    own(c, 730, "sample 2,000 posterior\npoints, compute the flag")
    msg(c, d, 910, "4. result,\nprovenance")
    msg(d, c, 1020, "result identifier", True)
    msg(c, b, 1160, "medians, intervals,\nflag, identifier", True)
    f.text(40, 1265, "A2: out of distribution", anchor="start", italic=True, halo=True)
    msg(b, a, 1400, "warning, advice to run\nnested sampling", True)
    msg(b, a, 1515, "5. parameters, plots, flag", True)
    f.save("sequence-uc1")


if __name__ == "__main__":
    as_is()
    context()
    sequence()

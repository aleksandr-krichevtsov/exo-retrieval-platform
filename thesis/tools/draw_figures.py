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


def components():
    f = Fig(1700, 890)
    f.box(10, 20, 460, 130, "Browser: single-page\napplication (React)", fill=SOFT, bold=True)
    f.box(640, 20, 330, 130, "Web server\n(nginx)")
    f.box(1140, 20, 550, 130, "API gateway (Express):\ntoken check, rate limit")
    f.line([(470, 85), (640, 85)])
    f.text(555, 55, "HTTPS")
    f.line([(970, 85), (1140, 85)])
    f.text(1055, 55, "/api")
    names = [("identity", "accounts,\nroles"), ("catalog", "datasets,\nmodels"), ("retrieval", "spectra,\njobs"),
             ("registry", "results,\nexports"), ("analytics", "live state,\nevents"), ("assistant", "questions,\nsources")]
    w, gap = 260, 24
    xs = [10 + i * (w + gap) for i in range(6)]
    f.line([(1415, 150), (1415, 205)], arrow=False)
    f.line([(xs[0] + w / 2, 205), (xs[5] + w / 2, 205)], arrow=False)
    for x, (n, s) in zip(xs, names):
        f.line([(x + w / 2, 205), (x + w / 2, 255)])
        f.box(x, 255, w, 170, "")
        f.text(x + w / 2, 290, n, bold=True)
        f.text(x + w / 2, 365, s)
    for x, (n, _) in list(zip(xs, names))[:4]:
        f.box(x + 8, 440, 168, 100, "schema\n" + n, fill=SOFT, r=4, sw=2.5)
    f.box(xs[4] + 8, 440, 168, 100, "Redis:\nevents", fill=SOFT, r=4, sw=2.5)
    f.box(10, 585, 440, 170, "")
    f.text(230, 620, "inference (Python)", bold=True)
    f.text(230, 695, "neural surrogate,\nreliability flag")
    f.box(xs[2], 605, xs[4] + w - xs[2], 130, "RabbitMQ:\ncommands and events")
    for i in (2, 3):
        f.line([(xs[i] + 205, 425), (xs[i] + 205, 602)])
        f.line([(xs[i] + 236, 605), (xs[i] + 236, 428)])
    f.line([(xs[4] + 220, 605), (xs[4] + 220, 428)])
    f.line([(450, 645), (xs[2], 645)])
    f.line([(xs[2], 695), (450, 695)])
    f.box(xs[5] + 8, 440, 168, 100, "SQLite:\nchats", fill=SOFT, r=4, sw=2.5)
    f.box(xs[5], 605, w, 130, "Gemini API\n(external)", fill=SOFT, dash=True)
    f.line([(xs[5] + 220, 425), (xs[5] + 220, 602)])
    f.text(850, 825, "The four schemas belong to one PostgreSQL database. Direct REST calls between services:\n"
           "retrieval to catalog and registry, registry to catalog; the assistant reads through the gateway.", S, color=GREY, italic=True)
    f.save("components")


def er_diagram():
    f = Fig(1700, 1120)

    def frame(x, y, w, h, s, shift=0):
        f.box(x, y, w, h, "", fill="#F6F8FC", stroke="#9AA7BC", sw=3)
        f.text(x + 18 + shift, y + 32, s, anchor="start", bold=True, color=GREY)

    def ent(x, y, w, s):
        f.box(x, y, w, 70, s, fill=SOFT, r=2)
        return x, y, w

    def rel(pts, a, b, dash=False):
        """A relationship; a and b are the cardinalities at its first and last point."""
        f.line(pts, arrow=False, dash=dash, color=RED if dash else LINE)
        for (x, y), (u, v), s in ((pts[0], pts[1], a), (pts[-1], pts[-2], b)):
            if x == u:
                f.text(x + 18, y + (22 if v > y else -22), s, color=RED if dash else INK)
            else:
                f.text(x + (20 if u > x else -20), y - 24, s, color=RED if dash else INK)

    frame(30, 10, 500, 470, "identity")
    frame(560, 10, 1130, 470, "catalog")
    frame(30, 520, 830, 590, "retrieval", 62)
    frame(930, 520, 760, 590, "registry")
    ent(60, 80, 160, "users")
    ent(360, 80, 140, "roles")
    ent(170, 270, 220, "action_log")
    rel([(220, 115), (360, 115)], "n", "m")
    rel([(195, 150), (195, 270)], "1", "n")
    ent(590, 80, 180, "licences")
    ent(890, 80, 190, "datasets")
    ent(1230, 80, 330, "dataset_versions")
    rel([(770, 115), (890, 115)], "1", "n")
    rel([(1080, 115), (1230, 115)], "1", "n")
    ent(590, 240, 160, "models")
    ent(870, 240, 290, "model_versions")
    ent(1330, 235, 260, "dataset_splits")
    ent(590, 390, 220, "parameters")
    ent(1330, 390, 290, "split_instances")
    rel([(750, 275), (870, 275)], "1", "n")
    rel([(1260, 150), (1260, 275), (1160, 275)], "1", "n")
    rel([(1450, 150), (1450, 235)], "1", "n")
    rel([(1450, 305), (1450, 390)], "1", "n")
    rel([(810, 425), (940, 425), (940, 310)], "m", "n")
    ent(110, 590, 340, "wavelength_grids")
    ent(630, 590, 190, "grid_bins")
    ent(110, 760, 160, "spectra")
    ent(500, 760, 320, "spectrum_points")
    ent(110, 960, 160, "batches")
    ent(640, 960, 160, "jobs")
    rel([(450, 625), (630, 625)], "1", "n")
    rel([(190, 660), (190, 760)], "1", "n")
    rel([(270, 795), (500, 795)], "1", "n")
    rel([(190, 830), (190, 905), (740, 905), (740, 960)], "1", "n")
    rel([(270, 995), (640, 995)], "1", "n")
    ent(1290, 590, 160, "exports")
    ent(1290, 760, 360, "result_parameters")
    ent(1290, 960, 385, "provenance_records")
    ent(970, 960, 160, "results")
    rel([(1000, 960), (1000, 625), (1290, 625)], "n", "m")
    rel([(1080, 960), (1080, 795), (1290, 795)], "1", "n")
    rel([(1130, 995), (1290, 995)], "1", "1")
    rel([(800, 995), (970, 995)], "1", "1", dash=True)
    rel([(720, 1030), (720, 1075), (895, 1075), (895, 500), (1040, 500), (1040, 310)], "n", "1", dash=True)
    rel([(110, 795), (52, 795), (52, 500), (85, 500), (85, 150)], "n", "1", dash=True)
    f.save("er-diagram")


def messages():
    f = Fig(1700, 1120)
    lanes = [("Browser, gateway", 175, 330), ("retrieval", 590, 230), ("RabbitMQ", 985, 230), ("inference", 1270, 220), ("registry", 1570, 220)]
    a, b, c, d, e = (x for _, x, _ in lanes)
    for s, x, w in lanes:
        f.box(x - w / 2, 15, w, 80, s, bold=True)
        f.line([(x, 95), (x, 1110)], arrow=False, dash=True, color="#9AA7BC", sw=2.5)

    def msg(x1, x2, y, s, back=False, at=None):
        f.line([(x1, y), (x2, y)], dash=back)
        f.text(at or (x1 + x2) / 2, y - 31, s, halo=True)

    def own(x, y, s, left=False):
        k = -1 if left else 1
        f.line([(x, y), (x + 45 * k, y), (x + 45 * k, y + 50), (x + 4 * k, y + 50)])
        f.text(x + 62 * k, y + 25, s, anchor="end" if left else "start", halo=True)

    msg(a, b, 160, "1. start a job")
    own(b, 195, "2. ask the catalog about the model; save the job\nand its message in one transaction")
    msg(b, a, 320, "3. accepted: queued", True)
    msg(b, c, 390, "4. InferenceRequested")
    msg(c, d, 450, "5. one at a time")
    own(d, 480, "6. run the model", True)
    msg(d, c, 610, "7. completed")
    msg(c, b, 670, "8. answer")
    msg(b, c, 735, "9. ResultProduced")
    msg(c, e, 795, "10. result with provenance")
    own(e, 830, "11. store once,\nin one transaction", True)
    msg(e, c, 955, "12. ResultStored")
    msg(c, b, 1015, "13. job succeeded")
    msg(a, b, 1040, "14. ask for the state")
    msg(b, a, 1095, "succeeded", True)
    f.save("message-flow")


def azure():
    f = Fig(1700, 1010)
    f.text(190, 40, "GitHub", color=GREY, italic=True)
    f.box(10, 70, 360, 130, "Actions: checks,\nimages, release", fill=SOFT)
    f.box(10, 330, 360, 130, "Container Registry:\nimages of a commit", fill=SOFT)
    f.line([(190, 200), (190, 330)])
    f.box(10, 790, 360, 110, "User's browser", fill=SOFT, bold=True)
    f.box(520, 15, 1170, 985, "", fill="#F6F8FC", sw=4)
    f.text(545, 52, "Microsoft Azure, resource group (Sweden Central)", anchor="start", bold=True)
    f.line([(370, 110), (520, 110)])
    f.text(446, 82, "OIDC")
    f.box(560, 95, 330, 130, "Blob Storage:\nmodel file", fill=SOFT)
    f.box(940, 95, 330, 130, "Key Vault:\n13 secrets", fill=SOFT)
    f.box(1320, 95, 330, 130, "Log Analytics,\nalert rules", fill=SOFT)
    f.box(545, 305, 1120, 680, "", fill=SOFT, stroke="#9AA7BC", sw=3)
    f.text(1640, 340, "Virtual network", anchor="end", color=GREY, italic=True)
    f.box(570, 375, 1070, 430, "", fill="#F6F8FC")
    f.text(1615, 410, "Container Apps environment: eleven apps", anchor="end", bold=True)
    f.line([(370, 395), (567, 395)])
    f.text(446, 367, "pull")
    f.box(600, 660, 200, 110, "web\n(public)", bold=True)
    f.box(860, 660, 190, 110, "gateway")
    f.line([(370, 845), (470, 845), (470, 715), (600, 715)])
    f.text(445, 885, "HTTPS")
    f.line([(800, 715), (860, 715)])
    f.box(1110, 600, 290, 170, "identity,\ncatalog, retrieval,\nregistry")
    f.box(1430, 600, 180, 170, "analytics,\nassistant")
    f.line([(1080, 715), (1080, 788), (1520, 788), (1520, 772)])
    f.line([(1050, 715), (1110, 715)])
    f.box(600, 450, 250, 110, "inference")
    f.box(1110, 450, 220, 100, "RabbitMQ")
    f.box(1390, 450, 220, 100, "Redis")
    f.line([(850, 500), (1110, 500)])
    f.line([(1110, 525), (853, 525)])
    f.text(775, 900, "Not drawn: other links", color=GREY, italic=True)
    f.text(775, 943, "to RabbitMQ and Redis", color=GREY, italic=True)
    f.line([(725, 225), (725, 450)])
    f.box(1010, 860, 630, 100, "PostgreSQL 16 (managed),\nprivate subnet")
    f.line([(1255, 770), (1255, 860)])
    f.save("azure-deployment")


if __name__ == "__main__":
    as_is()
    context()
    sequence()
    components()
    er_diagram()
    messages()
    azure()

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


def pipeline():
    f = Fig(1700, 1530)
    f.box(20, 20, 500, 110, "Push to the main branch\nor pull request", fill=SOFT, bold=True)
    f.box(20, 180, 1660, 520, "", fill="#F6F8FC", stroke="#9AA7BC")
    f.text(45, 215, "Continuous integration (workflow ci): every check must pass", anchor="start", bold=True, color=GREY)
    f.line([(230, 130), (230, 180)])
    checks = [("node", "style, build, tests,\naudit of packages"), ("web", "style, build, tests,\nbrowser tests"), ("python", "inference: tests,\naudit of packages"),
              ("assistant", "tests, search quality,\naudit of packages"), ("ml", "tests, model and\nevidence agree"), ("integration", "real database, broker,\ncache; contracts"),
              ("containers", "image rules, pinned\nversions, nginx"), ("db-cloud", "set-up of a managed\ndatabase"), ("infra", "templates, scripts with\na simulated cloud")]
    for i, (n, d) in enumerate(checks):
        x, y = 45 + (i % 3) * 543, 245 + (i // 3) * 148
        f.box(x, y, 523, 132, "")
        f.text(x + 262, y + 27, n, bold=True)
        f.text(x + 262, y + 85, d)
    f.box(20, 755, 760, 150, "images: build eleven images once, scan them\nfor known vulnerabilities, publish them\nunder the commit number", fill="#E3EDF9")
    f.line([(400, 700), (400, 755)])
    f.box(20, 960, 1660, 550, "", fill="#F6F8FC", stroke="#9AA7BC")
    f.text(45, 995, "Continuous delivery (workflow cd)", anchor="start", bold=True, color=GREY)
    f.line([(400, 905), (400, 960)])
    f.text(425, 933, "main branch only", anchor="start", italic=True, color=GREY)
    row = [(45, 370, "plan: list what\nwould change"), (465, 370, "manual approval\nby the author"), (885, 350, "infrastructure,\nthen migration"), (1285, 370, "new versions of\nthe applications")]
    for i, (x, w, t) in enumerate(row):
        f.box(x, 1030, w, 120, t, fill="#FFF6DC" if i == 1 else FILL)
        if i:
            f.line([(row[i - 1][0] + row[i - 1][1], 1090), (x, 1090)])
    f.box(1125, 1215, 530, 120, "check: health of every app,\none complete retrieval")
    f.line([(1470, 1150), (1470, 1215)])
    f.box(465, 1215, 500, 120, "released", fill="#E3F1E3")
    f.line([(1125, 1275), (965, 1275)])
    f.text(1045, 1245, "pass")
    f.box(465, 1375, 500, 110, "previous version returns", fill=REDFILL, stroke=RED, color=RED)
    f.line([(1390, 1335), (1390, 1430), (965, 1430)], color=RED)
    f.text(1175, 1400, "fail", color=RED)
    f.box(45, 1215, 340, 120, "uptime: public\naddress checked")
    f.line([(465, 1275), (385, 1275)], dash=True)
    f.text(45, 1410, "A failed migration ends\nthe release; the running\nversion stays.", anchor="start", italic=True, color=GREY)
    f.save("cicd-pipeline")


def analytics():
    f = Fig(1700, 1050)
    for x, n in ((20, "retrieval"), (300, "inference"), (580, "registry")):
        f.box(x, 20, 250, 80, n, bold=True)
        f.line([(x + 125, 100), (x + 125, 165)])
    f.text(850, 60, "each change of a job\nis an event", anchor="start", italic=True, color=GREY)
    f.box(20, 165, 810, 90, "RabbitMQ: exchange of events, own queue")
    f.box(20, 310, 1120, 720, "", fill="#F6F8FC", stroke="#9AA7BC")
    f.text(45, 345, "Service analytics", anchor="start", bold=True, color=GREY)
    f.line([(425, 255), (425, 375)])
    f.box(45, 375, 1070, 140, "")
    f.text(580, 405, "1. Ingestion", bold=True)
    f.text(580, 467, "check against the message schema; keep only listed fields;\nuser identifier becomes a keyed hash")
    f.line([(580, 515), (580, 555)])
    f.box(45, 555, 1070, 140, "")
    f.text(580, 585, "2. Processing", bold=True)
    f.text(580, 647, "drop repeated events; count jobs; windows of 1, 5 and 15 min:\nmedian and 95th percentile of times, share of flags and failures")
    f.line([(580, 695), (580, 735)])
    f.box(45, 735, 1070, 140, "")
    f.text(580, 765, "3. Storage and delivery", bold=True)
    f.text(580, 827, "current state by request; stream of updates to every client;\nslow clients are disconnected")
    f.box(45, 925, 1070, 85, "Redis: last 15 minutes, exchange between copies of the service", fill=SOFT)
    f.line([(540, 875), (540, 925)])
    f.line([(620, 925), (620, 875)])
    f.box(1290, 735, 390, 140, "API gateway,\nweb server:\ntoken check")
    f.line([(1115, 805), (1290, 805)])
    f.text(1203, 775, "SSE")
    f.box(1290, 375, 390, 190, "Browser: page\nwith live charts;\nreconnects by itself", fill=SOFT, bold=True)
    f.line([(1485, 735), (1485, 565)])
    f.save("analytics-path")


def crypto():
    f = Fig(1700, 1180)
    f.box(20, 20, 800, 560, "", fill="#F6F8FC", stroke="#9AA7BC")
    f.text(45, 55, "Platform (online)", anchor="start", bold=True, color=GREY)
    f.box(45, 90, 750, 100, "identity: passwords as Argon2id hashes,\nsigned session tokens")
    f.box(45, 210, 750, 145, "inference: starts only if the hash of the model\nfile equals the released one\n(switched on in the cloud)")
    f.box(45, 375, 750, 180, "registry: hashes of the spectrum and of\nthe model in the provenance record;\nthe database freezes shared values")
    f.box(880, 20, 800, 560, "", fill="#F6F8FC", stroke="#9AA7BC")
    f.text(905, 55, "Computer of the publisher (separate)", anchor="start", bold=True, color=GREY)
    f.box(905, 90, 750, 140, "private key Ed25519,\nin a file encrypted with a passphrase", fill="#FFF6DC")
    f.box(905, 375, 750, 180, "command-line tool: reads the public result,\ncompares the model with the release\nmanifest, signs the result")
    f.line([(1280, 230), (1280, 375)])
    f.line([(795, 465), (905, 465)])
    f.box(20, 660, 1660, 260, "", fill="#F6F8FC", stroke="#9AA7BC")
    f.text(45, 695, "Public repository", anchor="start", bold=True, color=GREY)
    for x, t in ((45, "release manifest:\nhashes of 15 files,\nsigned"), (455, "experiment log:\neach entry holds the\nprevious hash"), (865, "signed checkpoint\nof the log; signed\nresults"), (1275, "public keys with\nstatus (active,\nretired, revoked)")):
        f.box(x, 725, 380, 170, t, fill=SOFT)
    f.line([(1280, 580), (1280, 660)])
    f.box(20, 1000, 790, 150, "every build: signatures, hashes, and\nthe log may only grow")
    f.box(890, 1000, 790, 150, "any reader, without the platform:\nverifier in Python or Node.js", bold=True, fill=SOFT)
    f.line([(415, 920), (415, 1000)])
    f.line([(1285, 920), (1285, 1000)])
    f.save("crypto-overview")


def frontend():
    f = Fig(1700, 1010)
    f.box(20, 20, 1160, 970, "", fill="#F6F8FC", stroke="#9AA7BC")
    f.text(45, 55, "Browser: single-page application", anchor="start", bold=True, color=GREY)
    f.box(45, 90, 1110, 100, "Router: 17 pages, each loaded when opened;\npages of a role are guarded")
    f.box(45, 240, 1110, 140, "")
    f.text(600, 270, "Pages", bold=True)
    f.text(600, 332, "sign-in, new retrieval, batches, results, registry, reports,\nlive analytics, assistant, administration, design system")
    f.box(45, 430, 1110, 140, "")
    f.text(600, 460, "Domain functions", bold=True)
    f.text(600, 522, "sign-in, retrieval, results, registry, analytics, assistant,\ndisplay settings; file check, in a background thread for batches")
    f.box(45, 620, 530, 140, "")
    f.text(310, 650, "General components", bold=True)
    f.text(310, 712, "forms, tables, dialogs,\nplots; colours of two themes")
    f.box(625, 620, 530, 140, "")
    f.text(890, 650, "State", bold=True)
    f.text(890, 712, "server data: query cache;\nsession, display: small stores")
    f.box(625, 820, 530, 140, "")
    f.text(890, 850, "Request function", bold=True)
    f.text(890, 912, "typed calls, token,\none form of errors")
    for a, b in (((600, 190), (600, 240)), ((600, 380), (600, 430)), ((310, 570), (310, 620)), ((890, 570), (890, 620)), ((890, 760), (890, 820))):
        f.line([a, b])
    f.box(1330, 820, 350, 140, "Web server,\nAPI gateway", fill=SOFT, bold=True)
    f.line([(1155, 890), (1330, 890)])
    f.text(1243, 860, "/api")
    f.save("frontend-layers")


def assistant():
    f = Fig(1700, 1250)
    f.box(20, 20, 420, 110, "Page Assistant:\nquestion, picture", fill=SOFT, bold=True)
    f.box(520, 20, 1160, 1210, "", fill="#F6F8FC", stroke="#9AA7BC")
    f.text(545, 55, "Service assistant", anchor="start", bold=True, color=GREY)
    f.line([(440, 75), (480, 75), (480, 165), (545, 165)])
    steps = (
        (85, 160, "1. Input check", "limits for each user; length, hidden characters;\nattempts to change the instructions"),
        (285, 160, "2. Tools", "a small model proposes, the service checks and calls;\nread only, with the access token of the user"),
        (485, 160, "3. Search", "by words and by similarity; passages below the\nrelevance limit are dropped"),
        (775, 160, "4. Answer of the language model", "instructions, evidence and question in separate blocks;\nsecond model if the first fails"),
        (975, 205, "5. Check of the answer", "citations that do not exist are removed;\nnumbers without evidence are marked;\nno secret text in the answer"))
    for y, h, head, body in steps:
        f.box(545, y, 1110, h, "")
        f.text(1100, y + 32, head, bold=True)
        f.text(1100, y + 32 + (h - 32) / 2, body)
    for a, b in ((245, 285), (445, 485), (935, 975)):
        f.line([(1100, a), (1100, b)])
    f.line([(1100, 645), (1100, 775)])
    f.text(1125, 710, "evidence found", anchor="start", halo=True)
    f.box(20, 660, 420, 110, "Refusal without\na language model", stroke=RED, fill=REDFILL)
    f.line([(900, 645), (900, 715), (440, 715)], color=RED)
    f.text(690, 690, "nothing found", color=RED, halo=True)
    f.box(20, 310, 420, 110, "API gateway: own\njobs and results", fill=SOFT)
    f.line([(545, 365), (440, 365)])
    f.box(20, 510, 420, 110, "Knowledge base:\ndocuments, articles", fill=SOFT)
    f.line([(545, 565), (440, 565)])
    f.box(20, 800, 420, 110, "Gemini (Google),\noutside the platform", fill=SOFT, dash=True)
    f.line([(545, 855), (440, 855)])
    f.box(20, 1020, 420, 110, "Answer with sources\nand warnings", fill=SOFT, bold=True)
    f.line([(545, 1075), (440, 1075)])
    f.save("assistant-pipeline")


def networks():
    f = Fig(1700, 1180)
    f.box(20, 20, 300, 90, "Browser", fill=SOFT, bold=True)

    def zone(x, y, w, h, name):
        f.box(x, y, w, h, "", fill="#F6F8FC", stroke="#9AA7BC")
        f.text(x + 20, y + 32, name, anchor="start", bold=True, color=GREY)

    zone(20, 190, 1160, 560, "Network app")
    f.box(45, 250, 260, 90, "web server")
    f.box(385, 250, 260, 90, "gateway")
    f.line([(285, 110), (285, 250)])
    f.text(310, 150, "open port of the platform, network public", anchor="start", halo=True)
    f.line([(305, 295), (385, 295)])
    f.box(385, 420, 770, 90, "identity, catalog, retrieval, registry, analytics")
    f.line([(515, 340), (515, 420)])
    f.box(895, 250, 260, 90, "assistant")
    f.line([(645, 295), (895, 295)])
    zone(1260, 190, 420, 180, "Network llm")
    f.box(1285, 250, 370, 90, "way to Gemini", dash=True, fill=SOFT)
    f.line([(1155, 295), (1285, 295)])
    f.box(45, 560, 1110, 165, "", fill="#E6ECF6", stroke="#9AA7BC")
    f.text(65, 592, "Network data", anchor="start", bold=True, color=GREY)
    for x, w, n in ((65, 250, "PostgreSQL"), (335, 250, "RabbitMQ"), (605, 250, "Redis"), (885, 250, "inference")):
        f.box(x, 620, w, 85, n)
    for x in (460, 730, 1000):
        f.line([(x, 510), (x, 560)])
    zone(20, 800, 1160, 360, "Network monitoring")
    for x, w, n in ((45, 250, "Prometheus"), (325, 250, "Loki"), (605, 250, "Jaeger"), (885, 270, "cAdvisor")):
        f.box(x, 860, w, 85, n)
    f.box(45, 980, 530, 85, "Alertmanager")
    f.box(605, 980, 550, 85, "Grafana (also network public)")
    f.text(600, 1115, "reads metrics, logs and traces of all services", italic=True, color=GREY)
    zone(1260, 800, 420, 180, "Network mail")
    f.box(1285, 860, 370, 90, "Mailpit")
    f.line([(310, 1065), (310, 1090), (1470, 1090), (1470, 950)])
    f.line([(1155, 465), (1600, 465), (1600, 860)])
    f.text(1580, 640, "identity:\npassword\nmails", anchor="end", halo=True)
    f.save("container-networks")


if __name__ == "__main__":
    as_is()
    context()
    sequence()
    components()
    er_diagram()
    messages()
    azure()
    pipeline()
    analytics()
    crypto()
    frontend()
    assistant()
    networks()

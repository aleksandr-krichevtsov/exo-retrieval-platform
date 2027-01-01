"""Draws the full database schema for the appendix: one image per PostgreSQL schema, every table with every column.

    python thesis/tools/draw_schema.py        writes thesis/figures/schema-<name>.svg and .png

Reads db/docs/logical-schema.dot, which db/scripts/generate_docs.py builds from the live database, so nothing is typed by
hand here: this script only splits that file, marks the references without a foreign key (REF) and sets the size, because the
picture in db/docs would be printed with letters far below the 10 pt of rule 7.2. Needs graphviz (dot) and rsvg-convert.
"""
import html
import os
import re
import subprocess

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.join(HERE, "..", "..")
OUT = os.path.join(HERE, "..", "figures")
PT = 10                                       # text size in print; the image is placed at its natural size
FILL = {"identity": "#E8E1FF", "registry": "#FFE9D6", "catalog": "#DCE9FF", "retrieval": "#DDF5E5"}
# columns of the image from left to right, tables from top to bottom; chosen by hand so that the image fits 17 cm x 22 cm
COLUMNS = {
    "identity": [["action_log", "deletion_requests", "password_reset_tokens", "user_roles"], ["action_types", "users", "roles"]],
    "catalog": [["model_version_parameters", "parameters", "models", "model_statuses", "split_instances", "split_types", "licences"],
                ["model_versions", "dataset_versions", "dataset_splits", "datasets"]],
    "retrieval": [["jobs", "spectrum_points", "grid_bins", "outbox", "inbox"], ["batches", "job_statuses", "spectra", "wavelength_grids"]],
    "registry": [["export_items", "result_parameters", "provenance_records", "outbox", "inbox"], ["exports", "export_formats", "results", "visibilities"]],
}
GAP = {"identity": (0.18, 0.7), "catalog": (0.13, 0.6), "retrieval": (0.13, 0.8), "registry": (0.13, 0.7)}


def references():
    """Columns that hold the identifier of another schema's row, from the list at the end of the data dictionary."""
    text = open(os.path.join(ROOT, "db", "docs", "data-dictionary.md"), encoding="utf-8").read()
    return {tuple(m) for m in re.findall(r"^\| `(\w+)\.(\w+)\.(\w+)` \|", text, re.M)}


def table(schema, name, label, refs):
    rows = re.findall(r'<TR><TD ALIGN="LEFT">([\w,]*)</TD><TD ALIGN="LEFT">(?:<B>)?(\w+)(?:</B>)?</TD><TD ALIGN="LEFT"><FONT[^>]*>([^<]*)</FONT>', label)
    if not rows:
        raise SystemExit(f"no columns found for {schema}.{name}")
    cells = f'<TR><TD BGCOLOR="#444444" COLSPAN="3"><FONT COLOR="white"><B>{name}</B></FONT></TD></TR>'
    for key, col, typ in rows:
        key = ",".join(k for k in (key, "REF" if (schema, name, col) in refs else "") if k)
        c = f"<B>{col}</B>" if "PK" in key else col
        cells += f'<TR><TD ALIGN="LEFT">{key}&#160;</TD><TD ALIGN="LEFT">{c}&#160;&#160;&#160;</TD><TD ALIGN="LEFT"><FONT COLOR="#555555">{html.escape(typ)}&#160;</FONT></TD></TR>'
    return f'"{name}" [label=<<TABLE BORDER="1" CELLBORDER="0" CELLSPACING="0" CELLPADDING="1" BGCOLOR="white">{cells}</TABLE>>];', len(rows)


def main():
    dot = open(os.path.join(ROOT, "db", "docs", "logical-schema.dot"), encoding="utf-8").read()
    nodes = re.findall(r'^\s*"(\w+)\.(\w+)" \[label=<(<TABLE.*)>\];$', dot, re.M)
    edges = re.findall(r'^\s*"(\w+)\.(\w+)" -> "(\w+)\.(\w+)"(.*);$', dot, re.M)
    refs, seen = references(), 0
    for schema, cols in COLUMNS.items():
        nodesep, ranksep = GAP[schema]
        body, columns, names = [], 0, []
        for s, name, label in nodes:
            if s == schema:
                line, n = table(s, name, label, refs)
                body.append(line)
                columns += n
                names.append(name)
        if sorted(names) != sorted(t for c in cols for t in c):
            raise SystemExit(f"{schema}: the tables of COLUMNS and of the database differ: {sorted(names)}")
        seen += len(names)
        for c in cols:
            body.append("{rank=same; " + " -> ".join(f'"{t}"' for t in c) + " [style=invis]}")
        body.append(f'"{cols[0][0]}" -> "{cols[1][0]}" [style=invis];')
        left = set(cols[0])
        for s, a, t, b, attr in edges:
            if s == t == schema and "dashed" not in attr:
                # an arrow from right to left is given to graphviz the other way round, or it would move the table
                body.append(f'"{b}" -> "{a}" [dir=back];' if b in left and a not in left else f'"{a}" -> "{b}"' + (" [constraint=false];" if (a in left) == (b in left) else ";"))
        g = (f'digraph g {{ graph [rankdir=LR, nodesep={nodesep}, ranksep={ranksep}, bgcolor="{FILL[schema]}", pad=0.08, margin=0];\n'
             f'node [shape=plain, fontname="Liberation Sans", fontsize={PT}]; edge [color="#444444", arrowsize=0.6];\n' + "\n".join(body) + "\n}")
        svg = os.path.join(OUT, f"schema-{schema}.svg")
        subprocess.run(["dot", "-Tsvg", "-o", svg], input=g, text=True, check=True)
        w, h = (float(x) for x in re.search(r'width="([\d.]+)pt" height="([\d.]+)pt"', open(svg, encoding="utf-8").read()).groups())
        subprocess.run(["rsvg-convert", "-w", str(round(w / 72 * 300)), "-o", svg[:-4] + ".png", svg], check=True)
        print(f"{schema}: {len(names)} tables, {columns} columns, {w / 72 * 25.4:.0f} x {h / 72 * 25.4:.0f} mm at {PT} pt")
    print("tables:", seen, "references:", len(refs))


if __name__ == "__main__":
    main()

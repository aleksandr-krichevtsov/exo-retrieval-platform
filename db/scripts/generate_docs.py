#!/usr/bin/env python3
"""Generates db/docs/data-dictionary.md and db/docs/logical-schema.dot from the live database.

The texts come from COMMENT ON statements in the migrations, so the dictionary cannot drift
away from the real structure. Needs only Python 3 and the psql client.

Usage:
    DATABASE_URL=postgres://exo_admin:<password>@localhost:5432/exo python3 db/scripts/generate_docs.py
    dot -Tpng -Gdpi=110 db/docs/logical-schema.dot -o db/docs/logical-schema.png   # Graphviz
"""
import os
import subprocess
import sys
from collections import defaultdict
from pathlib import Path

SCHEMAS = ["identity", "catalog", "retrieval", "registry"]
COLORS = {"identity": "#E8E1FF", "catalog": "#DCEBFF", "retrieval": "#DDF5E4", "registry": "#FFE9D6"}
DOCS = Path(__file__).resolve().parent.parent / "docs"

# References between services: stored as plain identifiers, deliberately without foreign keys.
LOGICAL_REFS = [
    ("retrieval.spectra.owner_user_id", "identity.users.user_id"),
    ("retrieval.batches.owner_user_id", "identity.users.user_id"),
    ("retrieval.jobs.model_version_id", "catalog.model_versions.model_version_id"),
    ("registry.results.job_id", "retrieval.jobs.job_id"),
    ("registry.results.owner_user_id", "identity.users.user_id"),
    ("registry.results.model_version_id", "catalog.model_versions.model_version_id"),
    ("registry.result_parameters.parameter_id", "catalog.parameters.parameter_id"),
    ("registry.provenance_records.dataset_version_id", "catalog.dataset_versions.dataset_version_id"),
    ("registry.provenance_records.agent_user_id", "identity.users.user_id"),
    ("registry.exports.requested_by_user_id", "identity.users.user_id"),
    ("identity.action_log.entity_id", "(object in another service)"),
]


def q(sql):
    url = os.environ.get("DATABASE_URL")
    if not url:
        sys.exit("Set DATABASE_URL to the exo_admin connection string")
    out = subprocess.run(["psql", url, "-X", "-At", "-F", "\x1f", "-v", "ON_ERROR_STOP=1", "-c", sql],
                         capture_output=True, text=True)
    if out.returncode != 0:
        sys.exit(out.stderr)
    return [line.split("\x1f") for line in out.stdout.splitlines() if line]


def in_schemas():
    return ", ".join(f"'{s}'" for s in SCHEMAS)


def load():
    tables = q(f"""
        SELECT n.nspname, c.relname, c.relkind, coalesce(obj_description(c.oid), '')
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname IN ({in_schemas()}) AND c.relkind IN ('r', 'v')
        ORDER BY n.nspname, c.relkind, c.relname""")
    columns = q(f"""
        SELECT n.nspname, c.relname, a.attname, format_type(a.atttypid, a.atttypmod),
               CASE WHEN a.attnotnull THEN 'no' ELSE 'yes' END,
               coalesce(pg_get_expr(d.adbin, d.adrelid), CASE WHEN a.attidentity <> '' THEN 'identity' ELSE '' END),
               coalesce(col_description(c.oid, a.attnum), '')
        FROM pg_attribute a
        JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
        LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
        WHERE n.nspname IN ({in_schemas()}) AND c.relkind IN ('r', 'v') AND a.attnum > 0 AND NOT a.attisdropped
        ORDER BY n.nspname, c.relname, a.attnum""")
    constraints = q(f"""
        SELECT n.nspname, c.relname, con.contype, con.conname, pg_get_constraintdef(con.oid)
        FROM pg_constraint con
        JOIN pg_class c ON c.oid = con.conrelid JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname IN ({in_schemas()})
        ORDER BY n.nspname, c.relname, con.contype, con.conname""")
    keycols = q(f"""
        SELECT n.nspname, c.relname, con.contype, a.attname
        FROM pg_constraint con
        JOIN pg_class c ON c.oid = con.conrelid JOIN pg_namespace n ON n.oid = c.relnamespace
        JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = ANY (con.conkey)
        WHERE n.nspname IN ({in_schemas()}) AND con.contype IN ('p', 'f', 'u')""")
    fks = q(f"""
        SELECT n.nspname, c.relname, fn.nspname, fc.relname, con.conname
        FROM pg_constraint con
        JOIN pg_class c ON c.oid = con.conrelid JOIN pg_namespace n ON n.oid = c.relnamespace
        JOIN pg_class fc ON fc.oid = con.confrelid JOIN pg_namespace fn ON fn.oid = fc.relnamespace
        WHERE con.contype = 'f' AND n.nspname IN ({in_schemas()})
        ORDER BY 1, 2, 5""")
    indexes = q(f"""
        SELECT schemaname, tablename, indexname, indexdef FROM pg_indexes
        WHERE schemaname IN ({in_schemas()})
          AND indexname NOT IN (SELECT conname FROM pg_constraint)
        ORDER BY 1, 2, 3""")
    routines = q(f"""
        SELECT n.nspname, p.proname, CASE p.prokind WHEN 'p' THEN 'procedure' ELSE 'function' END,
               pg_get_function_identity_arguments(p.oid), coalesce(obj_description(p.oid), '')
        FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname IN ({in_schemas()}) ORDER BY 1, 2""")
    triggers = q(f"""
        SELECT n.nspname, c.relname, t.tgname, pg_get_triggerdef(t.oid)
        FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE NOT t.tgisinternal AND n.nspname IN ({in_schemas()}) ORDER BY 1, 2, 3""")
    grants = q(f"""
        SELECT table_schema, table_name, grantee, string_agg(privilege_type, ', ' ORDER BY privilege_type)
        FROM information_schema.role_table_grants
        WHERE table_schema IN ({in_schemas()}) AND grantee <> 'exo_admin'
        GROUP BY 1, 2, 3 ORDER BY 1, 2, 3""")
    counts = {}
    for s, t, kind, _ in tables:
        if kind == "r":
            counts[(s, t)] = q(f'SELECT count(*) FROM "{s}"."{t}"')[0][0]
    return tables, columns, constraints, keycols, fks, indexes, routines, triggers, grants, counts


def esc(text):
    return text.replace("|", "\\|").replace("\n", " ")


def dictionary(data):
    tables, columns, constraints, keycols, fks, indexes, routines, triggers, grants, counts = data
    cols = defaultdict(list)
    for s, t, *rest in columns:
        cols[(s, t)].append(rest)
    keys = defaultdict(set)
    for s, t, kind, col in keycols:
        keys[(s, t, col)].add({"p": "PK", "f": "FK", "u": "UQ"}[kind])
    cons = defaultdict(list)
    for s, t, kind, name, definition in constraints:
        cons[(s, t)].append((kind, name, definition))
    idx = defaultdict(list)
    for s, t, name, definition in indexes:
        idx[(s, t)].append((name, definition))
    trg = defaultdict(list)
    for s, t, name, definition in triggers:
        trg[(s, t)].append((name, definition))
    grt = defaultdict(list)
    for s, t, grantee, privs in grants:
        grt[(s, t)].append((grantee, privs))

    out = ["# Data dictionary", "",
           "Generated from the database by `db/scripts/generate_docs.py`; the descriptions are the",
           "`COMMENT ON` texts of the migrations. Do not edit by hand: change a migration and regenerate.", "",
           "Legend: PK primary key, FK foreign key, UQ unique. Row counts are those of the test data.", ""]
    for schema in SCHEMAS:
        desc = q(f"SELECT coalesce(obj_description('{schema}'::regnamespace), '')")
        out += [f"## Schema `{schema}`", "", desc[0][0] if desc and desc[0] else "", ""]
        for s, t, kind, comment in tables:
            if s != schema:
                continue
            title = "Table" if kind == "r" else "View"
            out += [f"### {title} `{s}.{t}`", "", comment, ""]
            if kind == "r":
                out += [f"Rows in the test data: {counts[(s, t)]}.", ""]
            out += ["| Column | Type | Null | Default | Key | Description |", "|---|---|---|---|---|---|"]
            for name, typ, nullable, default, cdesc in cols[(s, t)]:
                key = ", ".join(sorted(keys.get((s, t, name), [])))
                out.append(f"| `{name}` | {typ} | {nullable} | {esc(default)} | {key} | {esc(cdesc)} |")
            out.append("")
            if cons[(s, t)]:
                out += ["Constraints:", ""]
                order = {"p": 0, "f": 1, "u": 2, "c": 3}
                for kind_c, name, definition in sorted(cons[(s, t)], key=lambda c: (order.get(c[0], 9), c[1])):
                    out.append(f"- `{name}`: `{definition}`")
                out.append("")
            if idx[(s, t)]:
                out += ["Indexes (besides those of the keys):", ""]
                for name, definition in idx[(s, t)]:
                    out.append(f"- `{name}`: `{definition.split(' USING ', 1)[1]}`"
                               + (" (unique)" if definition.startswith("CREATE UNIQUE") else ""))
                out.append("")
            if trg[(s, t)]:
                out += ["Triggers:", ""]
                for name, definition in trg[(s, t)]:
                    out.append(f"- `{name}`: `{definition.split(' ON ', 1)[0].split('TRIGGER ' + name + ' ', 1)[1]}`")
                out.append("")
            if grt[(s, t)]:
                out += ["Privileges: " + "; ".join(f"`{g}`: {p}" for g, p in grt[(s, t)]) + ".", ""]
        rs = [r for r in routines if r[0] == schema]
        if rs:
            out += [f"### Functions and procedures of `{schema}`", ""]
            for _, name, kind, args, comment in rs:
                out.append(f"- {kind} `{schema}.{name}({args})`" + (f": {comment}" if comment else ""))
            out.append("")
    out += ["## References between services", "",
            "Each service owns one schema. A reference to an object of another service is stored as a plain",
            "identifier without a foreign key, so that the services stay independent. The owning service",
            "checks such identifiers through the other service's API.", "",
            "| Column | Refers to |", "|---|---|"]
    out += [f"| `{a}` | `{b}` |" for a, b in LOGICAL_REFS]
    out.append("")
    (DOCS / "data-dictionary.md").write_text("\n".join(out), encoding="utf-8")


def diagram(data):
    tables, columns, _, keycols, fks, *_ = data
    cols = defaultdict(list)
    for s, t, name, typ, *_ in columns:
        cols[(s, t)].append((name, typ))
    keys = defaultdict(set)
    for s, t, kind, col in keycols:
        keys[(s, t, col)].add(kind)
    lines = ["digraph logical_schema {",
             '  graph [rankdir=LR, fontname="Helvetica", fontsize=20, labelloc=t, nodesep=0.35, ranksep=1.1,',
             '         label="exo-retrieval-platform: logical database schema (one schema per service)"];',
             '  node [shape=plain, fontname="Helvetica", fontsize=11];',
             '  edge [fontname="Helvetica", fontsize=9, color="#555555", arrowsize=0.7];']
    for schema in SCHEMAS:
        lines += [f"  subgraph cluster_{schema} {{",
                  f'    label="schema {schema}"; style="rounded,filled"; fillcolor="{COLORS[schema]}"; color="#888888"; fontsize=16;']
        for s, t, kind, _ in tables:
            if s != schema or kind != "r":
                continue
            rows = [f'<TR><TD BGCOLOR="#444444" COLSPAN="3"><FONT COLOR="white"><B>{t}</B></FONT></TD></TR>']
            for name, typ in cols[(s, t)]:
                k = keys.get((s, t, name), set())
                mark = ",".join(x for x, flag in (("PK", "p"), ("FK", "f"), ("UQ", "u")) if flag in k)
                short = (typ.replace("timestamp with time zone", "timestamptz")
                            .replace("double precision", "double").replace("character(64)", "char(64)"))
                label = f"<B>{name}</B>" if "p" in k else name
                rows.append(f'<TR><TD ALIGN="LEFT">{mark}</TD><TD ALIGN="LEFT">{label}</TD>'
                            f'<TD ALIGN="LEFT"><FONT COLOR="#666666">{short}</FONT></TD></TR>')
            lines.append(f'    "{s}.{t}" [label=<<TABLE BORDER="1" CELLBORDER="0" CELLSPACING="0" '
                         f'CELLPADDING="3" BGCOLOR="white">{"".join(rows)}</TABLE>>];')
        lines.append("  }")
    seen = set()
    for s, t, fs, ft, _ in fks:
        if (s, t, fs, ft) not in seen and (s, t) != (fs, ft):
            seen.add((s, t, fs, ft))
            lines.append(f'  "{s}.{t}" -> "{fs}.{ft}";')
    seen = set()
    for a, b in LOGICAL_REFS:
        if b.startswith("("):
            continue
        src, dst = ".".join(a.split(".")[:2]), ".".join(b.split(".")[:2])
        if (src, dst) not in seen:
            seen.add((src, dst))
            lines.append(f'  "{src}" -> "{dst}" [style=dashed, color="#B03060", constraint=false];')
    lines += ['  legend [label=<<TABLE BORDER="0" CELLBORDER="0"><TR><TD ALIGN="LEFT">solid arrow: foreign key (child to parent)</TD></TR>'
              '<TR><TD ALIGN="LEFT"><FONT COLOR="#B03060">dashed arrow: reference between services, identifier only, no foreign key</FONT></TD></TR></TABLE>>];',
              "}"]
    (DOCS / "logical-schema.dot").write_text("\n".join(lines), encoding="utf-8")


if __name__ == "__main__":
    DOCS.mkdir(exist_ok=True)
    loaded = load()
    dictionary(loaded)
    diagram(loaded)
    print("Written:", DOCS / "data-dictionary.md", "and", DOCS / "logical-schema.dot")

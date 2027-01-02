# Thesis (explanatory note)

Sources of the bachelor project's explanatory note. Rules: "Recommendations on the explanatory note 2026/27" of the
department (PDF, 19 pages, not in the repository). The numbers below (rule 7.2 and so on) refer to it.

| Path | What |
|---|---|
| `manifest.json` | Order of the files, character budgets, what each build contains |
| `numbers.json` | Test numbers and coverage with their sources, used in section 3 and in the appendices through `{{name}}`; session F1 replaces the values |
| `pending.json` | Values that section 3, 4 or an appendix needs and `numbers.json` does not have yet, in the same form; session F1 adds the name to `numbers.json`, then the entry is deleted here |
| `front/` | Title page, declaration, abstract, Russian résumé, abbreviations |
| `parts/` | Main text, about one file per subsection: `0*` introduction, `1*` analytical part, `2*` system requirements, `3*` technical implementation (three digits, with gaps for later files), `4*` retrospective, `5*` conclusion |
| `appendices/` | One file per appendix; numbered by the first reference in the main text (7.9) |
| `figures/` | Images; the diagrams are drawn by `tools/draw_figures.py`, the database schema (`schema-*`) by `tools/draw_schema.py` from `db/docs/logical-schema.dot`, the plot of the TauREx trial by `tools/plot_taurex_trial.py` from `figures/data/` |
| `references.bib` | Sources (biblatex); the comment above an entry says when it was checked |
| `csl/` | Citation style, see below |
| `reference.docx` | Styles of the document, written by `tools/make_reference.py`; do not edit by hand |
| `build/` | Output, not committed |

## Build

```bash
bash thesis/build.sh part1      # part1, part2 or full
```

Needs pandoc 3, LibreOffice, Python 3 with `python-docx` and `pypdf` (built with pandoc 3.1.3, python-docx 1.2.0, pypdf 6.17.0);
`draw_figures.py` also needs `rsvg-convert`, `draw_schema.py` also Graphviz. Output in `build/`: DOCX, PDF, the list of footnotes and a report with characters
and sheets per section. The build fails when a reference is unknown, a table or an image is not mentioned in the text, a
page number is missing, a heading breaks rule 7.4 or the volume exceeds rule 6.1.

The DOCX asks for Times New Roman. If the font is not installed (Linux), LibreOffice uses Liberation Serif, which has the same
character widths. Do not refresh the contents field in Word: the build has filled it in, and a refresh drops the labels "APPENDIX n".
After the export compare the page numbers of the contents with the pages (the check of the build covers only its own PDF). **The PDF to submit is therefore exported from the DOCX in Word** (File → Save As → PDF).

Volume: the list of abbreviations is counted separately, like the contents (table 3.1 of the rules gives it no volume). The rules do not say whether footnotes count towards the 54,000 characters. The report shows both numbers; the build
fails on the text without notes and warns on the sum.

## Writing

* `[@key]`, `[@key, 7]` or `[@key, sec. 6]`: a footnote in the Chicago style; repeated sources are shortened, "Ibid." is set automatically.
* `@@sec:scope`, `@@tbl:kpi`, `@@fig:context`, `@@app:backlog`: references; the build writes "section 2.3", "Table 2.1", "Image 2.1", "Appendix 4".
* Identifiers are defined in headings, `## Project scope {#sec:scope}`, and in blocks:

```
:::table tbl:kpi Key performance indicators

| A | B |
|:--|:-----|
| … | … |

:::

:::figure fig:context context-diagram.png 16cm
Caption without a full stop
:::
```

The dashes of the header line set the relative widths of the columns. An appendix starts with
`# Title {.appendix #app:id}`, a wide one with `{.appendix .landscape #app:id}`. New files are added to `manifest.json`.

### Test numbers

A number of tests or a coverage is never typed into the text: write `{{node_tests}}` and define it in `numbers.json` as `[value, source]`. While
`"final"` is `false`, every build warns that the numbers are not those of the freeze commit. The commit named above each checklist
is `commit` of the same file. An unknown name fails the build, a value that no text uses is reported.
Values that are not final (all of `pending.json`, and `numbers.json` while `"final"` is `false`) are marked yellow in the DOCX and PDF; a document for the supervisor or the commission has no yellow. `"texts"` in `manifest.json` holds sentences
that several appendices share.

The records `adr-*.md` have the same parts (status, context, decision, alternatives, consequences, limitations) and end with the checklist of the
criterion; `Status` is Met, Partly, Not needed or Not claimed.

## Third-party file

`csl/chicago-notes-bibliography-16th-edition.csl`: "Chicago Manual of Style 16th edition (notes and bibliography)", by Julian Onions
and the contributors named in the file; from https://github.com/citation-style-language/styles, commit
`4af9eca6e05ade65bd30137eb8e17f91627885f4`, unchanged; licence CC BY-SA 3.0.

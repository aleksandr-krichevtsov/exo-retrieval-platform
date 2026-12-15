# Papers ingest (scripts/ingest_papers.py)

Open-access papers of `papers/manifest.json`: downloaded, the licence phrase searched on the first pages of each file, pages counted.

| Paper | Pages (publisher / file) | Characters | SHA-256 of the file | Licence phrase | Result |
|---|---|---|---|---|---|
| ardevol-martinez-2024-floppity | 7 / 7 | 33395 | `0e89705718ff11fc` | "Creative Commons Attribution License" found | ok |
| bachmann-2025-hd209458b | 22 / 22 | 86735 | `faf547e089d0cfa6` | "Creative Commons Attribution License" found | ok |
| changeat-2025-clouds-hazes | 27 / 27 | 99250 | `2f2119adff64d36c` | "Creative Commons Attribution License" found | ok |
| changeat-yip-2023-abc | 17 / 17 | 85739 | `9a2f77e5a60cc167` | "Creative Commons Attribution License" found | ok |
| gebhard-2025-flow-matching | 16 / 16 | 82786 | `d92794bcc085779d` | "Creative Commons Attribution License" found | ok |
| schleich-2025-knobs-dials-ii | 19 / 19 | 96923 | `117ab08d5f6260fd` | "Creative Commons Attribution License" found | ok |
| vasist-2023-npe | 10 / 10 | 52098 | `849f20c62ea3862e` | "Creative Commons Attribution License" found | ok |

Pages of the papers that passed: **118** (the criterion asks for at least 100). Hashes are shortened to 16 characters here; the full values are in `corpus/papers.jsonl`.

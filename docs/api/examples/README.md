# Examples

| File | What it is | How to use it |
|---|---|---|
| [tutorial.mjs](tutorial.mjs) | The whole [tutorial](../guides/tutorial-retrieval-to-export.md) as one Node.js script (no packages) | `node docs/api/examples/tutorial.mjs` |
| [tutorial.sh](tutorial.sh) | The same with curl, step by step | `bash docs/api/examples/tutorial.sh` (Git Bash on Windows) |
| [tutorial.py](tutorial.py) | The same in Python, standard library only, for scripts and notebooks | `python3 docs/api/examples/tutorial.py` (Python 3.8 or later) |
| [spectrum-example.csv](spectrum-example.csv) | A spectrum file that matches the `demo-8` grid of the test data | Upload it with `POST /api/retrieval/spectra` |
| [captured/](captured) | Every request and answer recorded by `tools/capture-examples.mjs` against the sandbox, one file per operation | The source of every example in the reference; read them to see exact answers |

The three tutorial scripts were run against the local stack on 27 November 2026 and finished without errors, and
each was also run with a wrong address to check that it stops with the error message; the curl
script was run twice, the second time taking the 409 path for the already uploaded file.

The recorded examples are real answers of the sandbox with the invented test data. Tokens in them are shortened
(`<payload>.<signature>`), and the reset token of the password-reset example is replaced by a placeholder. The passwords
in them are the documented test password, deliberately wrong or invalid ones in the error cases (`Wrong-password-1`,
`short`, and `Correct-horse-7` in the refused registration of an existing e-mail), and the passwords of the example
account the capture script creates in your sandbox (`example.<time>@example.org`). None of them exists outside a
sandbox.

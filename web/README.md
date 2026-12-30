# Web interface

React 18 + TypeScript single-page application, built with Vite. Design, decisions, tests and the criterion
mapping: [docs/frontend/README.md](../docs/frontend/README.md).

## Run with the whole stack (Docker)

From the repository root, after the database steps of the main [README](../README.md):

```bash
docker compose up -d --build
```

Open `http://localhost:8081` (port `WEB_PORT` in `.env`). Test users, password `Test-password-1`:
`tom.novak@example.org` (researcher), `anna.weber@example.org` (curator), `admin@example.org` (administrator).

The container serves the built files with nginx and forwards `/api` to the gateway.

## Develop

Requirements: Node.js 20 or newer; the stack running (the dev server forwards `/api` to `http://localhost:8080`).

```bash
cd web
npm ci
npm run dev          # http://localhost:5173
```

| Command                                                   | What it does                                                                                                                                                         |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run build`                                           | type check (`tsc -b`) and production build into `dist/`                                                                                                              |
| `npm run lint`                                            | ESLint                                                                                                                                                               |
| `npx prettier --check .`                                  | formatting check (`npm run format` fixes it)                                                                                                                         |
| `npm test`                                                | unit and component tests (Vitest)                                                                                                                                    |
| `npm run coverage`                                        | Vitest unit/component tests + V8 coverage gate (`>= 88 %` across all `web/src/` and core; writes `coverage/{summary.txt,coverage-summary.json,lcov.info,junit.xml}`) |
| `npm run test:e2e`                                        | Playwright end-to-end tests with a mocked API; first time: `npx playwright install chromium`                                                                         |
| `npm run analyze`                                         | production build plus a treemap of the bundle in `docs/frontend/bundle-report.html`                                                                                  |
| `npm run lighthouse`                                      | Lighthouse audit of the main pages against the running stack, e.g. `npm run lighthouse -- http://localhost:8081`                                                     |
| `node scripts/adaptive-audit.mjs http://localhost:8081`   | Adaptive UI audit of every page on 11 viewports (add `--text=larger` for 125 % text); prints `NO ISSUES` when it passes                                              |
| `node scripts/adaptive-screens.mjs http://localhost:8081` | Screenshots for the Adaptive UI specification into `docs/adaptive/screens`                                                                                           |

No secrets are needed: the interface gets its token from the sign-in call at run time.

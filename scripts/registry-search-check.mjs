#!/usr/bin/env node
// BA US-5.2 and NFR-2: a registry search over 10,000 results answers in at most 2 s. Through the public API, as a curator.
//
// Before: a local stack with db/test-data/01_test_data.sql and on-demand/registry_10000.sql.
//
//   node scripts/registry-search-check.mjs [--base http://localhost:8080] [--runs 20] [--out docs/testing/evidence]
//
// Every filter of the page is measured alone and together, with the page size of the web interface (20) and the last page.
// The time is that of the whole HTTP answer. Exit 0 when at least 10,000 results are searchable and no answer took longer.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const argv = process.argv.slice(2);
const opt = (name, fallback) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : fallback);
const base = String(opt('--base', 'http://localhost:8080')).replace(/\/+$/, '');
const runs = Number(opt('--runs', 20));
const out = opt('--out', '');
const LIMIT_MS = 2000;
const WANTED = 10_000;
const MODEL = '00000000-0000-4000-8000-000000000211'; // the usable model version of the test data
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const login = await fetch(`${base}/api/identity/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: 'anna.weber@example.org', password: 'Test-password-1' }), // documented test user
});
if (!login.ok) throw new Error(`sign-in: ${login.status}; is the stack running with the test data?`);
const headers = { authorization: `Bearer ${(await login.json()).accessToken}` };

async function search(query) {
  for (;;) {
    const t = performance.now();
    const r = await fetch(`${base}/api/registry/registry/results?${new URLSearchParams(query)}`, { headers });
    const body = await r.json();
    const ms = performance.now() - t;
    if (r.status === 429) {
      await sleep((Number(r.headers.get('retry-after')) || 1) * 1000);
      continue;
    }
    if (!r.ok) throw new Error(`${JSON.stringify(query)}: ${r.status} ${JSON.stringify(body)}`);
    return { ms, total: body.total, items: body.items };
  }
}

const page = { limit: '20', offset: '0' };
const first = await search(page);
const cases = {
  'no filter, first page': page,
  'no filter, last page': { limit: '20', offset: String(Math.max(0, first.total - 20)) },
  'model version and flag (acceptance criterion of US-5.2)': { ...page, modelVersionId: MODEL, inDistribution: 'false' },
  'target': { ...page, target: 'load-test 1' },
  'start of a result ID': { ...page, q: first.items[0].id.slice(0, 8) },
  'start of a spectrum checksum': { ...page, q: first.items[0].provenance.spectrumSha256.slice(0, 10) },
  'parameter range': { ...page, parameterId: '1', min: '1200', max: '1400' },
  'target, model version, flag and parameter range': {
    ...page, target: 'load-test', modelVersionId: MODEL, inDistribution: 'true', parameterId: '1', min: '1000', max: '2000',
  },
  'nothing found': { ...page, target: 'no such planet' },
};
const results = [];
for (const [name, query] of Object.entries(cases)) {
  const ms = [];
  let total = 0;
  for (let i = 0; i < runs; i++) {
    const r = await search(query);
    ms.push(r.ms);
    total = r.total;
  }
  ms.sort((a, b) => a - b);
  const round = (x) => Math.round(x * 10) / 10;
  results.push({ search: name, found: total, medianMs: round(ms[Math.floor((runs - 1) / 2)]), maxMs: round(ms[runs - 1]) });
}
const slowest = Math.max(...results.map((r) => r.maxMs));
const report = {
  check: 'US-5.2 / NFR-2: registry search', measuredAt: new Date().toISOString(), gatewayHost: new URL(base).host,
  node: process.version, searchableResults: first.total, runsPerSearch: runs, limitMs: LIMIT_MS, slowestMs: slowest,
  searches: results, pass: first.total >= WANTED && slowest <= LIMIT_MS,
};
console.log(JSON.stringify(report, null, 2));
if (out) {
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, `registry-search-${report.measuredAt.slice(0, 10)}.json`), `${JSON.stringify(report, null, 2)}\n`);
}
process.exit(report.pass ? 0 : 1);

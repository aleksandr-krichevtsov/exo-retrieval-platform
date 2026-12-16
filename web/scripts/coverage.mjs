#!/usr/bin/env node
/**
 * Frontend test coverage runner and quality gate (Vitest + @vitest/coverage-v8).
 *
 * Runs Vitest with V8 coverage across ALL of web/src/ (excluding tests, test helpers,
 * type-only files, and main.tsx) and writes:
 *   - web/coverage/lcov.info
 *   - web/coverage/coverage-summary.json
 *   - web/coverage/summary.txt
 *
 * Enforces --min-lines (default 70 %) on BOTH:
 *   1. Full web/src/ (all 16 route pages, layout/UI primitives, router, API, features, lib, stores).
 *   2. Core frontend business logic (src/api/, src/features/, src/lib/, src/stores/).
 *
 * Usage:
 *   node scripts/coverage.mjs [--min-lines 70]
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? Number(args[i + 1]) : fallback;
};
const MIN_LINES = arg('--min-lines', 70);

const CORE_PREFIXES = ['src/api/', 'src/features/', 'src/lib/', 'src/stores/'];
const tmp = mkdtempSync(join(tmpdir(), 'exo-web-cov-'));
const vitestJsonPath = join(tmp, 'vitest.json');

try {
  const run = spawnSync(
    process.execPath,
    [
      'node_modules/vitest/vitest.mjs',
      'run',
      '--coverage',
      '--reporter=default',
      '--reporter=json',
      `--outputFile=${vitestJsonPath}`,
    ],
    { cwd: root, stdio: 'inherit', env: process.env },
  );

  const vitestResult = existsSync(vitestJsonPath) ? JSON.parse(readFileSync(vitestJsonPath, 'utf8')) : null;
  const testsPassed = vitestResult
    ? Boolean(vitestResult.success) && vitestResult.numFailedTests === 0 && vitestResult.numPassedTests > 0
    : run.status === 0;

  const summaryPath = join(root, 'coverage', 'coverage-summary.json');
  if (!existsSync(summaryPath)) {
    console.error('Missing coverage/coverage-summary.json — Vitest coverage failed to run.');
    process.exit(1);
  }

  const raw = JSON.parse(readFileSync(summaryPath, 'utf8'));
  const byGroup = new Map();
  const empty = () => ({ lines: [0, 0], branches: [0, 0], functions: [0, 0], statements: [0, 0] });
  const add = (acc, entry) => {
    for (const k of ['lines', 'branches', 'functions', 'statements']) {
      acc[k][0] += entry[k].total;
      acc[k][1] += entry[k].covered;
    }
  };
  const pct = ([total, hit]) => (total ? (100 * hit) / total : 100);

  const coreTotals = empty();
  const allTotals = empty();

  for (const [absPath, entry] of Object.entries(raw)) {
    if (absPath === 'total') continue;
    const norm = absPath.replaceAll('\\', '/');
    const idx = norm.lastIndexOf('/src/');
    if (idx < 0) continue;
    const rel = norm.slice(idx + 1); // src/...
    const parts = rel.split('/');
    const group = parts.length >= 3 ? `${parts[0]}/${parts[1]}/${parts[2]}` : `${parts[0]}/${parts[1]}`;
    if (!byGroup.has(group)) byGroup.set(group, empty());
    add(byGroup.get(group), entry);
    add(allTotals, entry);
    if (CORE_PREFIXES.some((p) => rel.startsWith(p))) add(coreTotals, entry);
  }

  const fmt = (acc) =>
    `${pct(acc.lines).toFixed(1).padStart(6)} ${pct(acc.branches).toFixed(1).padStart(8)} ${pct(acc.functions).toFixed(1).padStart(9)}  (${acc.lines[1]}/${acc.lines[0]} lines)`;

  const rows = [...byGroup.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([g, acc]) => `${g.padEnd(32)} ${fmt(acc)}`);

  const summaryLines = [
    `Web frontend coverage (Vitest + V8; ${vitestResult ? `${vitestResult.numPassedTests} passed, ${vitestResult.numFailedTests} failed` : 'run complete'})`,
    `${'scope'.padEnd(32)} ${'lines'.padStart(6)} ${'branches'.padStart(8)} ${'functions'.padStart(9)}`,
    ...rows,
    '-'.repeat(72),
    `${'CORE (api+features+lib+stores)'.padEnd(32)} ${fmt(coreTotals)}`,
    `${'ALL web/src/ (incl. pages)'.padEnd(32)} ${fmt(allTotals)}`,
  ];

  mkdirSync(join(root, 'coverage'), { recursive: true });
  writeFileSync(join(root, 'coverage', 'summary.txt'), summaryLines.join('\n') + '\n', 'utf8');

  const coreLinesPct = pct(coreTotals.lines);
  const coreBranchesPct = pct(coreTotals.branches);
  const coreFuncsPct = pct(coreTotals.functions);
  const allLinesPct = pct(allTotals.lines);
  const allBranchesPct = pct(allTotals.branches);
  const allFuncsPct = pct(allTotals.functions);

  console.log(
    `\nWeb coverage — all web/src/ (incl. all 16 route pages & UI primitives): lines ${allLinesPct.toFixed(1)} %, branches ${allBranchesPct.toFixed(1)} %, functions ${allFuncsPct.toFixed(1)} % (gate >= ${MIN_LINES} %)`,
  );
  console.log(
    `Web coverage — core business logic (api+features+lib+stores): lines ${coreLinesPct.toFixed(1)} %, branches ${coreBranchesPct.toFixed(1)} %, functions ${coreFuncsPct.toFixed(1)} % (gate >= ${MIN_LINES} %)`,
  );
  console.log('Reports: web/coverage/summary.txt, web/coverage/coverage-summary.json, web/coverage/lcov.info');

  if (!testsPassed) {
    console.error('Web Vitest tests FAILED.');
    process.exit(1);
  }
  if (allLinesPct < MIN_LINES) {
    console.error(`Web all-src coverage below threshold: lines ${allLinesPct.toFixed(1)} % < ${MIN_LINES} %`);
    process.exit(1);
  }
  if (coreLinesPct < MIN_LINES) {
    console.error(`Web core coverage below threshold: lines ${coreLinesPct.toFixed(1)} % < ${MIN_LINES} %`);
    process.exit(1);
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

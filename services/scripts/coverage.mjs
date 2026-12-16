#!/usr/bin/env node
/**
 * Test coverage of the Node services with the coverage of Node.js itself (no extra package): runs the unit tests
 * (and the integration tests when INTEGRATION=1) once, reads the LCOV report and prints a table per file.
 *
 *   node scripts/coverage.mjs [--integration] [--min-lines 80] [--min-branches 70] [--min-functions 70]   (after npm run build)
 *   --integration: also the *.int.test.js files (needs PostgreSQL with test data, RabbitMQ, the services stopped)
 *
 * Honest denominator: Node only reports files that a test loaded, so every source file that no test loaded is added
 * with 0 % (all its lines uncovered). Not counted: tests, test support (common/src/testing), the process entry points
 * main.ts (five lines that start the app) and common/src/tracing.ts (OpenTelemetry start-up, runs before the app).
 * Exit code 1 when a threshold is missed. Full report: coverage/lcov.info and coverage/summary.txt.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, writeFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const rel = (from, to) => relative(from, to).replaceAll('\\', '/');
const args = process.argv.slice(2);
if (args.includes('--integration')) process.env.INTEGRATION = '1';
const arg = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? Number(args[i + 1]) : fallback;
};
const MIN = {
  lines: arg('--min-lines', 80),
  branches: arg('--min-branches', 70),
  functions: arg('--min-functions', 70),
};
const PACKAGES = ['common', 'identity', 'catalog', 'retrieval', 'registry', 'analytics', 'gateway'];
const excluded = (file) =>
  /\.test\.ts$/.test(file) ||
  file.includes('/testing/') ||
  /\/src\/main\.ts$/.test(file) ||
  file.endsWith('common/src/tracing.ts');

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

mkdirSync(join(root, 'coverage'), { recursive: true });
const tests = PACKAGES.flatMap((p) =>
  walk(join(root, p, 'dist'))
    .filter((f) => f.endsWith('.test.js'))
    .filter((f) => process.env.INTEGRATION === '1' || !f.endsWith('.int.test.js'))
    .map((f) => rel(root, f)),
);
const lcovPath = join(root, 'coverage', 'lcov.info');
const run = spawnSync(
  process.execPath,
  [
    '--enable-source-maps',
    '--test',
    '--test-concurrency=1',
    '--experimental-test-coverage',
    '--test-reporter=lcov',
    `--test-reporter-destination=${lcovPath}`,
    // spec reporter straight to this process's output: every test is printed as it finishes (also in the CI log), so a
    // failure shows its message and a test that never finishes is the one after the last line printed.
    '--test-reporter=spec',
    '--test-reporter-destination=stdout',
    ...tests,
  ],
  { cwd: root, stdio: ['ignore', 'inherit', 'inherit'], env: process.env },
);
const testsPassed = run.status === 0;

// LCOV: SF file, LF/LH lines, BRF/BRH branches, FNF/FNH functions.
const files = new Map();
let current;
for (const line of readFileSync(lcovPath, 'utf8').split(/\r?\n/)) {
  const idx = line.indexOf(':');
  const [key, value] = idx >= 0 ? [line.slice(0, idx), line.slice(idx + 1)] : [line, ''];
  if (key === 'SF') {
    current = { lines: [0, 0], branches: [0, 0], functions: [0, 0] };
    files.set(rel(root, value), current);
  } else if (current && ['LF', 'LH', 'BRF', 'BRH', 'FNF', 'FNH'].includes(key)) {
    const slot = {
      LF: ['lines', 0],
      LH: ['lines', 1],
      BRF: ['branches', 0],
      BRH: ['branches', 1],
      FNF: ['functions', 0],
      FNH: ['functions', 1],
    }[key];
    current[slot[0]][slot[1]] = Number(value);
  }
}
for (const f of [...files.keys()]) if (!PACKAGES.some((p) => f.startsWith(`${p}/src/`)) || excluded(f)) files.delete(f);
const notLoaded = [];
for (const p of PACKAGES) {
  for (const f of walk(join(root, p, 'src'))
    .map((x) => rel(root, x))
    .filter((x) => x.endsWith('.ts') && !excluded(x))) {
    if (!files.has(f)) {
      const count = readFileSync(join(root, f), 'utf8')
        .split('\n')
        .filter((l) => l.trim() && !/^\s*(\/\/|\*|\/\*)/.test(l)).length;
      files.set(f, { lines: [count, 0], branches: [0, 0], functions: [0, 0] });
      notLoaded.push(f);
    }
  }
}

const pct = ([total, hit]) => (total ? (100 * hit) / total : 100);
const sum = (k) => [...files.values()].reduce((a, f) => [a[0] + f[k][0], a[1] + f[k][1]], [0, 0]);
const total = { lines: sum('lines'), branches: sum('branches'), functions: sum('functions') };
const rows = [...files]
  .sort(([a], [b]) => a.localeCompare(b))
  .map(
    ([f, c]) =>
      `${f.padEnd(42)} ${pct(c.lines).toFixed(1).padStart(6)} ${pct(c.branches).toFixed(1).padStart(8)} ${pct(c.functions).toFixed(1).padStart(9)}${notLoaded.includes(f) ? '  (not loaded by any test)' : ''}`,
  );
const summary = [
  `Node services coverage (${process.env.INTEGRATION === '1' ? 'unit + integration' : 'unit'} tests: ${tests.length} files)`,
  `${'file'.padEnd(42)} ${'lines'.padStart(6)} ${'branches'.padStart(8)} ${'functions'.padStart(9)}`,
  ...rows,
  `${'ALL'.padEnd(42)} ${pct(total.lines).toFixed(1).padStart(6)} ${pct(total.branches).toFixed(1).padStart(8)} ${pct(total.functions).toFixed(1).padStart(9)}`,
].join('\n');
writeFileSync(join(root, 'coverage', 'summary.txt'), summary + '\n');

const missed = Object.entries(MIN)
  .filter(([k, min]) => pct(total[k]) < min)
  .map(([k, min]) => `${k} ${pct(total[k]).toFixed(1)} % < ${min} %`);
console.log(
  `\nCoverage: lines ${pct(total.lines).toFixed(1)} %, branches ${pct(total.branches).toFixed(1)} %, functions ${pct(total.functions).toFixed(1)} %` +
    ` (thresholds ${MIN.lines}/${MIN.branches}/${MIN.functions}); files not loaded by any test: ${notLoaded.length}. Table: coverage/summary.txt`,
);
if (!testsPassed) console.log('Tests FAILED (see the output above)');
if (missed.length) console.log(`Coverage below the threshold: ${missed.join('; ')}`);
process.exit(testsPassed && !missed.length ? 0 : 1);

#!/usr/bin/env node
/**
 * Test coverage of the Node services with the coverage of Node.js itself (no extra package): runs the unit tests
 * (and the integration tests when INTEGRATION=1) once, reads the LCOV report and prints a table per file.
 *
 *   node scripts/coverage.mjs [--integration] [--min-lines 84] [--min-branches 80] [--min-functions 72]   (after npm run build)
 *   --integration: also the *.int.test.js files (needs PostgreSQL with test data, RabbitMQ, the services stopped)
 *
 * Honest denominator: Node only reports files that a test loaded, so every source file that no test loaded is added
 * with 0 % (all its lines uncovered). Before running tests, PACKAGES is verified against `workspaces` in
 * services/package.json so a newly added service can never be silently omitted from coverage. Not counted: tests,
 * test support (common/src/testing), the process entry points main.ts (five lines that start the app) and
 * common/src/tracing.ts (OpenTelemetry start-up, runs before the app).
 * The gates are set for the Node.js version of the CI (22): Node 24 maps the same V8 data to about 4 points more lines
 * (31 December 2026: 75.1 % on Node 22, 79.1 % on Node 24, same commit), so compare numbers of one version only.
 * Exit code 1 when workspaces drift, tests fail, or a threshold is missed.
 * Full reports: coverage/lcov.info, coverage/summary.txt, and coverage/junit.xml.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, writeFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const PACKAGES = ['common', 'identity', 'catalog', 'retrieval', 'registry', 'analytics', 'gateway'];

/** Verify that PACKAGES matches the `workspaces` list in services/package.json. */
export function verifyPackagesMatchWorkspaces(rootDir, packages = PACKAGES) {
  const pkgJson = JSON.parse(readFileSync(join(rootDir, 'package.json'), 'utf8'));
  const workspaces = Array.isArray(pkgJson.workspaces) ? pkgJson.workspaces : [];
  const pkgSet = new Set(packages);
  const wsSet = new Set(workspaces);
  const missingFromPackages = workspaces.filter((w) => !pkgSet.has(w));
  const extraInPackages = packages.filter((p) => !wsSet.has(p));
  return {
    ok: missingFromPackages.length === 0 && extraInPackages.length === 0,
    workspaces,
    packages,
    missingFromPackages,
    extraInPackages,
  };
}

const isMain = typeof process.argv[1] === 'string' && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isMain) {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const wsCheck = verifyPackagesMatchWorkspaces(root, PACKAGES);
  if (!wsCheck.ok) {
    console.error('Coverage PACKAGES does not match services/package.json workspaces!');
    if (wsCheck.missingFromPackages.length) {
      console.error(`  Missing from PACKAGES: ${wsCheck.missingFromPackages.join(', ')}`);
    }
    if (wsCheck.extraInPackages.length) {
      console.error(`  Extra in PACKAGES (not in workspaces): ${wsCheck.extraInPackages.join(', ')}`);
    }
    process.exit(1);
  }

  const rel = (from, to) => relative(from, to).replaceAll('\\', '/');
  const args = process.argv.slice(2);
  if (args.includes('--integration')) process.env.INTEGRATION = '1';
  const arg = (name, fallback) => {
    const i = args.indexOf(name);
    return i >= 0 ? Number(args[i + 1]) : fallback;
  };
  const MIN = {
    lines: arg('--min-lines', 84),
    branches: arg('--min-branches', 80),
    functions: arg('--min-functions', 72),
  };
  const excluded = (file) =>
    /\.test\.ts$/.test(file) ||
    file.includes('/testing/') ||
    /\/src\/main\.ts$/.test(file) ||
    file.endsWith('common/src/tracing.ts');

  const walk = (dir) =>
    readdirSync(dir).flatMap((name) => {
      const p = join(dir, name);
      return statSync(p).isDirectory() ? walk(p) : [p];
    });

  mkdirSync(join(root, 'coverage'), { recursive: true });
  const tests = PACKAGES.flatMap((p) =>
    walk(join(root, p, 'dist'))
      .filter((f) => f.endsWith('.test.js'))
      .filter((f) => process.env.INTEGRATION === '1' || !f.endsWith('.int.test.js'))
      .map((f) => rel(root, f)),
  );
  const lcovPath = join(root, 'coverage', 'lcov.info');
  const junitPath = join(root, 'coverage', 'junit.xml');
  const run = spawnSync(
    process.execPath,
    [
      '--enable-source-maps',
      '--test',
      '--test-concurrency=1',
      '--experimental-test-coverage',
      '--test-reporter=lcov',
      `--test-reporter-destination=${lcovPath}`,
      '--test-reporter=junit',
      `--test-reporter-destination=${junitPath}`,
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
  for (const f of [...files.keys()])
    if (!PACKAGES.some((p) => f.startsWith(`${p}/src/`)) || excluded(f)) files.delete(f);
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
    `Node services coverage (${process.env.INTEGRATION === '1' ? 'unit + integration' : 'unit'} tests: ${tests.length} files), Node ${process.version}`,
    `${'file'.padEnd(42)} ${'lines'.padStart(6)} ${'branches'.padStart(8)} ${'functions'.padStart(9)}`,
    ...rows,
    `${'ALL'.padEnd(42)} ${pct(total.lines).toFixed(1).padStart(6)} ${pct(total.branches).toFixed(1).padStart(8)} ${pct(total.functions).toFixed(1).padStart(9)}`,
    `TOTAL_COUNTS lines=${total.lines[1]}/${total.lines[0]} branches=${total.branches[1]}/${total.branches[0]} functions=${total.functions[1]}/${total.functions[0]}`,
  ].join('\n');
  writeFileSync(join(root, 'coverage', 'summary.txt'), summary + '\n');

  const missed = Object.entries(MIN)
    .filter(([k, min]) => pct(total[k]) < min)
    .map(([k, min]) => `${k} ${pct(total[k]).toFixed(1)} % < ${min} %`);
  console.log(
    `\nCoverage: lines ${pct(total.lines).toFixed(1)} % (${total.lines[1]}/${total.lines[0]}), branches ${pct(total.branches).toFixed(1)} %, functions ${pct(total.functions).toFixed(1)} %` +
      ` (thresholds ${MIN.lines}/${MIN.branches}/${MIN.functions}); files not loaded by any test: ${notLoaded.length}. Reports: coverage/summary.txt, coverage/lcov.info, coverage/junit.xml`,
  );
  if (process.versions.node.split('.')[0] !== '22')
    console.log(
      `Note: measured on Node ${process.version}; the CI and the documents use Node 22; the percentages differ.`,
    );
  if (!testsPassed) console.log('Tests FAILED (see the output above)');
  if (missed.length) console.log(`Coverage below the threshold: ${missed.join('; ')}`);
  process.exit(testsPassed && !missed.length ? 0 : 1);
}

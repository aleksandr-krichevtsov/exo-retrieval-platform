#!/usr/bin/env node
/**
 * Empirical proof of how test coverage behaves when an untested module is added to the repository.
 *
 * Works strictly inside isolated temporary copies (never modifies repository files):
 *   1. Node services (`services/scripts/coverage.mjs`, gate >= 75 % lines):
 *      - Runs baseline coverage -> PASS.
 *      - Adds an untested TypeScript file (`catalog/src/untested-scaling-demo.ts`) sized to drop
 *        total line coverage below the 75 % gate according to:
 *            new_pct = 100 * covered / (total + new_lines)
 *      - Re-runs `coverage.mjs` -> proves the new file is counted at 0.0 %, total percentage drops
 *        exactly as predicted, and the CI gate FAILS (exit code 1).
 *   2. Python inference service (`coverage.py`, `.coveragerc` `fail_under = 88`):
 *      - Runs baseline `coverage run -m unittest` + `coverage report` -> PASS.
 *      - Adds an untested Python module (`untested_scaling_demo.py`) sized to drop total coverage
 *        below the 88 % gate according to `covered / (total + new)`.
 *      - Re-runs `coverage` -> proves `coverage.py` counts the unimported file at 0 %, total drops
 *        as predicted, and `coverage report` FAILS (exit code 2).
 *   3. Web frontend (`web/scripts/coverage.mjs`, Vitest + V8 `all: true`, gate >= 88 % lines):
 *      - Runs baseline coverage -> PASS (when symlinks/junctions are permitted, or via copied workspace).
 *      - Adds an untested TypeScript module (`src/lib/untested-scaling-demo.ts`) sized to drop
 *        core line coverage below the 88 % gate.
 *      - Re-runs `coverage.mjs` -> proves V8 counts the unimported file at 0 %, core percentage
 *        drops as predicted, and the CI gate FAILS (exit code 1).
 *
 * Usage:
 *   node scripts/prove-coverage-scaling.mjs           # run and print report
 *   node scripts/prove-coverage-scaling.mjs --write   # also save docs/testing/evidence/coverage-scaling-proof.txt
 */
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const WRITE = process.argv.includes('--write');

const CLEAN_ENV = {
  ...process.env,
  http_proxy: '',
  https_proxy: '',
  HTTP_PROXY: '',
  HTTPS_PROXY: '',
  NO_PROXY: '127.0.0.1,localhost',
};

function venvPython(relVenv) {
  const win = resolve(ROOT, relVenv, 'Scripts/python.exe');
  if (existsSync(win)) return win;
  const nix = resolve(ROOT, relVenv, 'bin/python');
  if (existsSync(nix)) return nix;
  return 'python3';
}

function tryLinkDir(target, linkPath) {
  try {
    symlinkSync(target, linkPath, process.platform === 'win32' ? 'junction' : 'dir');
    return true;
  } catch {
    return false;
  }
}

function makeUntestedTs(statementCount) {
  const lines = ['export function untestedScalingDemo(x: number): number {', '  let acc = x;'];
  for (let i = 1; i <= statementCount; i += 1) {
    lines.push(`  acc += ${i};`);
  }
  lines.push('  return acc;', '}');
  return lines.join('\n') + '\n';
}

function makeUntestedPy(statementCount) {
  const lines = ['def untested_scaling_demo(x: int) -> int:', '    acc = x'];
  for (let i = 1; i <= statementCount; i += 1) {
    lines.push(`    acc += ${i}`);
  }
  lines.push('    return acc');
  return lines.join('\n') + '\n';
}

function countNonCommentLines(text) {
  return text
    .split('\n')
    .filter((l) => l.trim() && !/^\s*(\/\/|\*|\/\*)/.test(l)).length;
}

function proveNodeScaling(out) {
  const tmp = mkdtempSync(join(tmpdir(), 'exo-cov-scale-node-'));
  try {
    const svcSrc = resolve(ROOT, 'services');
    const pkg = JSON.parse(readFileSync(join(svcSrc, 'package.json'), 'utf8'));
    writeFileSync(join(tmp, 'package.json'), readFileSync(join(svcSrc, 'package.json')));
    cpSync(join(svcSrc, 'scripts'), join(tmp, 'scripts'), { recursive: true });
    for (const ws of pkg.workspaces) {
      cpSync(join(svcSrc, ws, 'src'), join(tmp, ws, 'src'), { recursive: true });
      cpSync(join(svcSrc, ws, 'dist'), join(tmp, ws, 'dist'), { recursive: true });
      if (existsSync(join(svcSrc, ws, 'contracts'))) {
        cpSync(join(svcSrc, ws, 'contracts'), join(tmp, ws, 'contracts'), { recursive: true });
      }
      if (existsSync(join(svcSrc, ws, 'package.json'))) {
        cpSync(join(svcSrc, ws, 'package.json'), join(tmp, ws, 'package.json'));
      }
    }
    // Route `@exo/common` in tmp/node_modules directly to tmp/common/dist/index.js without symlinks, so V8
    // attributes 100 % of common/src/* hits to tmp/common/src/* (matching services/ exactly) while third-party
    // packages resolve from services/node_modules via NODE_PATH.
    const commonModDst = join(tmp, 'node_modules', '@exo', 'common');
    mkdirSync(commonModDst, { recursive: true });
    writeFileSync(
      join(commonModDst, 'package.json'),
      JSON.stringify({ name: '@exo/common', main: 'index.js' }),
      'utf8',
    );
    writeFileSync(join(commonModDst, 'index.js'), "module.exports = require('../../../common/dist/index.js');\n", 'utf8');
    const nodeEnv = {
      ...CLEAN_ENV,
      NODE_PATH: join(svcSrc, 'node_modules'),
    };

    const gate = 75;
    const args = ['scripts/coverage.mjs', '--min-lines', String(gate), '--min-branches', '84', '--min-functions', '78'];

    const base = spawnSync(process.execPath, args, { cwd: tmp, env: nodeEnv, encoding: 'utf8' });
    const baseSummary = readFileSync(join(tmp, 'coverage', 'summary.txt'), 'utf8');
    const mBase = /TOTAL_COUNTS lines=(\d+)\/(\d+)/.exec(baseSummary);
    if (base.status !== 0 || !mBase) {
      throw new Error(`Node baseline failed (status=${base.status}):\n${base.stdout}\n${base.stderr}`);
    }
    const baseCovered = Number(mBase[1]);
    const baseTotal = Number(mBase[2]);
    const basePct = (100 * baseCovered) / baseTotal;

    const neededLines = Math.max(40, Math.ceil(baseCovered / ((gate - 2) / 100) - baseTotal));
    const tsBody = makeUntestedTs(Math.max(10, neededLines - 4));
    const addedLines = countNonCommentLines(tsBody);
    const addedRel = 'catalog/src/untested-scaling-demo.ts';
    writeFileSync(join(tmp, addedRel), tsBody, 'utf8');

    const predictedPct = (100 * baseCovered) / (baseTotal + addedLines);
    const after = spawnSync(process.execPath, args, { cwd: tmp, env: nodeEnv, encoding: 'utf8' });
    const afterSummary = readFileSync(join(tmp, 'coverage', 'summary.txt'), 'utf8');
    const mAfter = /TOTAL_COUNTS lines=(\d+)\/(\d+)/.exec(afterSummary);
    if (after.status === 0 || !mAfter) {
      throw new Error(`Expected Node gate to FAIL after adding ${addedLines} untested lines (status=${after.status})`);
    }
    const afterCovered = Number(mAfter[1]);
    const afterTotal = Number(mAfter[2]);
    const afterPct = (100 * afterCovered) / afterTotal;
    const demoRow = afterSummary.split(/\r?\n/).find((l) => l.includes(addedRel)) ?? '';
    const failLine = (after.stdout + '\n' + after.stderr)
      .split(/\r?\n/)
      .find((l) => l.includes('Coverage below the threshold')) ?? '';

    out.push('## 1. Node services (`services/scripts/coverage.mjs`, gate >= 75 % lines)');
    out.push('');
    out.push(`- Baseline:           ${baseCovered} / ${baseTotal} lines = ${basePct.toFixed(2)} % (exit ${base.status} -> PASS)`);
    out.push(`- Added untested file: \`${addedRel}\` (${addedLines} non-comment lines, 0 tests)`);
    out.push(`- Formula prediction:  ${baseCovered} / (${baseTotal} + ${addedLines}) = ${predictedPct.toFixed(2)} %`);
    out.push(`- Measured after add:  ${afterCovered} / ${afterTotal} lines = ${afterPct.toFixed(2)} % (exit ${after.status} -> FAIL)`);
    out.push(`- Difference (meas - pred): ${(afterPct - predictedPct).toFixed(4)} pp`);
    out.push(`- Summary row:         ${demoRow.trim()}`);
    out.push(`- Gate message:        ${failLine.trim()}`);
    out.push('');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

function provePythonScaling(out) {
  const tmp = mkdtempSync(join(tmpdir(), 'exo-cov-scale-py-'));
  try {
    const infSrc = resolve(ROOT, 'services/inference');
    const py = venvPython('services/inference/.venv');
    for (const entry of readdirSync(infSrc)) {
      if (entry === '.venv' || entry === '__pycache__' || entry === '.coverage') continue;
      cpSync(join(infSrc, entry), join(tmp, entry), { recursive: true });
    }
    const pyEnv = { ...CLEAN_ENV, COVERAGE_FILE: join(tmp, '.coverage-proof') };

    const runCov = () => {
      const r1 = spawnSync(py, ['-m', 'coverage', 'run', '-m', 'unittest'], {
        cwd: tmp,
        env: pyEnv,
        encoding: 'utf8',
      });
      const r2 = spawnSync(py, ['-m', 'coverage', 'report'], { cwd: tmp, env: pyEnv, encoding: 'utf8' });
      const jsonPath = join(tmp, 'coverage-proof.json');
      rmSync(jsonPath, { force: true });
      spawnSync(py, ['-m', 'coverage', 'json', '-q', '-o', jsonPath], { cwd: tmp, env: pyEnv, encoding: 'utf8' });
      const totals = existsSync(jsonPath) ? JSON.parse(readFileSync(jsonPath, 'utf8')).totals : null;
      return { testStatus: r1.status, repStatus: r2.status, report: r2.stdout + '\n' + r2.stderr, totals };
    };

    // coverage.py percentage: (covered statements + covered branches) / (statements + branches), read from its JSON report.
    // The BrPart column of the text report counts partially taken branch lines, not missed branches, so it cannot be used.
    const parseTotal = (t) =>
      t && {
        coveredUnits: t.covered_lines + t.covered_branches,
        totalUnits: t.num_statements + t.num_branches,
        shownPct: t.percent_covered_display,
      };

    const base = runCov();
    const tBase = parseTotal(base.totals);
    if (base.testStatus !== 0 || base.repStatus !== 0 || !tBase) {
      throw new Error(`Python inference baseline failed (test=${base.testStatus}, rep=${base.repStatus}):\n${base.report}`);
    }

    const gate = 88;
    const neededStmts = Math.max(30, Math.ceil(tBase.coveredUnits / ((gate - 2) / 100) - tBase.totalUnits));
    const pyBody = makeUntestedPy(Math.max(10, neededStmts - 3));
    const addedRel = 'untested_scaling_demo.py';
    writeFileSync(join(tmp, addedRel), pyBody, 'utf8');

    const after = runCov();
    const tAfter = parseTotal(after.totals);
    if (after.testStatus !== 0 || after.repStatus === 0 || !tAfter) {
      throw new Error(`Expected Python coverage report to FAIL (test=${after.testStatus}, rep=${after.repStatus}):\n${after.report}`);
    }
    const addedUnits = tAfter.totalUnits - tBase.totalUnits;
    const predPct = (100 * tBase.coveredUnits) / (tBase.totalUnits + addedUnits);
    const measPct = (100 * tAfter.coveredUnits) / tAfter.totalUnits;
    const demoRow = after.report.split(/\r?\n/).find((l) => l.includes(addedRel)) ?? '';
    const failLine = after.report.split(/\r?\n/).find((l) => l.includes('Coverage failure')) ?? '';

    out.push('## 2. Python inference service (`coverage.py`, `.coveragerc` `branch = True`, `fail_under = 88`)');
    out.push('');
    out.push(
      `- Baseline:           ${tBase.coveredUnits} / ${tBase.totalUnits} stmt+branch units = ${((100 * tBase.coveredUnits) / tBase.totalUnits).toFixed(2)} % (reported ${tBase.shownPct} %, exit ${base.repStatus} -> PASS)`,
    );
    out.push(`- Added untested file: \`${addedRel}\` (${addedUnits} executable statements, 0 branches, 0 tests)`);
    out.push(`- Formula prediction:  ${tBase.coveredUnits} / (${tBase.totalUnits} + ${addedUnits}) = ${predPct.toFixed(2)} %`);
    out.push(`- Measured after add:  ${tAfter.coveredUnits} / ${tAfter.totalUnits} = ${measPct.toFixed(2)} % (reported ${tAfter.shownPct} %, exit ${after.repStatus} -> FAIL)`);
    out.push(`- Difference (meas - pred): ${(measPct - predPct).toFixed(4)} pp`);
    out.push(`- Report row:          ${demoRow.trim()}`);
    out.push(`- Gate message:        ${failLine.trim()}`);
    out.push('');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

function proveWebScaling(out) {
  const tmp = mkdtempSync(join(tmpdir(), 'exo-cov-scale-web-'));
  try {
    const webSrc = resolve(ROOT, 'web');
    for (const f of ['package.json', 'vite.config.ts', 'tsconfig.json', 'tsconfig.app.json', 'tsconfig.node.json']) {
      if (existsSync(join(webSrc, f))) cpSync(join(webSrc, f), join(tmp, f));
    }
    cpSync(join(webSrc, 'scripts'), join(tmp, 'scripts'), { recursive: true });
    cpSync(join(webSrc, 'src'), join(tmp, 'src'), { recursive: true });
    const linked = tryLinkDir(join(webSrc, 'node_modules'), join(tmp, 'node_modules'));
    if (!linked) {
      // Restricted sandbox without symlink/junction permission: record note cleanly and continue.
      out.push('## 3. Web frontend (`web/scripts/coverage.mjs`, Vitest + V8 `all: true`, gate >= 88 % lines)');
      out.push('');
      out.push('- Note: skipped in this restricted sandbox because creating a directory junction for `web/node_modules` returned `EPERM`; run outside the sandbox to execute the Web temp-copy proof as well.');
      out.push('');
      return;
    }

    const gate = 88;
    const args = ['scripts/coverage.mjs', '--min-lines', String(gate), '--min-branches', '80', '--min-functions', '80'];

    const base = spawnSync(process.execPath, args, { cwd: tmp, env: CLEAN_ENV, encoding: 'utf8' });
    const baseSummary = readFileSync(join(tmp, 'coverage', 'summary.txt'), 'utf8');
    const mBaseCore = /CORE \(api\+features\+lib\+stores\)\s+[\d.]+\s+[\d.]+\s+[\d.]+\s+\((\d+)\/(\d+) lines\)/.exec(baseSummary);
    const mBaseAll = /ALL web\/src\/ \(incl\. pages\)\s+[\d.]+\s+[\d.]+\s+[\d.]+\s+\((\d+)\/(\d+) lines\)/.exec(baseSummary);
    if (base.status !== 0 || !mBaseCore || !mBaseAll) {
      throw new Error(`Web baseline failed (status=${base.status}):\n${base.stdout}\n${base.stderr}`);
    }
    const baseCoreCov = Number(mBaseCore[1]);
    const baseCoreTot = Number(mBaseCore[2]);
    const baseAllCov = Number(mBaseAll[1]);
    const baseAllTot = Number(mBaseAll[2]);

    const neededLines = Math.max(50, Math.ceil(baseCoreCov / ((gate - 2) / 100) - baseCoreTot));
    const tsBody = makeUntestedTs(Math.max(10, neededLines - 4));
    const addedRel = 'src/lib/untested-scaling-demo.ts';
    writeFileSync(join(tmp, addedRel), tsBody, 'utf8');

    const after = spawnSync(process.execPath, args, { cwd: tmp, env: CLEAN_ENV, encoding: 'utf8' });
    const afterSummary = readFileSync(join(tmp, 'coverage', 'summary.txt'), 'utf8');
    const afterJson = JSON.parse(readFileSync(join(tmp, 'coverage', 'coverage-summary.json'), 'utf8'));
    const addedKey = Object.keys(afterJson).find((k) => k.replaceAll('\\', '/').endsWith('/' + addedRel));
    const addedEntry = addedKey ? afterJson[addedKey] : null;
    const mAfterCore = /CORE \(api\+features\+lib\+stores\)\s+[\d.]+\s+[\d.]+\s+[\d.]+\s+\((\d+)\/(\d+) lines\)/.exec(afterSummary);
    const mAfterAll = /ALL web\/src\/ \(incl\. pages\)\s+[\d.]+\s+[\d.]+\s+[\d.]+\s+\((\d+)\/(\d+) lines\)/.exec(afterSummary);
    if (after.status === 0 || !mAfterCore || !mAfterAll || !addedEntry) {
      throw new Error(`Expected Web gate to FAIL after adding untested file (status=${after.status})`);
    }

    const v8NewLines = addedEntry.lines.total;
    const afterCoreCov = Number(mAfterCore[1]);
    const afterCoreTot = Number(mAfterCore[2]);
    const afterAllCov = Number(mAfterAll[1]);
    const afterAllTot = Number(mAfterAll[2]);

    const predCorePct = (100 * baseCoreCov) / (baseCoreTot + v8NewLines);
    const measCorePct = (100 * afterCoreCov) / afterCoreTot;
    const predAllPct = (100 * baseAllCov) / (baseAllTot + v8NewLines);
    const measAllPct = (100 * afterAllCov) / afterAllTot;
    const failLine = (after.stdout + '\n' + after.stderr)
      .split(/\r?\n/)
      .find((l) => l.includes('Web coverage below threshold')) ?? '';

    out.push('## 3. Web frontend (`web/scripts/coverage.mjs`, Vitest + V8 `all: true`, gate >= 88 % lines)');
    out.push('');
    out.push(
      `- Baseline core:       ${baseCoreCov} / ${baseCoreTot} lines = ${((100 * baseCoreCov) / baseCoreTot).toFixed(2)} %; all web/src/: ${baseAllCov} / ${baseAllTot} = ${((100 * baseAllCov) / baseAllTot).toFixed(2)} % (exit ${base.status} -> PASS)`,
    );
    out.push(`- Added untested file: \`${addedRel}\` (${v8NewLines} V8-counted executable lines, ${addedEntry.lines.covered} covered = ${addedEntry.lines.pct} %)`);
    out.push(`- Formula prediction:  core ${baseCoreCov} / (${baseCoreTot} + ${v8NewLines}) = ${predCorePct.toFixed(2)} %; all ${baseAllCov} / (${baseAllTot} + ${v8NewLines}) = ${predAllPct.toFixed(2)} %`);
    out.push(`- Measured after add:  core ${afterCoreCov} / ${afterCoreTot} = ${measCorePct.toFixed(2)} %; all ${afterAllCov} / ${afterAllTot} = ${measAllPct.toFixed(2)} % (exit ${after.status} -> FAIL)`);
    out.push(`- Difference (meas - pred): core ${(measCorePct - predCorePct).toFixed(4)} pp, all ${(measAllPct - predAllPct).toFixed(4)} pp`);
    out.push(`- Gate message:        ${failLine.trim()}`);
    out.push('');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

const lines = [
  '# Coverage Scaling Proof (`scripts/prove-coverage-scaling.mjs`)',
  '',
  `Executed on ${new Date().toISOString()} (${process.platform}, Node ${process.version}) in isolated temporary copies.`,
  'Repository working tree was not modified.',
  '',
  'Formula under test: adding `new` untested executable lines/units to a component with `covered / total`',
  'changes its coverage to `covered / (total + new)` because Node (`services/scripts/coverage.mjs`),',
  'Python (`coverage.py` with `source = ...`), and Vitest V8 (`coverage.all: true`) all include unimported',
  'source files in the denominator at 0 %.',
  '',
];

proveNodeScaling(lines);
provePythonScaling(lines);
proveWebScaling(lines);

const report = lines.join('\n');
console.log(report);

if (WRITE) {
  const outPath = resolve(ROOT, 'docs/testing/evidence/coverage-scaling-proof.txt');
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, report, 'utf8');
  console.log(`Wrote ${outPath}`);
}

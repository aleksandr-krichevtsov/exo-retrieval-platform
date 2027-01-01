#!/usr/bin/env node
/**
 * Automated test metrics collector for Criterion 16 (Automated tests) and Criterion 17 (Testing).
 *
 * Executes every offline-runnable test suite in the repository on the current machine, parses exact
 * counts, durations, and code coverage directly from tool outputs, measures production vs test LOC
 * across every subsystem, and writes:
 *   - docs/testing/evidence/metrics-summary.json
 *   - docs/testing/evidence/test-run-<YYYY-MM-DD>.md (current UTC date with --write)
 *
 * Usage:
 *   node scripts/collect-test-metrics.mjs --write
 *   PLAYWRIGHT_CHROMIUM_PATH=... node scripts/collect-test-metrics.mjs --write
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { cpus, platform, release, tmpdir, totalmem } from 'node:os';
import { dirname, extname, join, relative, resolve } from 'node:path';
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

function runCmd(cmd, args, opts = {}) {
  const started = Date.now();
  const res = spawnSync(cmd, args, {
    cwd: opts.cwd ?? ROOT,
    env: { ...CLEAN_ENV, ...(opts.env ?? {}) },
    encoding: 'utf8',
    maxBuffer: 25 * 1024 * 1024,
    shell: opts.shell ?? false,
  });
  return {
    status: res.status ?? 1,
    durationMs: Date.now() - started,
    stdout: res.stdout ?? '',
    stderr: res.stderr ?? '',
    combined: `${res.stdout ?? ''}\n${res.stderr ?? ''}`,
  };
}

function measureLoc() {
  const skipDirs = new Set(['node_modules', '.venv', 'dist', '.git', '__pycache__', '.pytest_cache', 'coverage', 'test-results', 'runs']);
  const stats = {};
  const exts = new Set(['.ts', '.tsx', '.js', '.mjs', '.py', '.sql', '.sh', '.bicep']);

  function walk(dir) {
    for (const entry of readdirSync(dir)) {
      if (skipDirs.has(entry)) continue;
      const full = join(dir, entry);
      const st = statSync(full);
      if (st.isDirectory()) {
        walk(full);
        continue;
      }
      const ext = extname(entry).toLowerCase();
      if (!exts.has(ext)) continue;
      const rel = relative(ROOT, full).replaceAll('\\', '/');
      let sub = null;
      if (rel.startsWith('services/inference/')) sub = 'inference';
      else if (rel.startsWith('services/assistant/')) sub = 'assistant';
      else if (rel.startsWith('services/')) sub = 'services-node';
      else if (rel.startsWith('web/')) sub = 'web';
      else if (rel.startsWith('ml/')) sub = 'ml';
      else if (rel.startsWith('integrity/')) sub = 'integrity';
      else if (rel.startsWith('db/')) sub = 'db';
      else if (rel.startsWith('infra/')) sub = 'infra';
      else if (rel.startsWith('scripts/') || rel.startsWith('tests/') || rel.startsWith('docs/api/tools/')) sub = 'tooling-and-load';
      if (!sub) continue;

      const lower = rel.toLowerCase();
      const isTest =
        lower.includes('.test.') ||
        lower.includes('.spec.') ||
        lower.includes('/tests/') ||
        lower.includes('/test_') ||
        lower.startsWith('test_') ||
        lower.includes('/e2e/') ||
        lower.endsWith('/e2e.sh') ||
        lower.endsWith('e2e-publish.sh') ||
        lower.endsWith('resilience.mjs') ||
        lower.endsWith('verify.sh') ||
        lower.endsWith('contract-test.mjs') ||
        lower.endsWith('test-scripts.sh') ||
        lower.endsWith('test-nginx-template.sh') ||
        lower.endsWith('test-cloud-setup.sh') ||
        lower.endsWith('mutation-check.mjs') ||
        lower.endsWith('load-test-platform.mjs') ||
        lower.endsWith('gateway-load.k6.js') ||
        lower.endsWith('loadtest.py') ||
        lower.endsWith('dialogs.py') ||
        lower.endsWith('attacks.py') ||
        lower.endsWith('fakes.py') ||
        lower.includes('/testing/');

      const nonEmpty = readFileSync(full, 'utf8')
        .split(/\r?\n/)
        .filter((l) => l.trim().length > 0).length;
      const bucket = (stats[sub] ??= { prodFiles: 0, prodLoc: 0, testFiles: 0, testLoc: 0 });
      if (isTest) {
        bucket.testFiles += 1;
        bucket.testLoc += nonEmpty;
      } else {
        bucket.prodFiles += 1;
        bucket.prodLoc += nonEmpty;
      }
    }
  }
  walk(ROOT);
  return stats;
}

function parseIntMatch(text, regex) {
  const m = regex.exec(text);
  return m ? Number(m[1]) : 0;
}

function parseLastIntMatch(text, regex) {
  const matches = [...text.matchAll(regex)];
  return matches.length > 0 ? Number(matches[matches.length - 1][1]) : 0;
}

function parseFloatMatch(text, regex) {
  const m = regex.exec(text);
  return m ? Number(m[1]) : null;
}

const dockerCfg = mkdtempSync(join(tmpdir(), 'exo-docker-cfg-'));

try {
  const suites = [];

  // 1. Node services unit + property tests & coverage
  console.log('Running: services (Node unit + fast-check property + coverage)...');
  runCmd(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'build'], {
    cwd: resolve(ROOT, 'services'),
    shell: process.platform === 'win32',
  });
  const sNode = runCmd(
    process.execPath,
    ['scripts/coverage.mjs', '--min-lines', '75', '--min-branches', '84', '--min-functions', '78'],
    { cwd: resolve(ROOT, 'services') },
  );
  suites.push({
    id: 'services-node-unit',
    name: 'Node services (unit + fast-check property)',
    level: 'Unit & Property',
    tool: 'node:test + fast-check + V8 LCOV',
    passed: parseIntMatch(sNode.combined, /pass\s+(\d+)/),
    failed: parseIntMatch(sNode.combined, /fail\s+(\d+)/),
    skipped: parseIntMatch(sNode.combined, /skipped\s+(\d+)/),
    durationMs: sNode.durationMs,
    exitCode: sNode.status,
    coverage: {
      linesPct: parseFloatMatch(sNode.combined, /Coverage:\s+lines\s+([\d.]+)\s*%/),
      branchesPct: parseFloatMatch(sNode.combined, /branches\s+([\d.]+)\s*%/),
      functionsPct: parseFloatMatch(sNode.combined, /functions\s+([\d.]+)\s*%/),
      gatePct: 75,
    },
    notes: 'Line coverage depends on the Node.js major version (78.5 % on 22, 82.3 % on 24 for one commit); the CI and the gate use 22. One test needs python3 and is skipped where it is missing (Windows).',
  });

  // 2. Python inference service (unit + property + coverage)
  console.log('Running: services/inference (unittest + property + coverage)...');
  const infPy = venvPython('services/inference/.venv');
  const infCovEnv = { COVERAGE_FILE: join(dockerCfg, 'cov-inference') };
  const sInfRun = runCmd(infPy, ['-m', 'coverage', 'run', '-m', 'unittest'], {
    cwd: resolve(ROOT, 'services/inference'),
    env: infCovEnv,
  });
  const sInfRep = runCmd(infPy, ['-m', 'coverage', 'report'], {
    cwd: resolve(ROOT, 'services/inference'),
    env: infCovEnv,
  });
  const infRan = parseIntMatch(sInfRun.combined, /Ran\s+(\d+)\s+tests?/);
  const infFail =
    parseIntMatch(sInfRun.combined, /failures=(\d+)/) + parseIntMatch(sInfRun.combined, /errors=(\d+)/);
  suites.push({
    id: 'services-inference',
    name: 'Inference service (unit + Hypothesis property)',
    level: 'Unit & Property',
    tool: 'unittest + Hypothesis + coverage.py',
    passed: Math.max(0, infRan - infFail - parseIntMatch(sInfRun.combined, /skipped=(\d+)/)),
    failed: sInfRun.status === 0 ? 0 : Math.max(1, infFail),
    skipped: parseIntMatch(sInfRun.combined, /skipped=(\d+)/),
    durationMs: sInfRun.durationMs + sInfRep.durationMs,
    exitCode: sInfRun.status || sInfRep.status,
    coverage: {
      totalPct: parseFloatMatch(sInfRep.combined, /TOTAL\s+\d+\s+\d+\s+\d+\s+\d+\s+([\d.]+)%/),
      gatePct: 88,
    },
    notes: 'Statement + branch coverage across FastAPI API, ModelBackend, SurrogateBackend, RabbitMQ worker, artifact_store and observability.',
  });

  // 3. Python AI assistant (unit + API + corpus/prompt/papers/eval checks)
  console.log('Running: services/assistant (unittest + coverage + quality gates)...');
  const asstPy = venvPython('services/assistant/.venv');
  const asstCovEnv = { COVERAGE_FILE: join(dockerCfg, 'cov-assistant') };
  const sAsstRun = runCmd(asstPy, ['-m', 'coverage', 'run', '-m', 'unittest', 'discover', '-s', 'tests', '-t', '.'], {
    cwd: resolve(ROOT, 'services/assistant'),
    env: asstCovEnv,
  });
  const sAsstRep = runCmd(asstPy, ['-m', 'coverage', 'report'], {
    cwd: resolve(ROOT, 'services/assistant'),
    env: asstCovEnv,
  });
  const asstRan = parseIntMatch(sAsstRun.combined, /Ran\s+(\d+)\s+tests?/);
  const asstFail =
    parseIntMatch(sAsstRun.combined, /failures=(\d+)/) + parseIntMatch(sAsstRun.combined, /errors=(\d+)/);
  suites.push({
    id: 'services-assistant',
    name: 'AI assistant (unit + API + prompt-injection)',
    level: 'Unit & API',
    tool: 'unittest + coverage.py',
    passed: Math.max(0, asstRan - asstFail - parseIntMatch(sAsstRun.combined, /skipped=(\d+)/)),
    failed: sAsstRun.status === 0 ? 0 : Math.max(1, asstFail),
    skipped: parseIntMatch(sAsstRun.combined, /skipped=(\d+)/),
    durationMs: sAsstRun.durationMs + sAsstRep.durationMs,
    exitCode: sAsstRun.status || sAsstRep.status,
    coverage: {
      totalPct: parseFloatMatch(sAsstRep.combined, /TOTAL\s+\d+\s+\d+\s+([\d.]+)%/),
      gatePct: 86,
    },
    notes: 'Covers RAG retrieval, 6 read-only tools, multimodal PNG/JPEG validation, Gemini routing/fallback/circuit breaker, prompt-injection defense, limits, sessions and streaming.',
  });

  // 4. ML pipeline (exo_ml + exporter + model sync)
  console.log('Running: ml (exo_ml + exporter + sync)...');
  const mlPy = venvPython('ml/.venv');
  const mlCovEnv = { COVERAGE_FILE: join(dockerCfg, 'cov-ml') };
  const sMlRun = runCmd(mlPy, ['-m', 'coverage', 'run', '-m', 'unittest', 'discover', '-s', 'tests'], {
    cwd: resolve(ROOT, 'ml'),
    env: mlCovEnv,
  });
  const sMlRep = runCmd(mlPy, ['-m', 'coverage', 'report'], { cwd: resolve(ROOT, 'ml'), env: mlCovEnv });
  const sMlExp = runCmd(mlPy, ['-m', 'unittest', 'scripts/test_export_heldout_csv.py'], { cwd: resolve(ROOT, 'ml') });
  const sMlSync = runCmd(mlPy, ['scripts/check_model_sync.py'], { cwd: resolve(ROOT, 'ml') });
  const mlRan =
    parseIntMatch(sMlRun.combined, /Ran\s+(\d+)\s+tests?/) +
    parseIntMatch(sMlExp.combined, /Ran\s+(\d+)\s+tests?/) +
    (sMlSync.status === 0 ? 1 : 0);
  const mlOk = sMlRun.status === 0 && sMlRep.status === 0 && sMlExp.status === 0 && sMlSync.status === 0;
  suites.push({
    id: 'ml-pipeline',
    name: 'ML pipeline (exo_ml + exporter + model sync)',
    level: 'Unit & Integration',
    tool: 'unittest + coverage.py',
    passed: mlOk ? mlRan : 0,
    failed: mlOk ? 0 : 1,
    skipped: 0,
    durationMs: sMlRun.durationMs + sMlRep.durationMs + sMlExp.durationMs + sMlSync.durationMs,
    exitCode: mlOk ? 0 : 1,
    coverage: {
      totalPct: parseFloatMatch(sMlRep.combined, /TOTAL\s+\d+\s+\d+\s+\d+\s+\d+\s+([\d.]+)%/),
      gatePct: 88,
    },
    notes: '14 exo_ml tests (92 % stmt+branch), 5 K1/K4 exporter tests, 1 cross-artifact SHA-256 sync check.',
  });

  // 5. Integrity (Cryptography Python pytest + Node verifier)
  console.log('Running: integrity (pytest + coverage + Node verifier)...');
  const intPy = venvPython('integrity/.venv');
  const intCovEnv = { COVERAGE_FILE: join(dockerCfg, 'cov-integrity') };
  const sIntRun = runCmd(
    intPy,
    ['-m', 'coverage', 'run', '--branch', '--source=exo_integrity', '-m', 'pytest', 'tests', '-q', '-p', 'no:cacheprovider'],
    { cwd: resolve(ROOT, 'integrity'), env: intCovEnv },
  );
  const sIntRep = runCmd(intPy, ['-m', 'coverage', 'report', '-m', '--fail-under=94'], {
    cwd: resolve(ROOT, 'integrity'),
    env: intCovEnv,
  });
  const sIntNode = runCmd(process.execPath, ['--test', 'integrity/verify/verify.test.mjs'], { cwd: ROOT });
  suites.push({
    id: 'integrity-python',
    name: 'Cryptography component (Python)',
    level: 'Unit & Security',
    tool: 'pytest + coverage.py',
    passed: parseIntMatch(sIntRun.combined, /(\d+)\s+passed/),
    failed: parseIntMatch(sIntRun.combined, /(\d+)\s+failed/),
    skipped: parseIntMatch(sIntRun.combined, /(\d+)\s+skipped/),
    durationMs: sIntRun.durationMs + sIntRep.durationMs,
    exitCode: sIntRun.status || sIntRep.status,
    coverage: {
      totalPct: parseFloatMatch(sIntRep.combined, /TOTAL\s+\d+\s+\d+\s+\d+\s+\d+\s+([\d.]+)%/),
      gatePct: 94,
    },
    notes: '6 POSIX-only/symlink tests are skipped on Windows; all 205 run on Linux.',
  });
  suites.push({
    id: 'integrity-node',
    name: 'Cryptography verifier (Node.js golden vectors)',
    level: 'Contract & Security',
    tool: 'node:test',
    passed: parseIntMatch(sIntNode.combined, /pass\s+(\d+)/),
    failed: parseIntMatch(sIntNode.combined, /fail\s+(\d+)/),
    skipped: parseIntMatch(sIntNode.combined, /skipped\s+(\d+)/),
    durationMs: sIntNode.durationMs,
    exitCode: sIntNode.status,
    coverage: null,
    notes: 'Cross-language parity with Python RFC 8032 / DSSE PAE / canonical JSON vectors.',
  });

  // 6. Web Vitest unit & component tests + V8 coverage gate
  console.log('Running: web (Vitest unit & component + V8 coverage)...');
  const sWebUnit = runCmd(
    process.execPath,
    ['scripts/coverage.mjs', '--min-lines', '88', '--min-branches', '80', '--min-functions', '80'],
    { cwd: resolve(ROOT, 'web') },
  );
  const webSummaryPath = resolve(ROOT, 'web/coverage/summary.txt');
  const webSummaryTxt = existsSync(webSummaryPath) ? readFileSync(webSummaryPath, 'utf8') : '';
  const webPassed =
    parseIntMatch(webSummaryTxt, /(\d+)\s+passed/) || parseIntMatch(sWebUnit.combined, /Tests\s+(\d+)\s+passed/);
  const webFailed =
    parseIntMatch(webSummaryTxt, /(\d+)\s+failed/) || parseIntMatch(sWebUnit.combined, /(\d+)\s+failed/);
  const webSkipped = 0;
  const webAllLines = parseFloatMatch(sWebUnit.combined, /all web\/src\/[^:]*:\s+lines\s+([\d.]+)\s*%/);
  const webAllBranches = parseFloatMatch(sWebUnit.combined, /all web\/src\/[^:]*:[^\n]*branches\s+([\d.]+)\s*%/);
  const webAllFuncs = parseFloatMatch(sWebUnit.combined, /all web\/src\/[^:]*:[^\n]*functions\s+([\d.]+)\s*%/);
  const webCoreLines = parseFloatMatch(sWebUnit.combined, /core business logic[^:]*:\s+lines\s+([\d.]+)\s*%/);
  suites.push({
    id: 'web-vitest',
    name: 'Web frontend (unit & component + V8 coverage)',
    level: 'Component',
    tool: 'Vitest + Testing Library + @vitest/coverage-v8',
    passed: webPassed,
    failed: webFailed,
    skipped: webSkipped,
    durationMs: sWebUnit.durationMs,
    exitCode: sWebUnit.status,
    coverage: {
      linesPct: webAllLines,
      branchesPct: webAllBranches,
      functionsPct: webAllFuncs,
      coreLinesPct: webCoreLines,
      gatePct: 88,
    },
    notes: `22 test files covering the route pages, AppShell/UI primitives, API client/endpoints, auth guards/schemas, CSV/batch/retrieval state machine, results/provenance/CSV export, analytics SSE, assistant images/citations, display settings, stores and hooks. All web/src/: ${webAllLines}% lines (gate >= 88%); core (api+features+lib+stores): ${webCoreLines}% lines (gate >= 88%).`,
  });

  // 7. Web Playwright E2E + axe-core WCAG 2.1 AA
  console.log('Running: web (Playwright E2E + axe-core WCAG 2.1 AA)...');
  runCmd(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'build'], {
    cwd: resolve(ROOT, 'web'),
    shell: process.platform === 'win32',
  });
  const defaultChrome =
    process.env.PLAYWRIGHT_CHROMIUM_PATH ??
    (process.env.LOCALAPPDATA
      ? join(process.env.LOCALAPPDATA, 'ms-playwright/chromium-1248/chrome-win64/chrome.exe')
      : '');
  const pwEnv = defaultChrome && existsSync(defaultChrome) ? { PLAYWRIGHT_CHROMIUM_PATH: defaultChrome } : {};
  const previewProc = spawn(
    process.execPath,
    ['node_modules/vite/bin/vite.js', 'preview', '--host', 'localhost', '--port', '4173', '--strictPort'],
    { cwd: resolve(ROOT, 'web'), env: CLEAN_ENV, stdio: 'ignore' },
  );
  // Wait briefly for vite preview on localhost:4173 so Playwright reuses it and exits cleanly on Windows.
  const waitUntil = Date.now() + 10_000;
  while (Date.now() < waitUntil) {
    const probe = spawnSync(
      process.execPath,
      ['-e', "fetch('http://localhost:4173').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"],
      { env: CLEAN_ENV },
    );
    if (probe.status === 0) break;
  }
  let sWebE2e;
  try {
    sWebE2e = runCmd(process.execPath, ['node_modules/@playwright/test/cli.js', 'test', `--workers=${process.env.PW_WORKERS ?? 4}`, '--retries=2'], {
      cwd: resolve(ROOT, 'web'),
      // Clear CI so Playwright reuses our already-running vite preview server instead of colliding on port 4173.
      env: { ...pwEnv, CI: '' },
    });
  } finally {
    previewProc.kill();
  }
  suites.push({
    id: 'web-playwright',
    name: 'Web E2E, Adaptive UI & WCAG 2.1 AA (axe-core)',
    level: 'E2E & Accessibility',
    tool: 'Playwright + @axe-core/playwright',
    // A "flaky" test failed once and passed on a retry (CI=1 allows retries): it counts as passed and is counted apart.
    passed: parseIntMatch(sWebE2e.combined, /(\d+)\s+passed/) + parseIntMatch(sWebE2e.combined, /(\d+)\s+flaky/),
    flaky: parseIntMatch(sWebE2e.combined, /(\d+)\s+flaky/),
    failed: parseIntMatch(sWebE2e.combined, /(\d+)\s+failed/),
    skipped: parseIntMatch(sWebE2e.combined, /(\d+)\s+skipped/),
    durationMs: sWebE2e.durationMs,
    exitCode: sWebE2e.status,
    coverage: null,
    notes: 'Desktop Chrome + Pixel 7 mobile: Page Object flows (UC-1, UC-2, Assistant, Adaptive UI) + 68 axe-core WCAG 2.1 A/AA checks (17 pages x 2 themes x 2 viewports); 2 touch-only checks skipped on desktop + 1 desktop-fit check skipped on mobile.',
  });

  // 8. Cloud DB setup, KPI/uptime/tooling unit tests, container & export-schema checks
  console.log('Running: db-cloud, scripts unit tests, containers, digests, export-schema...');
  const sDb = runCmd(process.execPath, ['--test', 'cloud/setup.test.mjs'], { cwd: resolve(ROOT, 'db') });
  const sKpi = runCmd(
    process.execPath,
    [
      '--test',
      'scripts/measure-kpi.test.mjs',
      'scripts/uptime-report.test.mjs',
      'scripts/ux-summary.test.mjs',
      'scripts/ux-times.test.mjs',
      'scripts/check-pipeline-diagram.test.mjs',
      'services/scripts/coverage.test.mjs',
    ],
    { cwd: ROOT },
  );
  const sJunitPy = runCmd(infPy, ['-m', 'unittest', 'scripts/test_unittest_junit.py'], { cwd: ROOT });
  const sCont = runCmd(process.execPath, ['scripts/check-containers.mjs'], {
    cwd: ROOT,
    env: { DOCKER_CONFIG: dockerCfg },
  });
  const sPin = runCmd(process.execPath, ['scripts/pin-digests.mjs', '--check'], { cwd: ROOT });
  const sSchema = runCmd(process.execPath, ['scripts/check-export-schema.mjs', '--from-code', 'services/registry/dist/export-format.js'], {
    cwd: ROOT,
  });

  suites.push({
    id: 'db-cloud-unit',
    name: 'Managed PostgreSQL setup (unit)',
    level: 'Unit',
    tool: 'node:test',
    passed: parseIntMatch(sDb.combined, /pass\s+(\d+)/),
    failed: parseIntMatch(sDb.combined, /fail\s+(\d+)/),
    skipped: 0,
    durationMs: sDb.durationMs,
    exitCode: sDb.status,
    coverage: null,
    notes: 'CI job db-cloud additionally runs 17 live checks against a non-superuser PostgreSQL 16 container.',
  });
  const junitPyRan = parseLastIntMatch(sJunitPy.combined, /Ran\s+(\d+)\s+tests?/g);
  const junitPyOk = sJunitPy.status === 0;
  suites.push({
    id: 'kpi-benchmark-unit',
    name: 'Measurement and CI helper scripts (unit)',
    level: 'Unit',
    tool: 'node:test + unittest',
    passed: parseIntMatch(sKpi.combined, /pass\s+(\d+)/) + (junitPyOk ? junitPyRan : 0),
    failed: parseIntMatch(sKpi.combined, /fail\s+(\d+)/) + (junitPyOk ? 0 : Math.max(1, junitPyRan)),
    skipped: 0,
    durationMs: sKpi.durationMs + sJunitPy.durationMs,
    exitCode: sKpi.status || sJunitPy.status,
    coverage: null,
    notes: 'KPI measurement, availability report, usability-test summary and task times, the CI/CD diagram check, the PACKAGES/workspaces guard (coverage.test.mjs) and the Python JUnit XML runner (test_unittest_junit.py).',
  });
  suites.push({
    id: 'container-static',
    name: 'Container & Compose static security checks',
    level: 'Static & Config',
    tool: 'scripts/check-containers.mjs + pin-digests.mjs',
    passed: parseIntMatch(sCont.combined, /Passed:\s+(\d+)/) + (sPin.status === 0 ? 1 : 0),
    failed: parseIntMatch(sCont.combined, /Failed:\s+(\d+)/) + (sPin.status === 0 ? 0 : 1),
    skipped: 0,
    durationMs: sCont.durationMs + sPin.durationMs,
    exitCode: sCont.status || sPin.status,
    coverage: null,
    notes: '148 Dockerfile/.dockerignore/Compose/observability/Trivy security rules + 24/24 @sha256 digest pin verification.',
  });
  suites.push({
    id: 'export-schema-contract',
    name: 'Registry JSON export schema contract',
    level: 'Contract',
    tool: 'scripts/check-export-schema.mjs',
    passed: parseIntMatch(sSchema.combined, /(\d+)\s+of\s+\d+\s+records\s+valid/),
    failed: sSchema.status === 0 ? 0 : 1,
    skipped: 0,
    durationMs: sSchema.durationMs,
    exitCode: sSchema.status,
    coverage: null,
    notes: 'Validates compiled registry toJson() output against docs/api/export/export-record.schema.json.',
  });

  // Results of suites that need a database, a broker, Docker, Azure or a Gemini key. This script does NOT run them: the numbers are
  // copied by hand from the evidence named in each entry, `recorded` is the day of that run. They are never part of a pass rate.
  const ciAndStackSuites = [
    {
      id: 'services-node-integration',
      name: 'Node services integration (real PG/MQ/Redis)',
      level: 'Integration',
      tool: 'node:test + V8 LCOV',
      passed: 17,
      failed: 0,
      coverageLinesPct: 87.5,
      gatePct: 84,
      recorded: '2027-01-01',
      evidence: 'docs/testing/evidence/stack-run-2027-01-01.txt + CI job integration',
    },
    {
      id: 'db-verify',
      name: 'PostgreSQL roles, constraints & triggers',
      level: 'Integration',
      tool: 'db/scripts/verify.sh',
      passed: 40,
      failed: 0,
      recorded: '2027-01-01',
      evidence: 'docs/testing/evidence/stack-run-2027-01-01.txt + CI job integration',
    },
    {
      id: 'stack-e2e',
      name: 'Full-stack gateway end-to-end flow',
      level: 'E2E',
      tool: 'scripts/e2e.sh',
      passed: 28,
      failed: 0,
      recorded: '2027-01-01',
      evidence: 'docs/testing/evidence/stack-run-2027-01-01.txt + CI job integration',
    },
    {
      id: 'openapi-contract',
      name: 'HTTP OpenAPI 3.0 contract verification',
      level: 'Contract',
      tool: 'docs/api/tools/contract-test.mjs (Ajv)',
      passed: 103,
      failed: 0,
      recorded: '2027-01-01',
      evidence: 'docs/testing/evidence/stack-run-2027-01-01.txt + CI job integration',
    },
    {
      id: 'asyncapi-contract',
      name: 'AsyncAPI 3.0 & JSON Schema message validation',
      level: 'Contract',
      tool: 'docs/api/tools/asyncapi-validate.mjs',
      passed: 1,
      failed: 0,
      recorded: '2027-01-01',
      evidence: 'docs/testing/evidence/stack-run-2027-01-01.txt + CI job integration',
    },
    {
      id: 'resilience',
      name: 'Fault-injection & DLQ resilience suite',
      level: 'Resilience',
      tool: 'scripts/resilience.mjs',
      passed: 11,
      failed: 0,
      recorded: '2027-01-01',
      evidence: 'docs/testing/evidence/stack-run-2027-01-01.txt',
    },
    {
      id: 'infra-scripts',
      name: 'Azure deployment scripts (fake az CLI)',
      level: 'Integration',
      tool: 'infra/scripts/test-scripts.sh',
      passed: 99,
      failed: 0,
      recorded: '2027-01-01',
      evidence: 'docs/testing/evidence/stack-run-2027-01-01.txt + CI job infra',
    },
    {
      id: 'db-cloud-live',
      name: 'Managed-like non-superuser PostgreSQL setup',
      level: 'Integration',
      tool: 'db/cloud/test-cloud-setup.sh',
      passed: 17,
      failed: 0,
      recorded: '2027-01-01',
      evidence: 'docs/testing/evidence/stack-run-2027-01-01.txt + CI job db-cloud',
    },
    {
      id: 'nginx-template',
      name: 'Web nginx config template (real nginx)',
      level: 'Config',
      tool: 'web/scripts/test-nginx-template.sh',
      passed: 17,
      failed: 0,
      recorded: '2027-01-01',
      evidence: 'docs/testing/evidence/stack-run-2027-01-01.txt + CI job containers',
    },
    {
      id: 'assistant-dialogs-fake',
      name: 'AI assistant scripted dialog verification',
      level: 'E2E / AI',
      tool: 'services/assistant/scripts/dialogs.py (fake)',
      passed: 17,
      failed: 0,
      recorded: '2027-01-01',
      evidence: 'docs/testing/evidence/stack-run-2027-01-01.txt + CI job assistant',
    },
    {
      id: 'trivy-cve-scan',
      name: 'Container image CVE scan (11 images, pinned Trivy)',
      level: 'Static & Config',
      tool: 'scripts/scan-images.sh (Trivy 0.77.0)',
      passed: 11,
      failed: 0,
      recorded: '2027-01-01',
      evidence: 'docs/containerization/evidence/trivy-scan-2027-01-01.md + CI job images',
    },
    {
      id: 'container-runtime',
      name: 'Docker build, size, start, memory & stop metrics',
      level: 'Runtime / Container',
      tool: 'scripts/container-metrics.mjs',
      passed: 79,
      failed: 0,
      recorded: '2027-01-01',
      evidence: 'docs/containerization/evidence/container-metrics-2027-01-01.md (11 images)',
    },
    {
      id: 'assistant-dialogs-live',
      name: 'AI assistant live Gemini API dialogs (text + images)',
      level: 'E2E / AI (Live)',
      tool: 'services/assistant/scripts/dialogs.py (gemini)',
      passed: 17,
      failed: 0,
      recorded: '2026-12-25 / 2026-12-30',
      evidence: 'docs/ai-assistant/evidence/dialogs-gemini.md (15/15, 25 Dec) + dialog-image-gemini.md (2/2, 30 Dec)',
    },
  ];

  const loc = measureLoc();
  const localPassed = suites.reduce((a, s) => a + s.passed, 0);
  const localFailed = suites.reduce((a, s) => a + s.failed, 0);
  const localSkipped = suites.reduce((a, s) => a + s.skipped, 0);
  const localDurationMs = suites.reduce((a, s) => a + s.durationMs, 0);
  const ciPassed = ciAndStackSuites.reduce((a, s) => a + s.passed, 0);
  const ciFailed = ciAndStackSuites.reduce((a, s) => a + s.failed, 0);

  const payload = {
    generatedAtUtc: new Date().toISOString(),
    environment: {
      os: `${platform()} ${release()}`,
      cpuModel: cpus()[0]?.model?.trim() ?? 'unknown',
      cpuCores: cpus().length,
      memoryGiB: Number((totalmem() / 1024 ** 3).toFixed(1)),
      nodeVersion: process.version,
    },
    totals: {
      localExecuted: {
        suites: suites.length,
        passed: localPassed,
        failed: localFailed,
        skipped: localSkipped,
        passRatePct: Number(((100 * localPassed) / Math.max(1, localPassed + localFailed)).toFixed(2)),
        durationSec: Number((localDurationMs / 1000).toFixed(1)),
      },
      ciAndStackReference: {
        suites: ciAndStackSuites.length,
        passed: ciPassed,
        failed: ciFailed,
      },
      // Sum of results of different days and machines: the size of the test base, not a pass rate of one run.
      recordedChecks: localPassed + ciPassed,
    },
    suites,
    ciAndStackSuites,
    locBySubsystem: loc,
  };

  console.log(
    `\nLocal fresh run summary: ${localPassed} passed, ${localFailed} failed, ${localSkipped} skipped across ${suites.length} suites in ${payload.totals.localExecuted.durationSec} s`,
  );

  if (WRITE) {
    const evDir = resolve(ROOT, 'docs/testing/evidence');
    mkdirSync(evDir, { recursive: true });
    writeFileSync(join(evDir, 'metrics-summary.json'), JSON.stringify(payload, null, 2) + '\n', 'utf8');

    const dateStr = payload.generatedAtUtc.slice(0, 10);
    const md = [
      `# Fresh Automated Test Run (${dateStr})`,
      '',
      `Generated automatically by \`node scripts/collect-test-metrics.mjs --write\` on ${payload.generatedAtUtc} (${payload.environment.os}, ${payload.environment.cpuModel}, ${payload.environment.cpuCores} cores, ${payload.environment.memoryGiB} GiB RAM, Node ${payload.environment.nodeVersion}).`,
      '',
      '## Locally executed suites (this run)',
      '',
      '| Suite | Level | Tool | Passed | Failed | Skipped | Duration (s) | Coverage | Exit |',
      '|---|---|---|---:|---:|---:|---:|---|---:|',
      ...suites.map((s) => {
        const cov = s.coverage
          ? s.coverage.linesPct !== undefined
            ? s.coverage.coreLinesPct !== undefined
              ? `${s.coverage.linesPct}% L / ${s.coverage.branchesPct}% B / ${s.coverage.functionsPct}% F (${s.coverage.coreLinesPct}% core)`
              : `${s.coverage.linesPct}% L / ${s.coverage.branchesPct}% B / ${s.coverage.functionsPct}% F`
            : `${s.coverage.totalPct}%`
          : '—';
        return `| ${s.name} | ${s.level} | ${s.tool} | ${s.passed} | ${s.failed} | ${s.skipped} | ${(s.durationMs / 1000).toFixed(1)} | ${cov} | ${s.exitCode} |`;
      }),
      `| **Local Total** | — | — | **${localPassed}** | **${localFailed}** | **${localSkipped}** | **${payload.totals.localExecuted.durationSec}** | — | — |`,
      '',
      '## Suites this script does not run (results copied from the named evidence)',
      '',
      '| Suite | Level | Tool | Passed | Failed | Recorded | Evidence |',
      '|---|---|---|---:|---:|---|---|',
      ...ciAndStackSuites.map(
        (s) => `| ${s.name} | ${s.level} | ${s.tool} | ${s.passed} | ${s.failed} | ${s.recorded} | ${s.evidence} |`,
      ),
      '',
      '## Codebase size & test-to-code ratio (non-empty lines)',
      '',
      '| Subsystem | Prod files | Prod LOC | Test files | Test LOC | Test/Prod ratio |',
      '|---|---:|---:|---:|---:|---:|',
      ...Object.entries(loc)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => {
          const r = v.prodLoc ? (v.testLoc / v.prodLoc).toFixed(2) : '—';
          return `| \`${k}\` | ${v.prodFiles} | ${v.prodLoc} | ${v.testFiles} | ${v.testLoc} | ${r} |`;
        }),
      '',
    ].join('\n');
    writeFileSync(join(evDir, `test-run-${dateStr}.md`), md, 'utf8');
    console.log(`Wrote docs/testing/evidence/metrics-summary.json and test-run-${dateStr}.md`);
  }

  if (localFailed > 0 || suites.some((s) => s.exitCode !== 0)) process.exit(1);
} finally {
  rmSync(dockerCfg, { recursive: true, force: true });
}

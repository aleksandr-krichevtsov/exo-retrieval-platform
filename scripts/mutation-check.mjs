#!/usr/bin/env node
/**
 * Targeted mutation testing for pure domain & security logic in `services/`:
 *   - services/retrieval/src/spectrum-csv.ts
 *   - services/gateway/src/rate-limiter.ts
 *   - services/registry/src/export-format.ts
 *
 * Works strictly in an isolated temporary copy of the compiled JS + tests (never modifies
 * repository source files). Verifies the unmodified baseline passes, then applies each
 * deterministic mutant one by one and runs `node --test` against that module's test suite.
 *
 * Usage:
 *   node scripts/mutation-check.mjs           # run and print summary
 *   node scripts/mutation-check.mjs --write   # also write docs/testing/evidence/mutation-results.{json,md}
 */
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const WRITE = process.argv.includes('--write');

const TARGETS = {
  'spectrum-csv': {
    sourceTs: 'services/retrieval/src/spectrum-csv.ts',
    distJs: 'services/retrieval/dist/spectrum-csv.js',
    tests: [
      'services/retrieval/dist/spectrum-csv.test.js',
      'services/retrieval/dist/spectrum-csv.property.test.js',
    ],
  },
  'rate-limiter': {
    sourceTs: 'services/gateway/src/rate-limiter.ts',
    distJs: 'services/gateway/dist/rate-limiter.js',
    tests: ['services/gateway/dist/rate-limiter.test.js'],
  },
  'export-format': {
    sourceTs: 'services/registry/src/export-format.ts',
    distJs: 'services/registry/dist/export-format.js',
    tests: ['services/registry/dist/export-format.test.js'],
  },
};

const MUTANTS = [
  // spectrum-csv.ts (11 mutants)
  {
    id: 'M01',
    module: 'spectrum-csv',
    category: 'guard-removal',
    description: 'Disable empty-file check (lines.length === 0 -> < 0)',
    find: 'if (lines.length === 0)',
    replace: 'if (lines.length < 0)',
  },
  {
    id: 'M02',
    module: 'spectrum-csv',
    category: 'input-normalisation',
    description: 'Disable UTF-8 BOM stripping at start of CSV',
    find: '.replace(/^\\uFEFF/, \'\')',
    replace: '.replace(/^$/, \'\')',
  },
  {
    id: 'M03',
    module: 'spectrum-csv',
    category: 'guard-removal',
    description: 'Disable missing-column validation check',
    find: 'if (missing.length) {',
    replace: 'if (false) {',
  },
  {
    id: 'M04',
    module: 'spectrum-csv',
    category: 'boundary',
    description: 'Relax exact bin count check (!== -> >)',
    find: 'if (rows.length !== grid.length) {',
    replace: 'if (rows.length > grid.length) {',
  },
  {
    id: 'M05',
    module: 'spectrum-csv',
    category: 'guard-removal',
    description: 'Disable Number.isFinite check on numeric cells',
    find: 'if (![w, d, e].every(Number.isFinite))',
    replace: 'if (false)',
  },
  {
    id: 'M06',
    module: 'spectrum-csv',
    category: 'boundary',
    description: 'Allow transit depth === 0 (d > 0 -> d >= 0)',
    find: 'if (!(d > 0 && d < 1))',
    replace: 'if (!(d >= 0 && d < 1))',
  },
  {
    id: 'M07',
    module: 'spectrum-csv',
    category: 'boundary',
    description: 'Allow transit depth === 1 (d < 1 -> d <= 1)',
    find: 'if (!(d > 0 && d < 1))',
    replace: 'if (!(d > 0 && d <= 1))',
  },
  {
    id: 'M08',
    module: 'spectrum-csv',
    category: 'boundary',
    description: 'Allow zero uncertainty (e > 0 -> e >= 0)',
    find: 'if (!(e > 0))',
    replace: 'if (!(e >= 0))',
  },
  {
    id: 'M09',
    module: 'spectrum-csv',
    category: 'operator-flip',
    description: 'Reverse parsed spectrum wavelength sort order',
    find: '.sort((a, b) => a.wavelengthUm - b.wavelengthUm);',
    replace: '.sort((a, b) => b.wavelengthUm - a.wavelengthUm);',
  },
  {
    id: 'M10',
    module: 'spectrum-csv',
    category: 'constant-shift',
    description: 'Loosen wavelength grid tolerance 10x (1e-3 -> 1e-2)',
    find: 'const WAVELENGTH_TOLERANCE = 1e-3;',
    replace: 'const WAVELENGTH_TOLERANCE = 1e-2;',
  },
  {
    id: 'M11',
    module: 'spectrum-csv',
    category: 'value-corruption',
    description: 'Corrupt mapped binIndex (+1 offset)',
    find: 'return { ...p, binIndex: bins[i].binIndex };',
    replace: 'return { ...p, binIndex: bins[i].binIndex + 1 };',
  },

  // rate-limiter.ts (7 mutants)
  {
    id: 'M12',
    module: 'rate-limiter',
    category: 'operator-flip',
    description: 'Replace Math.min cap with Math.max in token refill',
    find: 'b.tokens = Math.min(this.capacity,',
    replace: 'b.tokens = Math.max(this.capacity,',
  },
  {
    id: 'M13',
    module: 'rate-limiter',
    category: 'boundary',
    description: 'Change token pass threshold (>= 1 -> > 1)',
    find: 'if (b.tokens >= 1) {',
    replace: 'if (b.tokens > 1) {',
  },
  {
    id: 'M14',
    module: 'rate-limiter',
    category: 'state-update',
    description: 'Skip decrementing token count on allowed request',
    find: 'b.tokens -= 1;',
    replace: 'b.tokens -= 0;',
  },
  {
    id: 'M15',
    module: 'rate-limiter',
    category: 'rounding',
    description: 'Round Retry-After down instead of up (Math.ceil -> Math.floor)',
    find: 'return Math.ceil(((1 - b.tokens) / this.perMinute) * 60);',
    replace: 'return Math.floor(((1 - b.tokens) / this.perMinute) * 60);',
  },
  {
    id: 'M16',
    module: 'rate-limiter',
    category: 'constant-shift',
    description: 'Slow token refill rate 10x (60_000 -> 600_000)',
    find: '((t - b.updated) / 60_000) * this.perMinute);',
    replace: '((t - b.updated) / 600_000) * this.perMinute);',
  },
  {
    id: 'M17',
    module: 'rate-limiter',
    category: 'operator-flip',
    description: 'Invert sweep eviction condition (>= capacity -> < capacity)',
    find: 'if (b.tokens + ((t - b.updated) / 60_000) * this.perMinute >= this.capacity)',
    replace: 'if (b.tokens + ((t - b.updated) / 60_000) * this.perMinute < this.capacity)',
  },
  {
    id: 'M18',
    module: 'rate-limiter',
    category: 'guard-removal',
    description: 'Disable sweep bucket deletion',
    find: 'this.buckets.delete(k);',
    replace: 'void k;',
  },

  // export-format.ts (6 mutants)
  {
    id: 'M19',
    module: 'export-format',
    category: 'guard-removal',
    description: 'Disable CSV quoting of commas, quotes and newlines',
    find: 'return /[",\\r\\n]/.test(s) ? `"${s.replace(/"/g, \'""\')}"` : s;',
    replace: 'return s;',
  },
  {
    id: 'M20',
    module: 'export-format',
    category: 'escaping',
    description: 'Do not double embedded quotes inside quoted CSV cell',
    find: 's.replace(/"/g, \'""\')',
    replace: 's',
  },
  {
    id: 'M21',
    module: 'export-format',
    category: 'format',
    description: 'Use locale String(v) instead of UTC toISOString() for Date cells',
    find: 'v instanceof Date ? v.toISOString() : String(v)',
    replace: 'String(v)',
  },
  {
    id: 'M22',
    module: 'export-format',
    category: 'operator-flip',
    description: 'Invert calibration_report label in CSV export',
    find: "m.calibrationPassed ? 'passed' : 'not passed',",
    replace: "m.calibrationPassed ? 'not passed' : 'passed',",
  },
  {
    id: 'M23',
    module: 'export-format',
    category: 'provenance',
    description: 'Blank out modelSha256 in W3C PROV JSON export',
    find: 'modelSha256: r.provenance.modelArtifactSha256,',
    replace: "modelSha256: '',",
  },
  {
    id: 'M24',
    module: 'export-format',
    category: 'disclosure',
    description: 'Alter mandatory model-derived method label in CSV',
    find: "'model-derived (neural surrogate)'",
    replace: "'observed'",
  },
];

function runNodeTests(testFiles, cwd) {
  const started = Date.now();
  const res = spawnSync(process.execPath, ['--test', ...testFiles], {
    cwd,
    encoding: 'utf8',
    timeout: 30_000,
    env: {
      ...process.env,
      NODE_PATH: resolve(ROOT, 'services', 'node_modules'),
    },
  });
  return {
    passed: res.status === 0,
    status: res.status,
    durationMs: Date.now() - started,
  };
}

const workDir = mkdtempSync(join(tmpdir(), 'exo-mutation-'));
try {
  // Copy only the required compiled dist directories into tmpdir (never touch repo files).
  for (const mod of Object.values(TARGETS)) {
    const srcDir = resolve(ROOT, dirname(mod.distJs));
    const dstDir = resolve(workDir, dirname(mod.distJs));
    mkdirSync(dstDir, { recursive: true });
    cpSync(srcDir, dstDir, { recursive: true });
  }

  // 1. Baseline check: all target suites must pass before mutation.
  for (const [name, target] of Object.entries(TARGETS)) {
    const base = runNodeTests(target.tests, workDir);
    if (!base.passed) {
      console.error(`Baseline tests failed for ${name} (exit ${base.status}); aborting mutation run.`);
      process.exit(1);
    }
  }

  // 2. Run every mutant in isolation, restoring the original temp file after each run.
  const results = [];
  const startedAll = Date.now();

  for (const mutant of MUTANTS) {
    const target = TARGETS[mutant.module];
    const targetPath = resolve(workDir, target.distJs);
    const original = readFileSync(targetPath, 'utf8');
    if (!original.includes(mutant.find)) {
      throw new Error(`Mutant ${mutant.id}: target snippet not found in ${target.distJs}: ${mutant.find}`);
    }
    const mutated = original.replace(mutant.find, mutant.replace);
    if (mutated === original) {
      throw new Error(`Mutant ${mutant.id}: replacement produced identical file`);
    }
    writeFileSync(targetPath, mutated, 'utf8');
    const run = runNodeTests(target.tests, workDir);
    writeFileSync(targetPath, original, 'utf8');

    const outcome = run.passed ? 'SURVIVED' : 'KILLED';
    results.push({
      id: mutant.id,
      module: mutant.module,
      sourceFile: target.sourceTs,
      category: mutant.category,
      description: mutant.description,
      outcome,
      durationMs: run.durationMs,
    });
    console.log(`${outcome.padEnd(8)} ${mutant.id}  [${mutant.module}] ${mutant.description} (${run.durationMs} ms)`);
  }

  const totalDurationMs = Date.now() - startedAll;
  const killed = results.filter((r) => r.outcome === 'KILLED').length;
  const survived = results.filter((r) => r.outcome === 'SURVIVED').length;
  const scorePct = Number(((100 * killed) / results.length).toFixed(1));

  const byModule = {};
  for (const [mod, cfg] of Object.entries(TARGETS)) {
    const subset = results.filter((r) => r.module === mod);
    const modKilled = subset.filter((r) => r.outcome === 'KILLED').length;
    byModule[mod] = {
      sourceFile: cfg.sourceTs,
      total: subset.length,
      killed: modKilled,
      survived: subset.length - modKilled,
      scorePct: Number(((100 * modKilled) / subset.length).toFixed(1)),
    };
  }

  const payload = {
    generatedAtUtc: new Date().toISOString(),
    nodeVersion: process.version,
    platform: process.platform,
    totalMutants: results.length,
    equivalentMutants: 1,
    baselineKilledBeforeS7: 21,
    baselineBeforeS7Pct: 87.5,
    killed,
    survived,
    mutationScorePct: scorePct,
    totalDurationMs,
    byModule,
    mutants: results,
  };

  console.log(
    `\nMutation summary: ${killed}/${results.length} killed (${scorePct} %), ${survived} survived, ${totalDurationMs} ms`,
  );

  if (WRITE) {
    const evDir = resolve(ROOT, 'docs/testing/evidence');
    mkdirSync(evDir, { recursive: true });
    writeFileSync(join(evDir, 'mutation-results.json'), JSON.stringify(payload, null, 2) + '\n', 'utf8');

    const md = [
      '# Mutation Testing Results (`scripts/mutation-check.mjs`)',
      '',
      `Measured on ${payload.generatedAtUtc.slice(0, 10)} (${payload.nodeVersion}, ${payload.platform}) in an isolated temporary copy of compiled modules.`,
      '',
      `Overall mutation score: **${killed} / ${results.length} killed (${scorePct} %)**, ${survived} survived, total duration ${totalDurationMs} ms.`,
      '',
      '## Summary by module',
      '',
      '| Module | Source file | Total | Killed | Survived | Mutation score |',
      '|---|---|---:|---:|---:|---:|',
      ...Object.entries(byModule).map(
        ([m, s]) => `| \`${m}\` | \`${s.sourceFile}\` | ${s.total} | ${s.killed} | ${s.survived} | ${s.scorePct.toFixed(1)} % |`,
      ),
      '',
      '## Per-mutant log',
      '',
      '| ID | Module | Category | Mutation | Outcome | Duration (ms) |',
      '|---|---|---|---|---|---:|',
      ...results.map(
        (r) => `| ${r.id} | \`${r.module}\` | ${r.category} | ${r.description} | **${r.outcome}** | ${r.durationMs} |`,
      ),
      '',
    ].join('\n');
    writeFileSync(join(evDir, 'mutation-results.md'), md, 'utf8');
    console.log(`Wrote docs/testing/evidence/mutation-results.{json,md}`);
  }
} finally {
  rmSync(workDir, { recursive: true, force: true });
}

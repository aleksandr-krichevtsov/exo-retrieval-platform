#!/usr/bin/env node
// Availability of the public URL (BA NFR-5: >= 99 % per month from the pre-defense to the final defense), computed from the
// runs of the `uptime` workflow. One completed scheduled run is one check: success = the public checks passed; failure, time-out
// or start-up failure = they did not. A re-run does not replace the first attempt. Manual, cancelled, skipped and unfinished runs
// are not counted (their number is printed). GitHub may delay or skip scheduled runs, so the report also prints how many checks a
// 30-minute schedule would have given: availability is a share of the checks that ran, not of the clock time.
// A run made while the variable EXO_PUBLIC_URL was empty succeeds without checking anything: give --from a later date.
//
//   node scripts/uptime-report.mjs --from 2027-01-09 [--to 2027-02-01] [--repo owner/name] [--json]
// Dates are UTC, --to is inclusive. GITHUB_TOKEN is optional (without it GitHub allows 60 requests an hour; one request
// returns 100 runs). Zero dependencies: Node.js 22.

import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const TARGET_PCT = 99;
const SLOT_MS = 30 * 60_000;
const FAILED = ['failure', 'timed_out', 'startup_failure'];

export function parseArgs(argv, now = new Date()) {
  const o = { repo: 'aleksandr-krichevtsov/exo-retrieval-platform', to: now.toISOString().slice(0, 10), json: false };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--json') { o.json = true; continue; }
    const v = argv[++i];
    if (v === undefined) throw new Error(`${k} needs a value`);
    if (k === '--from') o.from = v;
    else if (k === '--to') o.to = v;
    else if (k === '--repo') o.repo = v;
    else throw new Error(`unknown argument ${k}`);
  }
  for (const d of [o.from, o.to]) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d ?? '') || Number.isNaN(Date.parse(d))) throw new Error('usage: uptime-report.mjs --from YYYY-MM-DD [--to YYYY-MM-DD]');
  }
  if (o.from > o.to) throw new Error('--from is after --to');
  return o;
}

async function getJson(url, env, fetchFn) {
  const headers = { accept: 'application/vnd.github+json', 'user-agent': 'exo-uptime-report' };
  if (env.GITHUB_TOKEN) headers.authorization = `Bearer ${env.GITHUB_TOKEN}`;
  const res = await fetchFn(url, { headers });
  if (!res.ok) throw new Error(`GitHub API answered ${res.status}${res.status === 403 || res.status === 429 ? ' (rate limit: set GITHUB_TOKEN or wait an hour)' : ''}`);
  return res.json();
}

/** The list shows the latest attempt of a run; a check is its first attempt, so a re-run run is looked up again. */
export async function firstAttempts(runs, o, env = process.env, fetchFn = fetch) {
  const out = [];
  for (const r of runs) {
    const rerun = r.run_attempt > 1 && r.event === 'schedule' && r.created_at.slice(0, 10) >= o.from;
    if (!rerun) { out.push(r); continue; }
    const first = await getJson(`https://api.github.com/repos/${o.repo}/actions/runs/${r.id}/attempts/1`, env, fetchFn);
    out.push({ ...r, status: first.status, conclusion: first.conclusion, html_url: first.html_url ?? r.html_url });
  }
  return out;
}

/** Reads the runs newest first and stops at the first page that reaches back before `from`. */
export async function fetchRuns(o, env = process.env, fetchFn = fetch) {
  const runs = [];
  for (let page = 1; ; page++) {
    const body = await getJson(`https://api.github.com/repos/${o.repo}/actions/workflows/uptime.yml/runs?per_page=100&page=${page}`, env, fetchFn);
    const batch = body.workflow_runs ?? [];
    runs.push(...batch);
    if (batch.length < 100 || batch.at(-1).created_at.slice(0, 10) < o.from) return runs;
  }
}

export function report(runs, o, now = new Date()) {
  const start = Date.parse(`${o.from}T00:00:00Z`);
  const end = Math.min(Date.parse(`${o.to}T00:00:00Z`) + 86_400_000, now.getTime());
  const inPeriod = runs.filter((r) => Date.parse(r.created_at) >= start && Date.parse(r.created_at) < end);
  const checks = inPeriod.filter((r) => r.event === 'schedule' && r.status === 'completed' && (r.conclusion === 'success' || FAILED.includes(r.conclusion)));
  const months = new Map();
  for (const r of checks) {
    const key = r.created_at.slice(0, 7);
    const m = months.get(key) ?? { month: key, checks: 0, failed: 0 };
    m.checks++;
    if (FAILED.includes(r.conclusion)) m.failed++;
    months.set(key, m);
  }
  const rows = [...months.values()].sort((a, b) => a.month.localeCompare(b.month)).map((m) => {
    const pct = (100 * (m.checks - m.failed)) / m.checks;
    return { ...m, availabilityPct: Math.floor(pct * 100) / 100, pass: pct >= TARGET_PCT };
  });
  return {
    from: o.from, to: o.to, targetPct: TARGET_PCT, checks: checks.length, scheduledSlots: Math.max(0, Math.floor((end - start) / SLOT_MS)),
    notCounted: inPeriod.length - checks.length,
    months: rows, failedRuns: checks.filter((r) => FAILED.includes(r.conclusion)).map((r) => ({ at: r.created_at, url: r.html_url })),
  };
}

export function text(r) {
  const lines = [`uptime ${r.from} .. ${r.to} (UTC): ${r.checks} checks ran; a 30-minute schedule has ${r.scheduledSlots} slots in this period`];
  if (!r.months.length) lines.push('no completed check in this period: nothing can be said about availability');
  for (const m of r.months) lines.push(`${m.month}: ${m.availabilityPct.toFixed(2)} % (${m.checks - m.failed} of ${m.checks}) — target >= ${r.targetPct} %: ${m.pass ? 'PASS' : 'FAIL'}`);
  if (r.notCounted) lines.push(`not counted: ${r.notCounted} manual, cancelled, skipped or unfinished run(s)`);
  for (const f of r.failedRuns) lines.push(`  failed ${f.at} ${f.url}`);
  return lines.join('\n');
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  const r = report(await firstAttempts(await fetchRuns(o), o), o);
  console.log(o.json ? JSON.stringify(r, null, 2) : text(r));
  process.exitCode = r.months.length && r.months.every((m) => m.pass) ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((e) => { console.error(`uptime-report: ${e.message}`); process.exitCode = 2; });
}

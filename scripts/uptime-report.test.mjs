// node --test scripts/uptime-report.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseArgs, fetchRuns, firstAttempts, report, text } from './uptime-report.mjs';

const run = (at, conclusion = 'success', status = 'completed', event = 'schedule') => ({
  created_at: at, conclusion, status, event, run_attempt: 1, id: 1, html_url: `https://example.org/${at}`,
});
const NOW = new Date('2027-03-01T00:00:00Z');

test('arguments: --from is required and must not be after --to', () => {
  assert.throws(() => parseArgs([], NOW), /usage/);
  assert.throws(() => parseArgs(['--from', '2027-02-02', '--to', '2027-02-01'], NOW), /after/);
  assert.equal(parseArgs(['--from', '2027-01-09'], NOW).to, '2027-03-01');
});

test('availability per month counts only completed checks inside the period', () => {
  const runs = [run('2027-01-08T23:59:00Z', 'failure'), run('2027-01-09T00:11:00Z'), run('2027-01-09T00:41:00Z', 'failure'),
    run('2027-01-09T01:11:00Z', 'cancelled'), run('2027-01-09T01:41:00Z', null, 'in_progress'), run('2027-02-01T23:41:00Z'), run('2027-02-02T00:11:00Z', 'failure')];
  const r = report(runs, { from: '2027-01-09', to: '2027-02-01' }, NOW);
  assert.equal(r.checks, 3);
  assert.equal(r.scheduledSlots, 24 * 48);
  assert.deepEqual(r.months.map((m) => [m.month, m.checks, m.failed, m.availabilityPct, m.pass]),
    [['2027-01', 2, 1, 50, false], ['2027-02', 1, 0, 100, true]]);
  assert.equal(r.failedRuns.length, 1);
});

test('the value is rounded down, so 98.999 % is not shown as 99 %', () => {
  const runs = Array.from({ length: 100_000 }, (_, i) => run('2027-01-10T00:00:00Z', i < 1001 ? 'failure' : 'success'));
  const [m] = report(runs, { from: '2027-01-09', to: '2027-01-31' }, NOW).months;
  assert.equal(m.availabilityPct, 98.99);
  assert.equal(m.pass, false);
});

test('no checks: the report says that nothing can be said', () => {
  assert.match(text(report([], { from: '2027-01-09', to: '2027-01-10' }, NOW)), /nothing can be said/);
});

test('pages are read until one reaches back before --from', async () => {
  const pages = [Array(100).fill(run('2027-01-20T00:00:00Z')), [...Array(99).fill(run('2027-01-10T00:00:00Z')), run('2027-01-01T00:00:00Z')], [run('2026-12-01T00:00:00Z')]];
  let calls = 0;
  const runs = await fetchRuns({ repo: 'o/r', from: '2027-01-09' }, {}, async () => ({ ok: true, json: async () => ({ workflow_runs: pages[calls++] }) }));
  assert.equal(calls, 2);
  assert.equal(runs.length, 200);
});

test('manual runs are not counted; a time-out and a start-up failure are failed checks', () => {
  const runs = [run('2027-01-10T00:11:00Z'), run('2027-01-10T00:41:00Z', 'timed_out'), run('2027-01-10T01:11:00Z', 'startup_failure'),
    run('2027-01-10T01:20:00Z', 'success', 'completed', 'workflow_dispatch'), run('2027-01-10T01:41:00Z', 'skipped')];
  const r = report(runs, { from: '2027-01-09', to: '2027-01-31' }, NOW);
  assert.deepEqual([r.checks, r.months[0].failed, r.notCounted, r.failedRuns.length], [3, 2, 2, 2]);
  assert.match(text(r), /not counted: 2 /);
});

test('a re-run does not hide a failed first attempt', async () => {
  const rerun = { ...run('2027-01-10T00:11:00Z'), id: 42, run_attempt: 2 };
  const urls = [];
  const out = await firstAttempts([rerun, run('2027-01-10T00:41:00Z')], { repo: 'o/r', from: '2027-01-09' }, {}, async (url) => {
    urls.push(url);
    return { ok: true, json: async () => ({ status: 'completed', conclusion: 'failure' }) };
  });
  assert.deepEqual(urls, ['https://api.github.com/repos/o/r/actions/runs/42/attempts/1']);
  assert.deepEqual(out.map((r) => r.conclusion), ['failure', 'success']);
});

// Tests of scripts/ux-summary.mjs. Every row below is invented for the tests; none of it is a result of the usability test.
//   node --test scripts/ux-summary.test.mjs
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { check, main, median, parseCsv, summarise, susScore, toMarkdown } from './ux-summary.mjs';

const T = 'participant,task,outcome,time_s,errors,ease,notes';
const S = 'participant,q1,q2,q3,q4,q5,q6,q7,q8,q9,q10';
const P = 'id,task,participants,severity,problem,decision,reason,change';
const load = (tasks = [], sus = [], problems = []) => ({
  tasks: parseCsv([T, ...tasks].join('\n'), 'tasks'), sus: parseCsv([S, ...sus].join('\n'), 'sus'), problems: parseCsv([P, ...problems].join('\n'), 'problems'),
});
const threeT1 = (last) => ['P1,T1a,success,100,0,,', 'P2,T1a,success,180,1,,', last];

test('SUS: best, worst and middle answers', () => {
  const row = (odd, even) => Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`q${i + 1}`, String(i % 2 === 0 ? odd : even)]));
  assert.equal(susScore(row(5, 1)), 100);
  assert.equal(susScore(row(1, 5)), 0);
  assert.equal(susScore(row(3, 3)), 50);
  assert.equal(susScore(row(4, 2)), 75);
});

test('median of an odd and an even number of values', () => {
  assert.equal(median([30, 10, 20]), 20);
  assert.equal(median([10, 20]), 15);
});

test('NFR-6: exactly 180 s is met, 181 s is not, and one person over the limit decides', () => {
  const ok = summarise(load(threeT1('P3,T1a,success,90,0,,')));
  assert.equal(ok.hypotheses['H-U1'], 'confirmed');
  const late = summarise(load(threeT1('P3,T1a,success,181,0,,')));
  assert.deepEqual(late.nfr6.map((r) => r.met), [true, true, false]);
  assert.equal(late.hypotheses['H-U1'], 'not confirmed');
});

test('NFR-6: a fast result with help does not count', () => {
  const s = summarise(load(threeT1('P3,T1a,help,60,0,,')));
  assert.equal(s.nfr6[2].met, false);
  assert.equal(s.hypotheses['H-U1'], 'not confirmed');
});

test('NFR-6: a wrong answer in T1b does not change it', () => {
  const s = summarise(load([...threeT1('P3,T1a,success,90,0,,'), 'P1,T1b,success,120,0,,', 'P2,T1b,success,200,0,,', 'P3,T1b,fail,,1,,named the 68% interval']));
  assert.equal(s.hypotheses['H-U1'], 'confirmed');
  assert.equal(s.perTask[2].success, 2);
});

test('two of three is enough for T2 to T4, one of three is not', () => {
  const s = summarise(load(['P1,T2,success,100,0,,', 'P2,T2,success,140,0,,', 'P3,T2,fail,,2,,', 'P1,T3,success,30,0,,', 'P2,T3,help,60,1,,', 'P3,T3,fail,,1,,']));
  assert.equal(s.hypotheses['H-U2'], 'confirmed');
  assert.equal(s.hypotheses['H-U3'], 'not confirmed');
  assert.deepEqual(s.perTask[3], { task: 'T2', tried: 3, success: 2, help: 0, fail: 1, errors: 2, watched: 3, ease: null, time: { median: 120, min: 100, max: 140 } });
});

test('fewer than three participants leave every hypothesis open', () => {
  const s = summarise(load(['P1,T1a,success,100,0,,'], ['P1,5,1,5,1,5,1,5,1,5,1']));
  assert.deepEqual([...new Set(Object.values(s.hypotheses))], ['open']);
});

test('light version: nobody watched, only T1a has a time, ease is averaged', () => {
  const data = load(['P1,T1a,success,97,,6,', 'P2,T1a,success,120,,5,', 'P3,T1a,success,175,,7,', 'P1,T2,success,,,4,', 'P2,T2,success,,,5,', 'P3,T2,fail,,,3,']);
  assert.deepEqual(check(data), []);
  const s = summarise(data);
  assert.deepEqual([s.perTask[1].errors, s.perTask[1].ease, s.perTask[3].time, s.perTask[3].ease], [null, 6, null, 4]);
  assert.deepEqual(s.hypotheses, { 'H-U1': 'confirmed', 'H-U2': 'confirmed', 'H-U3': 'open', 'H-U4': 'open', 'H-U5': 'open' });
  assert.match(toMarkdown(s), /\| T1a \| 3 \| 3 of 3 \(100 %\) \| 0 \| 0 \| not observed \| 6\.0 \| 2:00 \(1:37 to 2:55\) \|/);
});

test('SUS mean at the limit of 68', () => {
  const rows = (last) => ['P1,4,2,4,2,4,2,4,2,4,2', 'P2,4,2,4,2,4,2,4,2,4,2', last]; // 75, 75
  assert.equal(summarise(load([], rows('P3,3,3,4,3,3,3,4,3,3,3'))).susMean, 68.33333333333333); // 55
  assert.equal(summarise(load([], rows('P3,3,3,4,3,3,3,4,3,3,3'))).hypotheses['H-U5'], 'confirmed');
  assert.equal(summarise(load([], rows('P3,3,3,3,3,3,3,3,3,3,3'))).hypotheses['H-U5'], 'not confirmed'); // 50, mean 66.7
});

test('files saved by Excel: semicolons, byte order mark, CR LF, quotes', () => {
  const [r] = parseCsv(`\uFEFF${T.replaceAll(',', ';')};;\r\nP1;T1a;success;100;0;;"said ""why?""; went on";;\r\n`, 'tasks');
  assert.equal(r.notes, 'said "why?"; went on');
  assert.equal(r.errors, '0');
});

test('mistakes in the tables are named', () => {
  const bad = check(load(
    ['\u0420' + '1,T1a,success,100,0,,', 'P1,T9,ok,1:40,x,8,', 'P2,T1a,help,,0,,', 'P2,T1a,success,100,0,,', 'P3,T3,success,241,0,,', 'P3,T1a,success,100,0,,', 'P3,T1b,success,90,0,,', 'P3,T4,fail,300,1,,', 'P1,T3,success,,0,,'],
    ['P1,6,1,1,1,1,1,1,1,1,1', 'P1,1,1,1,1,1,1,1,1,1,1'], ['UP-01,T1a,P1 and P2,5,text,maybe,,', 'UP-01,T1,P1 P1,3,,fix,,'],
  )).join('\n');
  for (const part of ['row 1: participant must be a code P1 to P9 with a Latin P', 'row 2: task', 'row 2: outcome', 'row 2: time_s', 'row 2: errors', 'row 2: ease', 'row 3: outcome help needs time_s',
    'row 4: P2 T1a is there twice', '241 s is over the stop limit of 240 s', 'row 7: T1b is timed from the start of T1a', 'row 8: outcome fail has no time_s', 'row 9: outcome success needs time_s', 'q1 must be 1 to 5', 'P1 is there twice', 'severity must be',
    'decision must be', 'row 1: participants must be', 'row 2: participants must be', 'row 2: the id is empty or is there twice', 'problems.csv, data row 2: task', 'problem description must not be empty']) assert.ok(bad.includes(part), part);
  assert.throws(() => parseCsv('a,b\n1,2', 'tasks'), /header/);
  assert.throws(() => parseCsv(`${T}\nP1,T1a,success,100,0,,one, two`, 'tasks'), /8 cells instead of 7/);
  assert.throws(() => parseCsv(`${T}\nP1,T1a,success,100,0,,\uFFFD`, 'tasks'), /not UTF-8/);
  assert.equal(summarise(load(['P1,T1a,success,,0,,'])).nfr6[0].met, false);
});

test('problems: severity first, then the number of participants', () => {
  const s = summarise(load([], [], ['UP-01,T1a,P1,2,a,later,,', 'UP-02,general,P1,3,b,fix,,', 'UP-03,T2,P1 P3,3,c,fix,,']));
  assert.deepEqual(s.problems.map((p) => p.id), ['UP-03', 'UP-02', 'UP-01']);
});

test('command line: empty tables, a full summary, an error', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ux summary '));
  const write = (t, s, p) => { writeFileSync(join(dir, 'tasks.csv'), t); writeFileSync(join(dir, 'sus.csv'), s); writeFileSync(join(dir, 'problems.csv'), p); };
  const run = (...a) => { const out = []; return { code: main(['--dir', dir, ...a], (x) => out.push(x)), text: out.join('\n') }; };
  write(`${T}\n`, `${S}\n`, `${P}\n`);
  assert.deepEqual([run().code, run().text.includes('No data yet')], [0, true]);
  write([T, ...threeT1('P3,T1a,success,90,0,,')].join('\n'), `${S}\nP1,4,2,4,2,4,2,4,2,4,2\n`, `${P}\nUP-01,T1a,P1,3,a | b,fix,x,\n`);
  const full = run();
  assert.equal(full.code, 0);
  assert.match(full.text, /\| T1a \| 3 \| 3 of 3 \(100 %\) \| 0 \| 0 \| 1 \(3\) \| - \| 1:40 \(1:30 to 3:00\) \|/);
  assert.match(full.text, /\| P2 \| success \| 3:00 \| yes \|/);
  assert.match(full.text, /a \\\| b/);
  assert.equal(JSON.parse(run('--json').text).susMean, 75);
  write(`${T}\nP1,T1a,done,1,0,,\n`, `${S}\n`, `${P}\n`);
  assert.equal(run().code, 1);
});

test('the tables of the repository can be read', () => {
  const read = (n) => parseCsv(readFileSync(new URL(`../docs/ux/research/results/${n}.csv`, import.meta.url), 'utf8'), n);
  const data = { tasks: read('tasks'), sus: read('sus'), problems: read('problems') };
  assert.deepEqual(check(data), []);
  assert.equal(typeof toMarkdown(summarise(data)), 'string');
});

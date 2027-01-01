#!/usr/bin/env node
// Summary of the usability test (docs/ux/research): success rate, times, errors, SUS, BA NFR-6 and the hypotheses H-U1 to H-U5 of
// docs/ux/research/usability-test-plan.md. It reads tasks.csv, sus.csv and problems.csv, checks them and prints Markdown.
//
//   node scripts/ux-summary.mjs [--dir docs/ux/research/results] [--json]
// Exit code: 0 summary printed (also when there are no data yet), 1 the tables contain an error. Zero dependencies: Node.js 22.

import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const NFR6_SECONDS = 180;
export const MIN_PARTICIPANTS = 3;
export const SUS_AVERAGE = 68;
/** T1a = UC-1 until the result page is open (NFR-6); T1b = reading the values, timed from the same start. */
const TASKS = ['T0', 'T1a', 'T1b', 'T2', 'T3', 'T4'];
/** Stop limits of the plan, Section 4, in seconds: a longer attempt cannot be a success. */
export const STOP_AT = { T0: 180, T1a: 360, T1b: 420, T2: 360, T3: 240, T4: 420 };
const OUTCOMES = ['success', 'help', 'fail'];
const COLUMNS = {
  tasks: ['participant', 'task', 'outcome', 'time_s', 'errors', 'ease', 'notes'],
  sus: ['participant', ...Array.from({ length: 10 }, (_, i) => `q${i + 1}`)],
  problems: ['id', 'task', 'participants', 'severity', 'problem', 'decision', 'reason', 'change'],
};

/** CSV with quotes; comma or semicolon (Excel with Russian settings writes semicolons), decided by the header row. */
export function parseCsv(text, name) {
  const src = text.replace(/^\uFEFF/, '');
  if (src.includes('\uFFFD')) throw new Error(`${name}.csv is not UTF-8: in Excel use "CSV UTF-8" when saving`);
  const sep = src.split(/\r?\n/, 1)[0].includes(';') ? ';' : ',';
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === sep) { row.push(cell.trim()); cell = ''; }
    else if (c === '\n') { row.push(cell.trim()); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (quoted) throw new Error(`${name}.csv: a quote is not closed`);
  if (cell || row.length) { row.push(cell.trim()); rows.push(row); }
  const [header = [], ...body] = rows.filter((r) => r.some((x) => x !== ''));
  // Excel can add empty columns at the end of every row.
  for (const r of [header, ...body]) while (r.length > COLUMNS[name].length && r.at(-1) === '') r.pop();
  if (header.join() !== COLUMNS[name].join()) throw new Error(`${name}.csv: the header must be ${COLUMNS[name].join(',')}`);
  return body.map((r, i) => {
    if (r.length !== header.length) throw new Error(`${name}.csv, data row ${i + 1}: ${r.length} cells instead of ${header.length} (text with a separator needs quotes)`);
    return Object.fromEntries(header.map((h, k) => [h, r[k]]));
  });
}

const whole = (value, min, max) => /^\d+$/.test(value) && Number(value) >= min && Number(value) <= max;
const isCode = (value) => /^P[1-9]$/.test(value);
const CODE = 'a code P1 to P9 with a Latin P'; // a Cyrillic letter looks the same

/** Every mistake in the tables, in words; an empty list means that they can be counted. */
export function check({ tasks, sus, problems }) {
  const errors = [];
  const seen = new Set();
  tasks.forEach((r, i) => {
    const at = `tasks.csv, data row ${i + 1}`;
    if (!isCode(r.participant)) errors.push(`${at}: participant must be ${CODE}`);
    if (!TASKS.includes(r.task)) errors.push(`${at}: task must be one of ${TASKS.join(', ')}`);
    if (!OUTCOMES.includes(r.outcome)) errors.push(`${at}: outcome must be one of ${OUTCOMES.join(', ')}`);
    if (r.time_s !== '' && !whole(r.time_s, 1, 3600)) errors.push(`${at}: time_s must be whole seconds`);
    if (r.errors !== '' && !whole(r.errors, 0, 99)) errors.push(`${at}: errors must be a number: 0 if there were none, empty if nobody watched`);
    if (r.ease !== '' && !whole(r.ease, 1, 7)) errors.push(`${at}: ease must be 1 to 7 or empty`);
    if (['T0', 'T1a', 'T3', 'T4'].includes(r.task) && r.outcome !== 'fail' && r.time_s === '') errors.push(`${at}: outcome ${r.outcome} needs time_s`);
    if (r.outcome === 'fail' && r.time_s !== '') errors.push(`${at}: outcome fail has no time_s; write when it was stopped in notes`);
    if (r.outcome !== 'fail' && Number(r.time_s) > STOP_AT[r.task]) errors.push(`${at}: ${r.time_s} s is over the stop limit of ${STOP_AT[r.task]} s, so the outcome is fail`);
    if (r.task === 'T1b' && r.time_s !== '') {
      const page = tasks.find((x) => x.participant === r.participant && x.task === 'T1a');
      if (page && page.time_s !== '' && Number(r.time_s) < Number(page.time_s)) errors.push(`${at}: T1b is timed from the start of T1a, so it cannot be shorter than T1a`);
    }
    const key = `${r.participant} ${r.task}`;
    if (seen.has(key)) errors.push(`${at}: ${key} is there twice`);
    seen.add(key);
  });
  const answered = new Set();
  sus.forEach((r, i) => {
    const at = `sus.csv, data row ${i + 1}`;
    if (!isCode(r.participant)) errors.push(`${at}: participant must be ${CODE}`);
    if (answered.has(r.participant)) errors.push(`${at}: ${r.participant} is there twice`);
    answered.add(r.participant);
    for (let q = 1; q <= 10; q++) if (!whole(r[`q${q}`], 1, 5)) errors.push(`${at}: q${q} must be 1 to 5`);
  });
  const ids = new Set();
  problems.forEach((r, i) => {
    const at = `problems.csv, data row ${i + 1}`;
    if (r.id === '' || ids.has(r.id)) errors.push(`${at}: the id is empty or is there twice`);
    ids.add(r.id);
    if (r.task !== 'general' && !TASKS.includes(r.task)) errors.push(`${at}: task must be general or one of ${TASKS.join(', ')}`);
    if (!whole(r.severity, 0, 4)) errors.push(`${at}: severity must be 0 to 4`);
    if (r.problem === '') errors.push(`${at}: problem description must not be empty`);
    if (!['fix', 'later', 'no'].includes(r.decision)) errors.push(`${at}: decision must be fix, later or no`);
    const codes = r.participants.split(/\s+/);
    if (!codes.every(isCode) || new Set(codes).size !== codes.length) errors.push(`${at}: participants must be different codes with spaces between them`);
  });
  return errors;
}

/** Brooke (1996): odd items answer - 1, even items 5 - answer, the sum times 2.5. */
export const susScore = (r) =>
  2.5 * Array.from({ length: 10 }, (_, i) => (i % 2 === 0 ? Number(r[`q${i + 1}`]) - 1 : 5 - Number(r[`q${i + 1}`]))).reduce((a, b) => a + b, 0);

export function median(values) {
  const v = [...values].sort((a, b) => a - b);
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}
const mean = (v) => v.reduce((a, b) => a + b, 0) / v.length;

export function summarise({ tasks, sus, problems }) {
  const participants = [...new Set([...tasks, ...sus].map((r) => r.participant))].sort();
  const perTask = TASKS.map((task) => {
    const rows = tasks.filter((r) => r.task === task);
    const good = rows.filter((r) => r.outcome === 'success');
    const times = good.filter((r) => r.time_s !== '').map((r) => Number(r.time_s));
    const watched = rows.filter((r) => r.errors !== '');
    const ease = rows.filter((r) => r.ease !== '').map((r) => Number(r.ease));
    return {
      task, tried: rows.length, success: good.length, help: rows.filter((r) => r.outcome === 'help').length, fail: rows.filter((r) => r.outcome === 'fail').length,
      errors: watched.length ? watched.reduce((a, r) => a + Number(r.errors), 0) : null, watched: watched.length, // null: nobody watched
      ease: ease.length ? mean(ease) : null,
      time: times.length ? { median: median(times), min: Math.min(...times), max: Math.max(...times) } : null,
    };
  });
  const nfr6 = tasks.filter((r) => r.task === 'T1a').map((r) => ({
    participant: r.participant, outcome: r.outcome, time: r.time_s === '' ? null : Number(r.time_s),
    met: r.outcome === 'success' && r.time_s !== '' && Number(r.time_s) <= NFR6_SECONDS,
  }));
  const scores = sus.map((r) => ({ participant: r.participant, score: susScore(r) }));
  const susMean = scores.length ? mean(scores.map((s) => s.score)) : null;
  // A hypothesis is judged only when at least three participants tried it; before that it is open.
  const judge = (n, ok) => (n < MIN_PARTICIPANTS ? 'open' : ok ? 'confirmed' : 'not confirmed');
  const twoOfThree = (task) => {
    const t = perTask.find((x) => x.task === task);
    return judge(t.tried, t.success * 3 >= t.tried * 2);
  };
  return {
    participants, perTask, nfr6,
    // Who did another part of Task 1 but has no T1a row: the attempt was interrupted (light-version.md).
    notCounted: participants.filter((p) => tasks.some((r) => r.participant === p && r.task === 'T1b') && !nfr6.some((r) => r.participant === p)),
    scores, susMean,
    hypotheses: {
      'H-U1': judge(nfr6.length, nfr6.every((r) => r.met)), 'H-U2': twoOfThree('T2'), 'H-U3': twoOfThree('T3'), 'H-U4': twoOfThree('T4'),
      'H-U5': judge(scores.length, susMean >= SUS_AVERAGE),
    },
    problems: [...problems].sort((a, b) => Number(b.severity) - Number(a.severity) || b.participants.split(/\s+/).length - a.participants.split(/\s+/).length),
  };
}

const clock = (s) => (s === null ? '-' : `${Math.floor(Math.round(s) / 60)}:${String(Math.round(s) % 60).padStart(2, '0')}`);

export function toMarkdown(s) {
  if (s.participants.length === 0 && s.problems.length === 0) return 'No data yet: tasks.csv and sus.csv have no rows.\n';
  const cell = (t) => t.replace(/\|/g, '\\|').replace(/\s+/g, ' ');
  const lines = [
    `Participants: ${s.participants.join(', ') || 'none'}`, '',
    '| Task | Counted | Without help | With help | Failed | Errors seen (attempts watched) | Ease 1 to 7, mean | Time of the successes: median (min to max) |', '|---|---|---|---|---|---|---|---|',
    ...s.perTask.map((t) => `| ${t.task} | ${t.tried} | ${t.success}${t.tried ? ` of ${t.tried} (${Math.round((100 * t.success) / t.tried)} %)` : ''} | ${t.help} | ${t.fail} | ${t.errors === null ? 'not observed' : `${t.errors} (${t.watched})`} | ${t.ease === null ? '-' : t.ease.toFixed(1)} | ${t.time ? `${clock(t.time.median)} (${clock(t.time.min)} to ${clock(t.time.max)})` : '-'} |`), '',
    '| NFR-6: UC-1 in at most 3:00 without help | Outcome of T1a | Result page | Met |', '|---|---|---|---|',
    ...s.nfr6.map((r) => `| ${r.participant} | ${r.outcome} | ${clock(r.time)} | ${r.met ? 'yes' : 'no'} |`), '',
    ...(s.notCounted.length ? [`Attempts at T1a that do not count (no row, reason in findings.md): ${s.notCounted.join(', ')}`, ''] : []),
    `SUS: ${s.scores.map((x) => `${x.participant} ${x.score}`).join(', ') || 'no answers'}${s.susMean === null ? '' : `; mean ${s.susMean.toFixed(1)} (average of 500 products: ${SUS_AVERAGE})`}`, '',
    '| Hypothesis | Result |', '|---|---|', ...Object.entries(s.hypotheses).map(([k, v]) => `| ${k} | ${v} |`), '',
  ];
  if (s.problems.length) {
    lines.push('| Problem | Task | Participants | Severity | Decision | What happened |', '|---|---|---|---|---|---|',
      ...s.problems.map((p) => `| ${p.id} | ${p.task} | ${p.participants} | ${p.severity} | ${p.decision} | ${cell(p.problem)} |`), '');
  }
  return lines.join('\n');
}

export function main(argv, log = console.log) {
  let dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'docs', 'ux', 'research', 'results');
  let json = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--json') json = true;
    else if (argv[i] === '--dir' && argv[i + 1]) dir = argv[++i];
    else { log('usage: node scripts/ux-summary.mjs [--dir <folder>] [--json]'); return 1; }
  }
  let data;
  try {
    data = Object.fromEntries(Object.keys(COLUMNS).map((n) => [n, parseCsv(readFileSync(join(dir, `${n}.csv`), 'utf8'), n)]));
  } catch (e) { log(e.message); return 1; }
  const errors = check(data);
  if (errors.length) { log(errors.join('\n')); return 1; }
  const s = summarise(data);
  log(json ? JSON.stringify(s, null, 2) : toMarkdown(s));
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) process.exitCode = main(process.argv.slice(2));

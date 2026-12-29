#!/usr/bin/env node
// Task times of the light usability test (docs/ux/research/light-version.md) from the request log of the gateway. A session starts with a
// successful sign-in and lasts until the next one; the log holds no user, so participants must not work at the same time. It prints
// the time from the sign-in to the first result page after a retrieval was started, i.e. BA use case UC-1 (NFR-6), plus any later
// unseen results from additional jobs or multi-file batches. If a result opens after another sign-in while a started job or batch has
// not yet closed (and before another job or batch is started), it is attached to the earlier sign-in and marked with *.
//
//   bash infra/scripts/ux-times.sh [hours]        reads the log of the deployed platform and pipes it to this script
//   node scripts/ux-times.mjs < log.json          input: JSON array of {time, method, path, status}
// Zero dependencies: Node.js 22. No name, e-mail, IP address or password is in the input.

import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const RESULT_PAGE = /^\/api\/registry\/results\/([0-9a-f-]{36})$/;
const isWaiting = (s) => Boolean(s && (s.waitingJobs > 0 || s.batchOpen));

export function sessions(rows) {
  const log = rows
    .map((r) => ({ at: Date.parse(r.time), method: r.method, path: String(r.path ?? '').split('?')[0], status: Number(r.status) }))
    .filter((r) => Number.isFinite(r.at) && Number.isFinite(r.status) && r.status >= 100)
    .sort((a, b) => a.at - b.at);
  const out = [];
  let failedSignIns = 0;
  let s = null;
  let pending = null;
  const seen = new Set();
  for (const r of log) {
    const post = r.method === 'POST';
    if (post && r.path === '/api/identity/auth/login') {
      if (r.status !== 200) { failedSignIns++; continue; }
      s = { signIn: r.at, failedSignIns, uploads: 0, rejectedUploads: 0, results: [], waitingJobs: 0, batchOpen: false };
      failedSignIns = 0;
      out.push(s);
    } else if (!s) continue;
    else if (post && r.path === '/api/retrieval/spectra') {
      // 409 Conflict means the user re-uploaded a spectrum already stored; the web client transparently reuses it.
      if (r.status >= 200 && r.status < 300) s.uploads++;
      else if (r.status >= 400 && r.status !== 409) s.rejectedUploads++;
    } else if (post && r.path === '/api/retrieval/jobs' && r.status >= 200 && r.status < 300) {
      s.waitingJobs++;
      pending = s;
    } else if (post && r.path === '/api/retrieval/batches' && r.status >= 200 && r.status < 300) {
      s.batchOpen = true;
      pending = s;
    } else if (r.method === 'GET' && r.status >= 200 && r.status < 400) {
      const target = isWaiting(s) ? s : isWaiting(pending) ? pending : null;
      if (!target) continue;
      const id = RESULT_PAGE.exec(r.path)?.[1];
      if (id && !seen.has(id)) {
        const entry = { id, seconds: Math.ceil((r.at - target.signIn) / 1000) }; // rounded up: 180.2 s is not "within 180 s"
        if (target !== s) entry.afterReLogin = true;
        target.results.push(entry);
        seen.add(id);
        if (target.waitingJobs > 0) target.waitingJobs--;
        if (pending === target && !isWaiting(target)) pending = null;
      }
    }
  }
  return out;
}

const clock = (sec) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
const mark = (x) => (x.afterReLogin ? '*' : '');
export function toText(list) {
  if (!list.length) return 'No sign-in found. The log of the last minutes may not have arrived yet: try again in 10 minutes.';
  const hasReLogin = list.some((s) => s.results.some((x) => x.afterReLogin));
  const pad = (text, width) => (text.length >= width ? `${text}  ` : text.padEnd(width));
  const lines = [
    'Sign-in (UTC)        First result  Seconds  Result ID  Later results (ID, time)        Failed sign-ins before  Uploads rejected by the server',
    ...list.map((s) => {
      const [first, ...later] = s.results;
      return [
        new Date(s.signIn).toISOString().slice(0, 19).replace('T', ' ').padEnd(21),
        (first ? `${clock(first.seconds)}${mark(first)}` : 'none').padEnd(14),
        String(first?.seconds ?? '-').padEnd(9),
        (first?.id.slice(0, 8) ?? '-').padEnd(11),
        pad(later.map((x) => `${x.id.slice(0, 8)} ${clock(x.seconds)}${mark(x)}`).join(', ') || '-', 32),
        String(s.failedSignIns).padEnd(24),
        s.rejectedUploads,
      ].join('');
    }),
  ];
  if (hasReLogin) lines.push('* Opened after a later sign-in; time is from the earlier sign-in. Verify the Result ID in the account.');
  return lines.join('\n');
}

export async function main(input, log = console.log) {
  let text = '';
  for await (const chunk of input) text += chunk;
  let rows;
  try { rows = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { rows = null; }
  if (!Array.isArray(rows)) { log('The input is not a JSON array: the log query failed, see the message above.'); return 1; }
  log(toText(sessions(rows)));
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) process.exitCode = await main(process.stdin);

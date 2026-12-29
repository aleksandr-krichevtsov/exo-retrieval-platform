// Tests of scripts/ux-times.mjs with an invented log.   node --test scripts/ux-times.test.mjs
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { main, sessions, toText } from './ux-times.mjs';

const A = '8ca8a97d-526d-4da9-a5f4-c0530ea29ba0', B = '11111111-2222-4333-8444-555555555555';
const at = (s, method, path, status = 200) => ({ time: new Date(Date.UTC(2026, 11, 26, 10, 0, 0) + s * 1000).toISOString(), method, path, status });
const login = (s, status = 200) => at(s, 'POST', '/api/identity/auth/login', status);
const run = (s, id) => [at(s, 'POST', '/api/retrieval/spectra', 201), at(s + 0.1, 'POST', '/api/retrieval/jobs', 201), at(s + 1.5, 'GET', '/api/registry/results?order=newest&limit=20'), at(s + 1.6, 'GET', `/api/registry/results/${id}`)];

test('time from the sign-in to the first result page, in any order of the rows', () => {
  const [s] = sessions([login(0), ...run(95, A), ...run(200, B)].reverse());
  assert.deepEqual(s.results, [{ id: A, seconds: 97 }, { id: B, seconds: 202 }]);
});

test('the time is rounded up, so 180.2 s is not within 180 s', () => {
  const rows = [login(0), at(170, 'POST', '/api/retrieval/jobs', 201), at(180.2, 'GET', `/api/registry/results/${A}`)];
  assert.equal(sessions(rows)[0].results[0].seconds, 181);
});

test('a result opened from the list without a new retrieval is not counted', () => {
  assert.deepEqual(sessions([login(0), at(5, 'GET', `/api/registry/results/${A}`)])[0].results, []);
});

test('a retrieval started as a batch counts too', () => {
  const rows = [login(0), at(40, 'POST', '/api/retrieval/batches', 201), at(70, 'GET', `/api/registry/results/${A}`)];
  assert.equal(sessions(rows)[0].results[0].seconds, 70);
});

test('two participants, failed sign-ins and rejected uploads', () => {
  const list = sessions([login(0), ...run(60, A), login(500, 401), login(510), at(520, 'POST', '/api/retrieval/spectra', 422), ...run(600, B)]);
  assert.deepEqual(list.map((s) => [s.failedSignIns, s.rejectedUploads, s.results[0].seconds]), [[0, 0, 62], [1, 1, 92]]);
  const text = toText(list);
  assert.match(text, /1:32 {10}92 {7}11111111/);
  assert.doesNotMatch(text, /after a later sign-in/);
});

test('re-login before opening the result keeps the time from the first sign-in and marks it', () => {
  const rows = [
    login(0),
    at(115, 'POST', '/api/retrieval/spectra', 201),
    at(115.1, 'POST', '/api/retrieval/jobs', 201),
    login(146),
    at(150.7, 'GET', `/api/registry/results/${A}`),
    ...run(500, B),
  ];
  const list = sessions(rows);
  assert.deepEqual(list[0].results, [{ id: A, seconds: 151, afterReLogin: true }]);
  assert.deepEqual(list[1].results, [{ id: B, seconds: 356 }]);
  const text = toText(list);
  assert.match(text, /2:31\* {9}151 {6}8ca8a97d/);
  assert.match(text, /5:56 {10}356 {6}11111111/);
  assert.match(text, /\* Opened after a later sign-in/);
});

test('new job after a sign-in replaces an unmatched earlier job instead of mixing participants', () => {
  const rows = [
    login(0),
    at(10, 'POST', '/api/retrieval/jobs', 201),
    login(300),
    ...run(310, B),
  ];
  const list = sessions(rows);
  assert.deepEqual(list[0].results, []);
  assert.deepEqual(list[1].results, [{ id: B, seconds: 12 }]);
});

test('multiple re-logins, starred later result, 304 and duplicate result IDs', () => {
  const rows = [
    login(0),
    ...run(20, A),
    at(50, 'POST', '/api/retrieval/jobs', 201),
    login(60),
    at(65, 'GET', `/api/registry/results/${A}`, 304), // already recorded: ignored
    login(70),
    at(80, 'GET', `/api/registry/results/${B}`, 304),
  ];
  const list = sessions(rows);
  assert.deepEqual(list[0].results, [{ id: A, seconds: 22 }, { id: B, seconds: 80, afterReLogin: true }]);
  assert.deepEqual(list[1].results, []);
  assert.deepEqual(list[2].results, []);
  const text = toText(list);
  assert.match(text, /11111111 1:20\*/);
  assert.match(text, /\* Opened after a later sign-in/);
});

test('already-recorded result ID cannot satisfy a new job after re-login, and malformed status is ignored', () => {
  const rows = [
    login(0),
    ...run(10, A),
    login(100),
    at(110, 'POST', '/api/retrieval/jobs', null),
    at(115, 'POST', '/api/retrieval/jobs', 201),
    at(120, 'GET', `/api/registry/results/${A}`, 304),
    at(125, 'GET', `/api/registry/results/${B}`, null),
    at(130, 'GET', `/api/registry/results/${B}`, 200),
  ];
  const list = sessions(rows);
  assert.deepEqual(list[1].results, [{ id: B, seconds: 30 }]);
});

test('long Later results column stays separated from Failed sign-ins before', () => {
  const C = '22222222-3333-4444-5555-666666666666';
  const D = '33333333-4444-5555-6666-777777777777';
  const rows = [
    login(0),
    at(10, 'POST', '/api/retrieval/jobs', 201), at(20, 'GET', `/api/registry/results/${A}`),
    at(790, 'POST', '/api/retrieval/jobs', 201), at(802, 'GET', `/api/registry/results/${B}`),
    at(830, 'POST', '/api/retrieval/jobs', 201), at(845, 'GET', `/api/registry/results/${C}`),
    at(850, 'POST', '/api/retrieval/jobs', 201), at(855, 'GET', `/api/registry/results/${D}`),
  ];
  const line = toText(sessions(rows)).split('\n')[1];
  assert.match(line, /11111111 13:22, 22222222 14:05, 33333333 14:15  0 /);
});

test('a multi-file batch records all opened results (so planet_a is kept even if opened second)', () => {
  const rows = [
    login(0),
    at(20, 'POST', '/api/retrieval/spectra', 201),
    at(21, 'POST', '/api/retrieval/spectra', 201),
    at(22, 'POST', '/api/retrieval/batches', 201),
    at(45, 'GET', `/api/registry/results/${B}`),
    at(70, 'GET', `/api/registry/results/${A}`),
  ];
  assert.deepEqual(sessions(rows)[0].results, [{ id: B, seconds: 45 }, { id: A, seconds: 70 }]);
});

test('two jobs started before opening results both keep their result times', () => {
  const rows = [
    login(0),
    at(10, 'POST', '/api/retrieval/jobs', 201),
    at(20, 'POST', '/api/retrieval/jobs', 201),
    at(35, 'GET', `/api/registry/results/${B}`),
    at(50, 'GET', `/api/registry/results/${A}`),
  ];
  assert.deepEqual(sessions(rows)[0].results, [{ id: B, seconds: 35 }, { id: A, seconds: 50 }]);
});

test('409 duplicate upload reuse and malformed status rows do not inflate failure counters', () => {
  const rows = [
    login(0, null),
    login(5),
    at(10, 'POST', '/api/retrieval/spectra', 201),
    at(15, 'POST', '/api/retrieval/spectra', 409),
    at(20, 'POST', '/api/retrieval/spectra', null),
    at(25, 'POST', '/api/retrieval/spectra', 422),
  ];
  const [s] = sessions(rows);
  assert.deepEqual([s.failedSignIns, s.uploads, s.rejectedUploads], [0, 1, 1]);
});

test('no data and a failed query are said in words', async () => {
  const out = [];
  assert.equal(await main(Readable.from(['[]']), (x) => out.push(x)), 0);
  assert.equal(await main(Readable.from(['ERROR: not logged in']), (x) => out.push(x)), 1);
  assert.match(out[0], /No sign-in found/);
  assert.match(out[1], /not a JSON array/);
});

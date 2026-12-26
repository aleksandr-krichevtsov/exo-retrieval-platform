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
  assert.match(toText(list), /1:32 {10}92 {7}11111111/);
});

test('no data and a failed query are said in words', async () => {
  const out = [];
  assert.equal(await main(Readable.from(['[]']), (x) => out.push(x)), 0);
  assert.equal(await main(Readable.from(['ERROR: not logged in']), (x) => out.push(x)), 1);
  assert.match(out[0], /No sign-in found/);
  assert.match(out[1], /not a JSON array/);
});

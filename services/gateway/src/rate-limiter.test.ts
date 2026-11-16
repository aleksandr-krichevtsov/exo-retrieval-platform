import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RateLimiter } from './rate-limiter';

test('allows a burst up to the capacity, then asks to wait', () => {
  let now = 0;
  const rl = new RateLimiter(60, 3, () => now);
  assert.deepEqual([rl.take('a'), rl.take('a'), rl.take('a')], [0, 0, 0]);
  assert.equal(rl.take('a'), 1);
  now += 1000; // one second refills one token at 60 per minute
  assert.equal(rl.take('a'), 0);
});

test('clients have separate buckets', () => {
  const rl = new RateLimiter(60, 1, () => 0);
  assert.equal(rl.take('a'), 0);
  assert.equal(rl.take('b'), 0);
  assert.ok(rl.take('a') > 0);
});

test('sweep removes buckets that are full again', () => {
  let now = 0;
  const rl = new RateLimiter(60, 2, () => now);
  rl.take('a');
  now += 5000;
  rl.sweep();
  assert.equal(rl.size, 0);
});

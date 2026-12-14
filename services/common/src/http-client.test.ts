import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CircuitBreaker } from './http-client';
import { correlationIdFrom } from './context';

test('circuit opens after the threshold and half-opens after the pause', () => {
  let now = 0;
  const cb = new CircuitBreaker(3, 1000, () => now);
  cb.failure();
  cb.failure();
  assert.equal(cb.canCall(), true);
  cb.failure();
  assert.equal(cb.state, 'open');
  assert.equal(cb.canCall(), false);
  now = 1000;
  assert.equal(cb.state, 'half-open');
  assert.equal(cb.canCall(), true);
  cb.success();
  assert.equal(cb.state, 'closed');
});

test('a valid incoming correlation ID is kept, anything else is replaced', () => {
  const id = '3f2a9c1e-5b7d-4e8a-9c21-7d4e5f6a8b90';
  assert.equal(correlationIdFrom(id), id);
  assert.notEqual(correlationIdFrom('drop table'), 'drop table');
  assert.match(correlationIdFrom(undefined), /^[0-9a-f-]{36}$/);
});

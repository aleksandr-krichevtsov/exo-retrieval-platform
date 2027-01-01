import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { FILES, differences } from './check-pipeline-diagram.mjs';

/* The check runs on the real files; each test changes one of them in memory and expects exactly that difference. */

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const real = (name) => readFileSync(join(ROOT, FILES[name]), 'utf8').replaceAll('\r\n', '\n');
const changed = (file, from, to) => {
  assert.ok(from instanceof RegExp ? from.test(real(file)) : real(file).includes(from), `${from} not in ${file}`);
  return differences((name) => (name === file ? real(name).replace(from, to) : real(name)));
};

test('the committed diagram matches the workflow files', () => assert.deepEqual(differences(real), []));

test('a new job, a removed job and a changed order are found', () => {
  const added = changed('ci', /^  images:$/m, '  lint-docs:\n    runs-on: ubuntu-24.04\n  images:');
  assert.ok(added.includes('job lint-docs of ci.yml is not in the diagram'));
  assert.ok(added.includes('images does not wait for lint-docs'));
  assert.ok(added.includes('"all ten jobs passed" in the diagram, 11 jobs in ci.yml'));
  const unusual = changed('ci', /^  images:$/m, '  Lint_docs: # comment\n    runs-on: ubuntu-24.04\n  images:');
  assert.ok(unusual.includes('job Lint_docs of ci.yml is not in the diagram'));
  assert.ok(changed('ci', /^  db-cloud:$/m, '  db-azure:').some((d) => d.startsWith('the diagram shows db-cloud')));
  const order = changed('ci', 'needs: [node, python]', 'needs: [node]');
  assert.deepEqual(order, ['the diagram shows python -> integration, but integration does not wait for it']);
});

test('a changed coverage gate or number of images is found', () => {
  assert.match(changed('ci', /coverage\.mjs --min-lines \d+/, 'coverage.mjs --min-lines 99')[0], /gate of node: 99 %/);
  assert.match(changed('ml', /fail_under = \d+/, 'fail_under = 50')[0], /gate of ml: 50 %/);
  assert.match(changed('images', ' migrate;', ' migrate extra;')[0], /^images: 12 in build-images\.sh, 11 /);
});

test('a picture that was not drawn again after a change of the source is found', () => {
  assert.match(changed('dot', 'npm audit"', 'npm audit, licences"')[0], /pipeline\.svg is older than pipeline\.dot/);
  const arrow = changed('dot', 'ver -> ok', 'apps -> ok');
  assert.equal(arrow.length, 2);
  assert.match(arrow[0], /the arrow apps -> ok is missing/);
  assert.match(arrow[1], /still shows the arrow ver -> ok/);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PACKAGES, verifyPackagesMatchWorkspaces } from './coverage.mjs';

const servicesRoot = fileURLToPath(new URL('..', import.meta.url));

test('PACKAGES in services/scripts/coverage.mjs matches services/package.json workspaces', () => {
  const res = verifyPackagesMatchWorkspaces(servicesRoot, PACKAGES);
  assert.equal(res.ok, true, `mismatch: missing=${res.missingFromPackages} extra=${res.extraInPackages}`);
  assert.deepEqual([...res.packages].sort(), [...res.workspaces].sort());
});

test('verifyPackagesMatchWorkspaces detects a new npm workspace omitted from PACKAGES', () => {
  const dir = mkdtempSync(join(tmpdir(), 'exo-cov-ws-'));
  try {
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ workspaces: [...PACKAGES, 'billing'] }));
    const res = verifyPackagesMatchWorkspaces(dir, PACKAGES);
    assert.equal(res.ok, false);
    assert.deepEqual(res.missingFromPackages, ['billing']);
    assert.deepEqual(res.extraInPackages, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('verifyPackagesMatchWorkspaces detects a stale entry in PACKAGES absent from workspaces', () => {
  const dir = mkdtempSync(join(tmpdir(), 'exo-cov-ws-'));
  try {
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ workspaces: PACKAGES.slice(0, -1) }));
    const res = verifyPackagesMatchWorkspaces(dir, PACKAGES);
    assert.equal(res.ok, false);
    assert.deepEqual(res.missingFromPackages, []);
    assert.deepEqual(res.extraInPackages, [PACKAGES.at(-1)]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

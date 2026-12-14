import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSpectrumCsv, SpectrumFormatError } from './spectrum-csv';

const grid = [0, 1, 2].map((i) => ({ binIndex: i, wavelengthUm: 1 + i * 0.9 }));
const ok = 'wavelength_um,depth,depth_err\n1.0,0.0101,0.00005\n1.9,0.0102,0.00005\n2.8,0.0100,0.00005\n';

test('accepts a valid file and maps rows to bins', () => {
  const pts = parseSpectrumCsv(ok, grid);
  assert.equal(pts.length, 3);
  assert.deepEqual(
    pts.map((p) => p.binIndex),
    [0, 1, 2],
  );
});

test('accepts columns in another order and rows in any order', () => {
  const text = 'depth_err,depth,wavelength_um\n0.00005,0.0100,2.8\n0.00005,0.0101,1.0\n0.00005,0.0102,1.9\n';
  assert.deepEqual(
    parseSpectrumCsv(text, grid).map((p) => p.depth),
    [0.0101, 0.0102, 0.01],
  );
});

const rejects = (text: string, pattern: RegExp) =>
  assert.throws(
    () => parseSpectrumCsv(text, grid),
    (e: Error) => e instanceof SpectrumFormatError && pattern.test(e.message),
  );

test('rejects an empty file', () => rejects('  \n', /empty/));
test('names a missing column', () => rejects('wavelength_um,depth\n1,0.01\n', /depth_err is missing/));
test('reports the wrong number of bins', () =>
  rejects('wavelength_um,depth,depth_err\n1.0,0.01,0.0001\n', /has 1 wavelength bins.*needs 3/));
test('rejects a depth outside 0..1', () =>
  rejects(ok.replace('0.0102', '1.5'), /Row \d+: depth must be between 0 and 1/));
test('rejects a non-positive uncertainty', () =>
  rejects(ok.replace('0.0102,0.00005', '0.0102,0'), /depth_err must be greater than 0/));
test('rejects text in a number column', () => rejects(ok.replace('0.0102', 'abc'), /must be a number/));
test('rejects a wavelength off the grid', () => rejects(ok.replace('1.9,', '2.2,'), /not on the grid/));

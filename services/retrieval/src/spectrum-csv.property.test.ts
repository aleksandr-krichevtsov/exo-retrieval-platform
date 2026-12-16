import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSpectrumCsv, SpectrumFormatError } from './spectrum-csv';

/** Deterministic xorshift32 PRNG so property tests are repeatable across CI and local runs. */
function makeRng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 0x100000000;
  };
}

function shuffle<T>(items: T[], rand: () => number): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

const GRID_8 = [1.0, 1.9, 2.8, 3.7, 4.6, 5.5, 6.4, 7.3].map((wavelengthUm, binIndex) => ({ binIndex, wavelengthUm }));
const COL_PERMS = [
  ['wavelength_um', 'depth', 'depth_err'],
  ['wavelength_um', 'depth_err', 'depth'],
  ['depth', 'wavelength_um', 'depth_err'],
  ['depth', 'depth_err', 'wavelength_um'],
  ['depth_err', 'wavelength_um', 'depth'],
  ['depth_err', 'depth', 'wavelength_um'],
] as const;

test('property: 200 valid spectra are invariant to row order, column order, CRLF and UTF-8 BOM', () => {
  const rand = makeRng(20261215);
  for (let trial = 0; trial < 200; trial += 1) {
    const basePoints = GRID_8.map((bin) => {
      // Perturb wavelength strictly inside the ±1e-3 µm tolerance.
      const jitter = (rand() * 2 - 1) * 9e-4;
      const wavelengthUm = Number((bin.wavelengthUm + jitter).toFixed(6));
      const depth = Number((0.0005 + rand() * 0.09).toFixed(7));
      const depthErr = Number((1e-6 + rand() * 5e-4).toFixed(8));
      return { binIndex: bin.binIndex, wavelengthUm, depth, depthErr };
    });

    const canonicalCsv = [
      'wavelength_um,depth,depth_err',
      ...basePoints.map((p) => `${p.wavelengthUm},${p.depth},${p.depthErr}`),
    ].join('\n');
    const canonical = parseSpectrumCsv(canonicalCsv, GRID_8, 'demo-8');

    const permCols = COL_PERMS[trial % COL_PERMS.length];
    const shuffledRows = shuffle(basePoints, rand);
    const eol = trial % 2 === 0 ? '\r\n' : '\n';
    const prefix = trial % 3 === 0 ? '\uFEFF' : '';
    const permutedCsv =
      prefix +
      [
        permCols.join(','),
        ...shuffledRows.map((p) =>
          permCols
            .map((col) => (col === 'wavelength_um' ? p.wavelengthUm : col === 'depth' ? p.depth : p.depthErr))
            .join(','),
        ),
      ].join(eol) +
      eol;

    const permuted = parseSpectrumCsv(permutedCsv, GRID_8, 'demo-8');
    assert.deepEqual(permuted, canonical, `trial ${trial}: permutation changed parsed spectrum`);
    assert.deepEqual(
      permuted.map((p) => p.binIndex),
      [0, 1, 2, 3, 4, 5, 6, 7],
    );
  }
});

test('property: boundary value analysis on depth (0, 1), depth_err (<=0) and wavelength tolerance (±1e-3)', () => {
  const mkCsv = (overrideIndex: number, w: string | number, d: string | number, e: string | number) =>
    [
      'wavelength_um,depth,depth_err',
      ...GRID_8.map((b, i) => (i === overrideIndex ? `${w},${d},${e}` : `${b.wavelengthUm},0.0145,0.00004`)),
    ].join('\n');

  // Depth boundaries: strictly (0, 1)
  for (const validDepth of [1e-9, 0.5, 0.999999]) {
    assert.equal(parseSpectrumCsv(mkCsv(3, GRID_8[3].wavelengthUm, validDepth, 1e-5), GRID_8).length, 8);
  }
  for (const invalidDepth of [-0.01, 0, 1, 1.000001]) {
    assert.throws(
      () => parseSpectrumCsv(mkCsv(3, GRID_8[3].wavelengthUm, invalidDepth, 1e-5), GRID_8),
      SpectrumFormatError,
    );
  }

  // Uncertainty boundaries: strictly > 0
  for (const validErr of [1e-12, 1e-4, 0.5]) {
    assert.equal(parseSpectrumCsv(mkCsv(2, GRID_8[2].wavelengthUm, 0.01, validErr), GRID_8).length, 8);
  }
  for (const invalidErr of [-1e-5, 0]) {
    assert.throws(
      () => parseSpectrumCsv(mkCsv(2, GRID_8[2].wavelengthUm, 0.01, invalidErr), GRID_8),
      SpectrumFormatError,
    );
  }

  // Wavelength tolerance boundaries: |Δλ| <= 1e-3 accepted, > 1e-3 rejected
  for (const delta of [-0.00099, 0, 0.00099]) {
    const w = Number((GRID_8[4].wavelengthUm + delta).toFixed(6));
    assert.equal(parseSpectrumCsv(mkCsv(4, w, 0.01, 1e-5), GRID_8).length, 8);
  }
  for (const delta of [-0.00101, 0.00101, 0.05]) {
    const w = Number((GRID_8[4].wavelengthUm + delta).toFixed(6));
    assert.throws(() => parseSpectrumCsv(mkCsv(4, w, 0.01, 1e-5), GRID_8), SpectrumFormatError);
  }

  // Non-finite numeric literals
  for (const badToken of ['NaN', 'Infinity', '-Infinity', 'null', '']) {
    assert.throws(
      () => parseSpectrumCsv(mkCsv(0, GRID_8[0].wavelengthUm, badToken, 1e-5), GRID_8),
      SpectrumFormatError,
    );
  }
});

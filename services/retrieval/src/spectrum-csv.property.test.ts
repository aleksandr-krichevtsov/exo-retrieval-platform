import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { parseSpectrumCsv, SpectrumFormatError } from './spectrum-csv';

const GRID_8 = [1.0, 1.9, 2.8, 3.7, 4.6, 5.5, 6.4, 7.3].map((wavelengthUm, binIndex) => ({ binIndex, wavelengthUm }));
const COL_PERMS = [
  ['wavelength_um', 'depth', 'depth_err'],
  ['wavelength_um', 'depth_err', 'depth'],
  ['depth', 'wavelength_um', 'depth_err'],
  ['depth', 'depth_err', 'wavelength_um'],
  ['depth_err', 'wavelength_um', 'depth'],
  ['depth_err', 'depth', 'wavelength_um'],
] as const;

const validBinArb = (bin: (typeof GRID_8)[number]) =>
  fc
    .record({
      jitter: fc.double({ min: -9e-4, max: 9e-4, noNaN: true, noDefaultInfinity: true }),
      depth: fc.double({ min: 1e-6, max: 0.999, noNaN: true, noDefaultInfinity: true }),
      depthErr: fc.double({ min: 1e-7, max: 0.25, noNaN: true, noDefaultInfinity: true }),
    })
    .map(({ jitter, depth, depthErr }) => ({
      binIndex: bin.binIndex,
      wavelengthUm: Number((bin.wavelengthUm + jitter).toFixed(6)),
      depth: Number(depth.toFixed(7)),
      depthErr: Number(depthErr.toFixed(8)),
    }));

const validSpectrumArb = fc.tuple(
  validBinArb(GRID_8[0]),
  validBinArb(GRID_8[1]),
  validBinArb(GRID_8[2]),
  validBinArb(GRID_8[3]),
  validBinArb(GRID_8[4]),
  validBinArb(GRID_8[5]),
  validBinArb(GRID_8[6]),
  validBinArb(GRID_8[7]),
);

const mkCsv = (overrideIndex: number, w: string | number, d: string | number, e: string | number) =>
  [
    'wavelength_um,depth,depth_err',
    ...GRID_8.map((b, i) => (i === overrideIndex ? `${w},${d},${e}` : `${b.wavelengthUm},0.0145,0.00004`)),
  ].join('\n');

test('property (fast-check): 200 valid spectra are invariant to row order, column order, CRLF and UTF-8 BOM', () => {
  fc.assert(
    fc.property(
      validSpectrumArb,
      fc.shuffledSubarray([0, 1, 2, 3, 4, 5, 6, 7], { minLength: 8, maxLength: 8 }),
      fc.constantFrom(...COL_PERMS),
      fc.constantFrom('\n', '\r\n'),
      fc.constantFrom('', '\uFEFF'),
      (basePoints, rowOrder, permCols, eol, prefix) => {
        const canonicalCsv = [
          'wavelength_um,depth,depth_err',
          ...basePoints.map((p) => `${p.wavelengthUm},${p.depth},${p.depthErr}`),
        ].join('\n');
        const canonical = parseSpectrumCsv(canonicalCsv, GRID_8, 'demo-8');

        const shuffledRows = rowOrder.map((i) => basePoints[i]);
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
        assert.deepEqual(permuted, canonical);
        assert.deepEqual(
          permuted.map((p) => p.binIndex),
          [0, 1, 2, 3, 4, 5, 6, 7],
        );
      },
    ),
    { seed: 20261215, numRuns: 200 },
  );
});

test('property (fast-check): out-of-range depths, non-positive uncertainties, off-grid wavelengths and non-finite tokens are rejected', () => {
  // Invalid transit depth: d <= 0 or d >= 1
  fc.assert(
    fc.property(
      fc.integer({ min: 0, max: 7 }),
      fc.oneof(
        fc.double({ min: -10, max: 0, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: 1, max: 10, noNaN: true, noDefaultInfinity: true }),
      ),
      (idx, badDepth) => {
        assert.throws(
          () => parseSpectrumCsv(mkCsv(idx, GRID_8[idx].wavelengthUm, badDepth, 1e-5), GRID_8),
          SpectrumFormatError,
        );
      },
    ),
    { seed: 20261216, numRuns: 60 },
  );

  // Invalid uncertainty: e <= 0
  fc.assert(
    fc.property(
      fc.integer({ min: 0, max: 7 }),
      fc.double({ min: -1, max: 0, noNaN: true, noDefaultInfinity: true }),
      (idx, badErr) => {
        assert.throws(
          () => parseSpectrumCsv(mkCsv(idx, GRID_8[idx].wavelengthUm, 0.01, badErr), GRID_8),
          SpectrumFormatError,
        );
      },
    ),
    { seed: 20261217, numRuns: 40 },
  );

  // Off-grid wavelength: |delta| > 1e-3
  fc.assert(
    fc.property(
      fc.integer({ min: 0, max: 7 }),
      fc.oneof(
        fc.double({ min: -0.2, max: -0.0011, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: 0.0011, max: 0.2, noNaN: true, noDefaultInfinity: true }),
      ),
      (idx, delta) => {
        const w = Number((GRID_8[idx].wavelengthUm + delta).toFixed(6));
        assert.throws(() => parseSpectrumCsv(mkCsv(idx, w, 0.01, 1e-5), GRID_8), SpectrumFormatError);
      },
    ),
    { seed: 20261218, numRuns: 60 },
  );

  // Exact boundary checks (keep deterministic edge assertions alongside shrinking fuzzing)
  for (const validDepth of [1e-9, 0.5, 0.999999]) {
    assert.equal(parseSpectrumCsv(mkCsv(3, GRID_8[3].wavelengthUm, validDepth, 1e-5), GRID_8).length, 8);
  }
  for (const invalidDepth of [-0.01, 0, 1, 1.000001]) {
    assert.throws(
      () => parseSpectrumCsv(mkCsv(3, GRID_8[3].wavelengthUm, invalidDepth, 1e-5), GRID_8),
      SpectrumFormatError,
    );
  }
  for (const validErr of [1e-12, 1e-4, 0.5]) {
    assert.equal(parseSpectrumCsv(mkCsv(2, GRID_8[2].wavelengthUm, 0.01, validErr), GRID_8).length, 8);
  }
  for (const invalidErr of [-1e-5, 0]) {
    assert.throws(
      () => parseSpectrumCsv(mkCsv(2, GRID_8[2].wavelengthUm, 0.01, invalidErr), GRID_8),
      SpectrumFormatError,
    );
  }
  for (const delta of [-0.00099, 0, 0.00099]) {
    const w = Number((GRID_8[4].wavelengthUm + delta).toFixed(6));
    assert.equal(parseSpectrumCsv(mkCsv(4, w, 0.01, 1e-5), GRID_8).length, 8);
  }
  for (const delta of [-0.00101, 0.00101, 0.05]) {
    const w = Number((GRID_8[4].wavelengthUm + delta).toFixed(6));
    assert.throws(() => parseSpectrumCsv(mkCsv(4, w, 0.01, 1e-5), GRID_8), SpectrumFormatError);
  }
  for (const badToken of ['NaN', 'Infinity', '-Infinity', 'null', '']) {
    assert.throws(
      () => parseSpectrumCsv(mkCsv(0, GRID_8[0].wavelengthUm, badToken, 1e-5), GRID_8),
      SpectrumFormatError,
    );
  }
});

import { describe, expect, it } from 'vitest';
import { checkSpectrumCsv, sampleCsv } from './spectrum-csv';

const grid = [1.0, 1.9, 2.8].map((w, i) => ({ binIndex: i, wavelengthUm: w }));
const csv = (rows: string[]) => ['wavelength_um,depth,depth_err', ...rows].join('\n');
const fail = (text: string) => {
  const r = checkSpectrumCsv(text, grid, 'demo-3');
  return r.ok ? '' : r.message;
};

describe('spectrum file check in the browser (same rules as the retrieval service)', () => {
  it('accepts a file on the grid, in any row order', () => {
    const r = checkSpectrumCsv(csv(['2.8,0.0147,0.00004', '1.0,0.0145,0.00004', '1.9,0.0146,0.00004']), grid, 'demo-3');
    expect(r.ok && r.points.map((p) => p.wavelengthUm)).toEqual([1.0, 1.9, 2.8]);
  });
  it('names a missing column and the expected ones', () =>
    expect(fail('wavelength_um,depth\n1,0.1')).toBe(
      'The column depth_err is missing. The file needs wavelength_um, depth, depth_err.',
    ));
  it('says how many bins the file has and how many the model needs', () =>
    expect(fail(csv(['1.0,0.01,0.001']))).toBe(
      'This file has 1 wavelength bins. The model needs 3 bins on the demo-3 grid, from 1 to 2.8 µm.',
    ));
  it('names the row with a value out of range', () =>
    expect(fail(csv(['1.0,0.01,0.001', '1.9,1.2,0.001', '2.8,0.01,0.001']))).toBe(
      'Row 3: depth must be between 0 and 1.',
    ));
  it('rejects a wavelength off the grid', () =>
    expect(fail(csv(['1.0,0.01,0.001', '2.0,0.01,0.001', '2.8,0.01,0.001']))).toMatch(/2 µm is not on the grid/));
  it('builds a sample file that passes its own check', () =>
    expect(checkSpectrumCsv(sampleCsv(grid), grid, 'demo-3').ok).toBe(true));
});

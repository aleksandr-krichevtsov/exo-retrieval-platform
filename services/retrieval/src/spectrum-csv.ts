/** Validation of an uploaded spectrum file (UC-1 step 2). Pure functions, no database. */

export interface SpectrumPoint {
  binIndex: number;
  wavelengthUm: number;
  depth: number;
  depthErr: number;
}

export interface GridBin {
  binIndex: number;
  wavelengthUm: number;
}

export class SpectrumFormatError extends Error {}

const COLUMNS = ['wavelength_um', 'depth', 'depth_err'] as const;
/** Allowed difference between a wavelength in the file and the bin centre of the grid, µm. */
const WAVELENGTH_TOLERANCE = 1e-3;
export const MAX_FILE_BYTES = 100 * 1024 * 1024;

/**
 * Parses a CSV file with the header wavelength_um,depth,depth_err and checks it against the grid.
 * Every message says what is wrong and what is expected (UX specification, Section 8).
 */
export function parseSpectrumCsv(text: string, grid: GridBin[], gridName = 'model'): SpectrumPoint[] {
  // \uFEFF: byte-order mark that Excel writes at the start of a UTF-8 CSV file.
  const lines = text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length === 0)
    throw new SpectrumFormatError('The file is empty. It needs a header row and one row per wavelength bin.');

  const header = lines[0].split(',').map((h) => h.trim().toLowerCase());
  const missing = COLUMNS.filter((c) => !header.includes(c));
  if (missing.length) {
    throw new SpectrumFormatError(`The column ${missing.join(', ')} is missing. The file needs ${COLUMNS.join(', ')}.`);
  }
  const idx = COLUMNS.map((c) => header.indexOf(c));

  const rows = lines.slice(1);
  if (rows.length !== grid.length) {
    const first = grid[0]?.wavelengthUm;
    const last = grid[grid.length - 1]?.wavelengthUm;
    throw new SpectrumFormatError(
      `This file has ${rows.length} wavelength bins. The model needs ${grid.length} bins on the ${gridName} grid, from ${first} to ${last} µm.`,
    );
  }

  const points = rows
    .map((row, i) => {
      const cells = row.split(',');
      const [w, d, e] = idx.map((k) => Number(cells[k]));
      const line = i + 2;
      if (![w, d, e].every(Number.isFinite))
        throw new SpectrumFormatError(`Row ${line}: every value must be a number.`);
      if (!(d > 0 && d < 1)) throw new SpectrumFormatError(`Row ${line}: depth must be between 0 and 1.`);
      if (!(e > 0)) throw new SpectrumFormatError(`Row ${line}: depth_err must be greater than 0.`);
      return { wavelengthUm: w, depth: d, depthErr: e };
    })
    .sort((a, b) => a.wavelengthUm - b.wavelengthUm);

  const bins = [...grid].sort((a, b) => a.wavelengthUm - b.wavelengthUm);
  return points.map((p, i) => {
    if (Math.abs(p.wavelengthUm - bins[i].wavelengthUm) > WAVELENGTH_TOLERANCE) {
      throw new SpectrumFormatError(
        `The wavelength ${p.wavelengthUm} µm is not on the grid. The nearest expected value is ${bins[i].wavelengthUm} µm.`,
      );
    }
    return { ...p, binIndex: bins[i].binIndex };
  });
}

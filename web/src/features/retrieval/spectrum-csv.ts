import type { GridBin, SpectrumPoint } from '@/api/types';

/**
 * Check of a spectrum file in the browser, as soon as it is chosen (UX spec S1 steps 1–2, Section 8). It applies the
 * same rules and messages as the retrieval service (services/retrieval/src/spectrum-csv.ts); the service checks
 * the file again on upload.
 */
const COLUMNS = ['wavelength_um', 'depth', 'depth_err'] as const;
const WAVELENGTH_TOLERANCE = 1e-3;

export type CheckResult = { ok: true; points: SpectrumPoint[] } | { ok: false; message: string };

export function checkSpectrumCsv(text: string, grid: GridBin[], gridName: string): CheckResult {
  const fail = (message: string): CheckResult => ({ ok: false, message });
  const lines = text
    .replace(/^\uFEFF/, '') // byte order mark written by some editors
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length === 0) return fail('The file is empty. It needs a header row and one row per wavelength bin.');

  const header = lines[0].split(',').map((h) => h.trim().toLowerCase());
  const missing = COLUMNS.filter((c) => !header.includes(c));
  if (missing.length) return fail(`The column ${missing.join(', ')} is missing. The file needs ${COLUMNS.join(', ')}.`);
  const idx = COLUMNS.map((c) => header.indexOf(c));

  const rows = lines.slice(1);
  const bins = [...grid].sort((a, b) => a.wavelengthUm - b.wavelengthUm);
  if (rows.length !== bins.length) {
    return fail(
      `This file has ${rows.length} wavelength bins. The model needs ${bins.length} bins on the ${gridName} grid, ` +
        `from ${bins[0]?.wavelengthUm} to ${bins[bins.length - 1]?.wavelengthUm} µm.`,
    );
  }
  const points: SpectrumPoint[] = [];
  for (let i = 0; i < rows.length; i++) {
    const cells = rows[i].split(',');
    const [w, d, e] = idx.map((k) => Number(cells[k]));
    const line = i + 2;
    if (![w, d, e].every(Number.isFinite)) return fail(`Row ${line}: every value must be a number.`);
    if (!(d > 0 && d < 1)) return fail(`Row ${line}: depth must be between 0 and 1.`);
    if (!(e > 0)) return fail(`Row ${line}: depth_err must be greater than 0.`);
    points.push({ wavelengthUm: w, depth: d, depthErr: e });
  }
  points.sort((a, b) => a.wavelengthUm - b.wavelengthUm);
  for (let i = 0; i < points.length; i++) {
    if (Math.abs(points[i].wavelengthUm - bins[i].wavelengthUm) > WAVELENGTH_TOLERANCE) {
      return fail(
        `The wavelength ${points[i].wavelengthUm} µm is not on the grid. The nearest expected value is ${bins[i].wavelengthUm} µm.`,
      );
    }
  }
  return { ok: true, points };
}

/** Sample file on the current grid (UX spec: "Download a sample file"). The values are illustrative, not a real planet. */
export function sampleCsv(grid: GridBin[]): string {
  const bins = [...grid].sort((a, b) => a.wavelengthUm - b.wavelengthUm);
  const rows = bins.map((b, i) => `${b.wavelengthUm},${(0.0145 + 0.0002 * Math.sin(i)).toFixed(5)},0.00004`);
  return ['wavelength_um,depth,depth_err', ...rows].join('\n') + '\n';
}

/** SHA-256 of the file, as the service computes it; used to find a file that was uploaded before. */
export async function sha256Hex(file: Blob): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

import type { GridBin } from '@/api/types';
import { checkSpectrumCsv } from './spectrum-csv';
import { validateSpectrumFile } from './validate-file';

/**
 * Web Worker: checks spectrum files off the main thread, so choosing hundreds of files for a batch does not freeze
 * the page (Direction 3). Same rules as the check of one file on New retrieval.
 */
export interface CheckRequest {
  files: File[];
  grid: GridBin[];
  gridName: string;
  maxBytes: number;
}
export interface CheckReply {
  errors?: (string | null)[];
  /** Set when the check itself failed (for example a file could not be read). */
  failure?: string;
}

const reply = (m: CheckReply) => (self as unknown as { postMessage: (m: CheckReply) => void }).postMessage(m);

self.addEventListener('message', async (e: MessageEvent<CheckRequest>) => {
  const { files, grid, gridName, maxBytes } = e.data;
  try {
    const errors: (string | null)[] = [];
    for (const file of files) {
      const first = validateSpectrumFile(file, maxBytes);
      if (first) {
        errors.push(first);
        continue;
      }
      const r = checkSpectrumCsv(await file.text(), grid, gridName);
      errors.push(r.ok ? null : r.message);
    }
    reply({ errors });
  } catch (err) {
    reply({ failure: (err as Error).message || 'The files could not be read.' });
  }
});

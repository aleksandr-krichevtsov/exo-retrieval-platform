import type { Grid } from '@/api/types';
import type { CheckReply, CheckRequest } from './check.worker';
import { checkSpectrumCsv } from './spectrum-csv';
import { validateSpectrumFile } from './validate-file';

/**
 * Checks many spectrum files. In the browser the work runs in a Web Worker (check.worker.ts); where workers are not
 * available (tests in jsdom) it runs on the main thread with the same functions.
 */
export async function checkFiles(files: File[], grid: Grid): Promise<(string | null)[]> {
  if (typeof Worker === 'undefined') {
    return Promise.all(
      files.map(async (f) => {
        const first = validateSpectrumFile(f, grid.maxFileBytes);
        if (first) return first;
        const r = checkSpectrumCsv(await f.text(), grid.bins, grid.code);
        return r.ok ? null : r.message;
      }),
    );
  }
  const worker = new Worker(new URL('./check.worker.ts', import.meta.url), { type: 'module' });
  try {
    return await new Promise<(string | null)[]>((resolve, reject) => {
      worker.onmessage = (e: MessageEvent<CheckReply>) =>
        e.data.errors ? resolve(e.data.errors) : reject(new Error(e.data.failure ?? 'The files could not be checked.'));
      worker.onerror = (e) => reject(new Error(e.message || 'The files could not be checked.'));
      const req: CheckRequest = { files, grid: grid.bins, gridName: grid.code, maxBytes: grid.maxFileBytes };
      worker.postMessage(req);
    });
  } finally {
    worker.terminate();
  }
}

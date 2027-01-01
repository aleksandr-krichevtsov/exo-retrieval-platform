import { ApiError } from '@/api/client';
import { retrievalApi } from '@/api/endpoints';
import type { Batch, SpectrumDetails } from '@/api/types';
import { keptEarlierDetails } from './details';
import { uploadOrReuse } from './upload';

/** A batch may hold at most 1,000 spectra (BA NFR-2; retrieval service, CreateBatchDto). */
export const MAX_BATCH = 1000;

const sleep = (ms: number) => new Promise((r) => window.setTimeout(r, ms));

/**
 * Uploads the files one after the other. The gateway limits requests per user (120 per minute, bursts of 30);
 * on 429 the upload waits as long as the gateway asks (Retry-After) and tries again, so a large batch slows down
 * instead of failing. Then one batch is created for all uploaded spectra. `keptDetails` counts the files that had been
 * uploaded before with other details, which stay as they were.
 */
export async function uploadBatch(
  files: File[],
  details: SpectrumDetails,
  label: string,
  modelVersionId: string,
  onProgress: (done: number, waiting: boolean) => void,
  signal?: AbortSignal,
): Promise<Batch & { keptDetails: number }> {
  const ids: string[] = [];
  let keptDetails = 0;
  for (const file of files) {
    for (let attempt = 0; ; attempt++) {
      if (signal?.aborted) throw new DOMException('Upload cancelled', 'AbortError');
      try {
        const spectrum = await uploadOrReuse(file, details);
        ids.push(spectrum.id);
        if (keptEarlierDetails(spectrum, details)) keptDetails += 1;
        break;
      } catch (e) {
        if (e instanceof ApiError && e.status === 429 && attempt < 20) {
          onProgress(ids.length, true);
          await sleep((e.retryAfter ?? 2) * 1000);
          continue;
        }
        if (e instanceof ApiError && (e.status === 400 || e.status === 422))
          throw new ApiError(e.status, `${file.name}: ${e.message}`, e.correlationId);
        throw e;
      }
    }
    onProgress(ids.length, false);
  }
  return { ...(await retrievalApi.createBatch(label, [...new Set(ids)], modelVersionId)), keptDetails };
}

/** State of a batch for its chip: running while jobs wait; failed only when every job failed. */
export const batchStatus = (b: Batch): 'running' | 'failed' | 'succeeded' =>
  b.jobsOpen > 0 ? 'running' : b.jobsFailed === b.jobsTotal && b.jobsTotal > 0 ? 'failed' : 'succeeded';

import { ApiError } from '@/api/client';
import { retrievalApi } from '@/api/endpoints';
import type { Spectrum, SpectrumDetails } from '@/api/types';
import { cleanDetails } from './details';
import { sha256Hex } from './spectrum-csv';

/**
 * Uploads a spectrum file. The service stores each file of a user only once (409 for the same content); in that
 * case the stored copy is found by its SHA-256 and used, with the details of the first upload, so the same file can be
 * run again.
 */
export async function uploadOrReuse(file: File, details: SpectrumDetails): Promise<Spectrum> {
  try {
    return await retrievalApi.upload(file, cleanDetails(details));
  } catch (e) {
    if (!(e instanceof ApiError && e.status === 409)) throw e;
    const checksum = await sha256Hex(file);
    const stored = (await retrievalApi.spectra()).find((s) => s.checksumSha256 === checksum);
    if (!stored) throw e;
    return stored;
  }
}

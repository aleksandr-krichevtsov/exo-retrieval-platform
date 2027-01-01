import type { Spectrum, SpectrumDetails } from '@/api/types';

export const EMPTY_DETAILS: SpectrumDetails = { source: '', reductionPipeline: '', targetName: '' };

/** Same rules as the retrieval service (UploadSpectrumDto). */
export function detailsErrors(v: SpectrumDetails): Partial<Record<keyof SpectrumDetails, string>> {
  const e: Partial<Record<keyof SpectrumDetails, string>> = {};
  if (!v.source.trim()) e.source = 'Enter the source, for example JWST NIRSpec PRISM.';
  else if (v.source.trim().length > 200) e.source = 'Use at most 200 characters.';
  if (!v.reductionPipeline.trim()) e.reductionPipeline = 'Enter the reduction pipeline, or "none" if there was none.';
  else if (v.reductionPipeline.trim().length > 200) e.reductionPipeline = 'Use at most 200 characters.';
  if ((v.targetName ?? '').trim().length > 100) e.targetName = 'Use at most 100 characters.';
  return e;
}

/** Without spaces around the text and without an empty target, as the service stores it. */
export const cleanDetails = (v: SpectrumDetails): SpectrumDetails => ({
  source: v.source.trim(),
  reductionPipeline: v.reductionPipeline.trim(),
  targetName: v.targetName?.trim() || undefined,
});

/**
 * True when the service already had this file with other details. A file is stored once per user and its details do
 * not change, because earlier results refer to them; the page must say so.
 */
export function keptEarlierDetails(stored: Spectrum, entered: SpectrumDetails): boolean {
  const e = cleanDetails(entered);
  return (
    stored.source !== e.source ||
    stored.reductionPipeline !== e.reductionPipeline ||
    (stored.targetName ?? undefined) !== e.targetName
  );
}

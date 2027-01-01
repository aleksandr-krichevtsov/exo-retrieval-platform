import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { ApiError } from '@/api/client';
import { findResultOfJob, retrievalApi } from '@/api/endpoints';
import type { Job, Spectrum, SpectrumDetails } from '@/api/types';
import type { StepState } from '@/components/ui/stepper';
import { keys } from '../results/queries';
import { keptEarlierDetails } from './details';
import { uploadOrReuse } from './upload';

/** What the user starts: one file, what is known about it, and the model version. */
export interface RetrievalStart {
  file: File;
  details: SpectrumDetails;
  modelVersionId: string;
}

export type Phase = 'idle' | 'invalid' | 'ready' | 'uploading' | 'running' | 'slow' | 'failed' | 'done';

const POLL_MS = 1500;
/** After this time the page stops waiting and says where the result will appear. */
const WAIT_LIMIT_MS = 120_000;

export interface Failure {
  title: string;
  text: string;
  /** Retry keeps the file and the choices (UX spec S1-E1). */
  retry: boolean;
}

/** UX spec, Section 8: "The retrieval could not start. The service did not answer. Try again in a minute." */
function classify(e: unknown, job?: Job): Failure {
  const unavailable =
    (e instanceof ApiError && (e.status === 0 || e.status >= 500)) ||
    (!!job?.error && /inference|answered|did not answer|circuit|ECONNREFUSED|fetch failed|timeout/i.test(job.error));
  if (unavailable)
    return {
      title: 'The retrieval could not start',
      text: 'The service did not answer. Try again in a minute.',
      retry: true,
    };
  if (job?.error) return { title: 'The retrieval did not finish', text: job.error, retry: true };
  return { title: 'The retrieval could not start', text: (e as Error)?.message ?? 'Unknown error.', retry: true };
}

/**
 * UC-1 in the browser: upload (the service checks the file again) → create a job → poll it → open the stored
 * result. The uploaded spectrum is remembered, so Retry only creates a new job.
 */
export function useRetrieval() {
  const qc = useQueryClient();
  const [jobId, setJobId] = useState<string | null>(null);
  const [serverInvalid, setServerInvalid] = useState<string | null>(null);
  const [slow, setSlow] = useState(false);
  const spectrum = useRef<{ file: File; stored: Spectrum } | null>(null);
  /** The last file and model the user started; Retry repeats exactly this (S1-E1). */
  const lastStart = useRef<RetrievalStart | null>(null);
  /** True when the service returned a job that already existed (the same file and model were run before). */
  const [reused, setReused] = useState(false);
  /** True when the file had been uploaded before with other details, which were kept. */
  const [keptDetails, setKeptDetails] = useState(false);

  const start = useMutation({
    meta: { silent: true },
    mutationFn: async ({ file, details, modelVersionId }: RetrievalStart) => {
      setServerInvalid(null);
      setSlow(false);
      setReused(false);
      lastStart.current = { file, details, modelVersionId };
      if (spectrum.current?.file !== file) {
        try {
          spectrum.current = { file, stored: await uploadOrReuse(file, details) };
        } catch (e) {
          if (e instanceof ApiError && (e.status === 400 || e.status === 422)) setServerInvalid(e.message);
          throw e;
        }
      }
      setKeptDetails(keptEarlierDetails(spectrum.current.stored, details));
      return retrievalApi.createJob(spectrum.current.stored.id, modelVersionId);
    },
    onSuccess: (job) => {
      // A failed job that is queued again keeps its ID: replace the cached "failed" answer with the new state,
      // so polling starts again instead of showing the old failure.
      qc.setQueryData(['job', job.id], job);
      qc.removeQueries({ queryKey: ['result-of-job', job.id] });
      setReused(job.status !== 'queued');
      setJobId(job.id);
    },
  });

  const job = useQuery({
    queryKey: ['job', jobId],
    queryFn: () => retrievalApi.job(jobId!),
    enabled: !!jobId && !slow,
    refetchInterval: (q) => (isOpen(q.state.data) ? POLL_MS : false),
  });

  useEffect(() => {
    if (!jobId) return;
    const t = window.setTimeout(() => setSlow(true), WAIT_LIMIT_MS);
    return () => window.clearTimeout(t);
  }, [jobId]);

  const result = useQuery({
    queryKey: ['result-of-job', jobId],
    queryFn: async () => {
      const r = await findResultOfJob(jobId!);
      if (!r) throw new Error('The result is not in the registry yet.');
      void qc.invalidateQueries({ queryKey: keys.mine });
      return r;
    },
    enabled: job.data?.status === 'succeeded',
    retry: 3,
  });

  const failed = start.isError || job.data?.status === 'failed' || job.isError || result.isError;
  const phase: Phase = start.isPending
    ? 'uploading'
    : serverInvalid
      ? 'invalid'
      : failed && !serverInvalid
        ? 'failed'
        : result.data
          ? 'done'
          : slow
            ? 'slow'
            : jobId
              ? 'running'
              : 'idle';

  const failure: Failure | null =
    phase === 'failed'
      ? classify(start.error ?? job.error ?? result.error, job.data?.status === 'failed' ? job.data : undefined)
      : null;

  const reset = () => {
    setJobId(null);
    setServerInvalid(null);
    setSlow(false);
    start.reset();
  };

  const retry = () => {
    const last = lastStart.current;
    if (!last) return;
    reset();
    start.mutate(last);
  };

  return {
    start: start.mutate,
    retry,
    reset,
    phase,
    job: job.data,
    result: result.data,
    failure,
    serverInvalid,
    jobId,
    reused,
    keptDetails,
  };
}

const isOpen = (j?: Job) => !j || j.status === 'queued' || j.status === 'running';

/** Stepper: Upload → Validate → Retrieve → Result (UX spec, Figure 6). */
export function stepsOf(p: {
  fileChosen: boolean;
  fileValid: boolean | null;
  phase: Phase;
}): { label: string; state: StepState }[] {
  const s = (a: StepState, b: StepState, c: StepState, d: StepState) => [
    { label: 'Upload', state: a },
    { label: 'Validate', state: b },
    { label: 'Retrieve', state: c },
    { label: 'Result', state: d },
  ];
  if (!p.fileChosen) return s('current', 'upcoming', 'upcoming', 'upcoming');
  if (p.fileValid === false || p.phase === 'invalid') return s('done', 'failed', 'upcoming', 'upcoming');
  if (p.fileValid === null) return s('done', 'current', 'upcoming', 'upcoming');
  switch (p.phase) {
    case 'uploading':
    case 'running':
    case 'slow':
      return s('done', 'done', 'current', 'upcoming');
    case 'failed':
      return s('done', 'done', 'failed', 'upcoming');
    case 'done':
      return s('done', 'done', 'done', 'done');
    default:
      return s('done', 'done', 'upcoming', 'upcoming');
  }
}

import { json, request } from './client';
import type {
  Batch,
  Dataset,
  ExportResult,
  Grid,
  Message,
  MyResultsFilter,
  SpectrumDetail,
  SpectrumDetails,
  Job,
  ModelVersion,
  Page,
  Parameter,
  RegistryFilter,
  Result,
  Spectrum,
  Token,
  User,
} from './types';

/** One function per API operation used by the interface. Grouped by service. */
export const identityApi = {
  login: (email: string, password: string) =>
    request<Token>('/identity/auth/login', { method: 'POST', body: json({ email, password }) }),
  register: (fullName: string, email: string, password: string) =>
    request<User>('/identity/auth/register', { method: 'POST', body: json({ fullName, email, password }) }),
  me: () => request<User>('/identity/users/me'),
  deleteAccount: (password: string) =>
    request<Message>('/identity/users/me/delete', { method: 'POST', body: json({ password }) }),
  requestPasswordReset: (email: string) =>
    request<Message>('/identity/auth/password-reset', { method: 'POST', body: json({ email }) }),
  confirmPasswordReset: (token: string, password: string) =>
    request<Message>('/identity/auth/password-reset/confirm', { method: 'POST', body: json({ token, password }) }),
};

export const catalogApi = {
  usableModelVersions: () => request<ModelVersion[]>('/catalog/model-versions?usable=true'),
  modelVersions: () => request<ModelVersion[]>('/catalog/model-versions'),
  datasets: () => request<Dataset[]>('/catalog/datasets'),
  modelVersion: (id: string) => request<ModelVersion>(`/catalog/model-versions/${id}`),
  parameters: () => request<Parameter[]>('/catalog/parameters'),
};

export const retrievalApi = {
  grid: () => request<Grid>('/retrieval/grid'),
  spectra: () => request<Spectrum[]>('/retrieval/spectra'),
  spectrumOfJob: (jobId: string) => request<SpectrumDetail>(`/retrieval/jobs/${jobId}/spectrum`),
  batches: () => request<Batch[]>('/retrieval/batches'),
  batch: (id: string) => request<Batch>(`/retrieval/batches/${id}`),
  createBatch: (label: string, spectrumIds: string[], modelVersionId: string) =>
    request<Batch>('/retrieval/batches', { method: 'POST', body: json({ label, spectrumIds, modelVersionId }) }),
  upload: (file: File, details: SpectrumDetails) => {
    const form = new FormData();
    form.append('source', details.source);
    form.append('reductionPipeline', details.reductionPipeline);
    if (details.targetName) form.append('targetName', details.targetName);
    form.append('file', file);
    return request<Spectrum>('/retrieval/spectra', { method: 'POST', body: form });
  },
  createJob: (spectrumId: string, modelVersionId: string) =>
    request<Job>('/retrieval/jobs', { method: 'POST', body: json({ spectrumId, modelVersionId }) }),
  job: (id: string) => request<Job>(`/retrieval/jobs/${id}`),
};

const query = (params: object) =>
  new URLSearchParams(
    Object.entries(params)
      .filter(([, v]) => v !== undefined && v !== '')
      .map(([k, v]) => [k, String(v)]),
  ).toString();

export const registryApi = {
  mine: (f: MyResultsFilter) => request<Page<Result>>(`/registry/results?${query(f)}`),
  result: (id: string) => request<Result>(`/registry/results/${id}`),
  share: (id: string) => request<Result>(`/registry/results/${id}/share`, { method: 'POST' }),
  publicResult: (publicId: string) => request<Result>(`/registry/public/results/${encodeURIComponent(publicId)}`),
  search: (f: RegistryFilter) => request<Page<Result>>(`/registry/registry/results?${query(f)}`),
  export: (resultIds: string[], format: 'csv' | 'json') =>
    request<ExportResult>('/registry/exports', { method: 'POST', body: json({ resultIds, format }) }),
};

/**
 * The result of a job that has just finished. The newest own results are searched (a finished job's result is
 * among them); the registry stores the job ID with every result.
 */
export async function findResultOfJob(jobId: string): Promise<Result | undefined> {
  const page = await registryApi.mine({ order: 'newest', limit: 100, offset: 0 });
  return page.items.find((r) => r.jobId === jobId);
}

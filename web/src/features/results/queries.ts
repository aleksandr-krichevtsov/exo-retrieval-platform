import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { catalogApi, registryApi, retrievalApi } from '@/api/endpoints';
import type { MyResultsFilter, Parameter } from '@/api/types';

export const keys = {
  parameters: ['parameters'] as const,
  usableModelVersions: ['model-versions', 'usable'] as const,
  modelVersions: ['model-versions', 'all'] as const,
  datasets: ['datasets'] as const,
  grid: ['grid'] as const,
  mine: ['results', 'mine'] as const,
  result: (id: string) => ['results', id] as const,
  spectrumOfJob: (jobId: string) => ['spectrum-of-job', jobId] as const,
  publicResult: (id: string) => ['public-result', id] as const,
  batches: ['batches'] as const,
};

/** Reference data change rarely: cached for 10 minutes. */
export const useParameters = () =>
  useQuery({ queryKey: keys.parameters, queryFn: catalogApi.parameters, staleTime: 10 * 60_000 });
export const useUsableModelVersions = () =>
  useQuery({ queryKey: keys.usableModelVersions, queryFn: catalogApi.usableModelVersions, staleTime: 10 * 60_000 });
export const useModelVersions = () =>
  useQuery({ queryKey: keys.modelVersions, queryFn: catalogApi.modelVersions, staleTime: 10 * 60_000 });
export const useDatasets = () =>
  useQuery({ queryKey: keys.datasets, queryFn: catalogApi.datasets, staleTime: 10 * 60_000 });
export const useGrid = () => useQuery({ queryKey: keys.grid, queryFn: retrievalApi.grid, staleTime: 10 * 60_000 });

/** Own results; filter, order and paging are done by the server, so counts cover all results. */
export const useMyResults = (f: MyResultsFilter) =>
  useQuery({ queryKey: [...keys.mine, f], queryFn: () => registryApi.mine(f), placeholderData: keepPreviousData });

export const useResult = (id: string, enabled = true) =>
  useQuery({ queryKey: keys.result(id), queryFn: () => registryApi.result(id), enabled });

export const useSpectrumOfJob = (jobId: string | undefined) =>
  useQuery({
    queryKey: keys.spectrumOfJob(jobId ?? ''),
    queryFn: () => retrievalApi.spectrumOfJob(jobId!),
    enabled: !!jobId,
    staleTime: Infinity,
  });

export function parameterName(params: Parameter[] | undefined, id: number): { name: string; unit: string } {
  const p = params?.find((x) => x.id === id);
  return { name: p?.name ?? `Parameter ${id}`, unit: p?.unit ?? '' };
}

/** "Atmospheric temperature (K)"; no brackets when there is no unit. */
export function parameterLabel(params: Parameter[] | undefined, id: number): string {
  const { name, unit } = parameterName(params, id);
  return unit ? `${name}, ${unit}` : name;
}

export const isUuid = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);

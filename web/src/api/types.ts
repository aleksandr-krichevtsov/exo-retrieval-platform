/** Data models of the API (see docs/api). Only the fields the interface uses. */

export type Role = 'researcher' | 'curator' | 'admin';

export interface User {
  id: string;
  email: string;
  fullName: string;
  roles: Role[];
  createdAt: string;
}

export interface Token {
  accessToken: string;
  expiresIn: number;
}

export interface Parameter {
  id: number;
  code: string;
  name: string;
  unit: string;
}

export interface Dataset {
  id: string;
  code: string;
  name: string;
  sourceUrl: string;
  licence: { code: string; name: string; url: string; commercialUseAllowed: boolean };
  redistributionAllowed: boolean;
  derivedExportAllowed: boolean;
  termsNote?: string;
}

export interface ModelVersion {
  id: string;
  model: string;
  stage: number;
  version: string;
  status: 'candidate' | 'active' | 'retired';
  calibrationPassed: boolean;
  artifactSha256: string;
  trainedOn: Dataset;
  trainedOnDatasetVersionId: string;
  trainedOnDatasetVersionLabel: string;
  parameters: Parameter[];
}

/** What the user states about a spectrum when uploading it (BA US-5.1, US-5.2). */
export interface SpectrumDetails {
  source: string;
  reductionPipeline: string;
  targetName?: string;
}

export interface Spectrum extends SpectrumDetails {
  id: string;
  fileName: string;
  checksumSha256: string;
  grid: string;
  bins: number;
  uploadedAt: string;
}

export type JobStatus = 'queued' | 'running' | 'succeeded' | 'failed';

export interface Job {
  id: string;
  spectrumId: string;
  modelVersionId: string;
  batchId?: string;
  status: JobStatus;
  submittedAt: string;
  startedAt?: string;
  finishedAt?: string;
  error?: string;
}

export interface ParameterValue {
  parameterId: number;
  median: number;
  ci68Low: number;
  ci68High: number;
  ci95Low: number;
  ci95High: number;
}

export interface Provenance {
  spectrumSha256: string;
  spectrumSource: string;
  reductionPipeline: string;
  targetName?: string;
  modelArtifactSha256: string;
  datasetVersionId: string;
  softwareVersion: string;
  activityStartedAt: string;
  activityEndedAt: string;
  /** Absent on public result pages. */
  agentUserId?: string;
  agentService: string;
}

export type Visibility = 'private' | 'shared' | 'public';

export interface Result {
  id: string;
  jobId: string;
  modelVersionId: string;
  isInDistribution: boolean;
  oodScore: number;
  oodThreshold?: number;
  oodReason?: string;
  visibility: Visibility;
  publicIdentifier?: string;
  createdAt: string;
  sharedAt?: string;
  parameters: ParameterValue[];
  provenance: Provenance;
}

export interface Page<T> {
  total: number;
  items: T[];
}

export interface ExportResult {
  id: string;
  included: string[];
  refused: { resultId: string; reason: string }[];
  mediaType?: string;
  content?: string;
}

export interface RegistryFilter {
  q?: string;
  target?: string;
  modelVersionId?: string;
  inDistribution?: boolean;
  parameterId?: number;
  min?: number;
  max?: number;
  limit: number;
  offset: number;
}

export interface MyResultsFilter {
  inDistribution?: boolean;
  order: 'newest' | 'oldest';
  limit: number;
  offset: number;
}

export interface GridBin {
  binIndex: number;
  wavelengthUm: number;
}

export interface Grid {
  code: string;
  bins: GridBin[];
  maxFileBytes: number;
}

export interface SpectrumPoint {
  wavelengthUm: number;
  depth: number;
  depthErr: number;
}

export interface SpectrumDetail extends Spectrum {
  points: SpectrumPoint[];
}

export interface Batch {
  id: string;
  label: string;
  submittedAt: string;
  jobsTotal: number;
  jobsSucceeded: number;
  jobsFailed: number;
  jobsOpen: number;
}

export interface Message {
  message: string;
}

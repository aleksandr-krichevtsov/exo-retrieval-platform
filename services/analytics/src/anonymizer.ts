import { createHmac, randomBytes } from 'node:crypto';
import { AnalyticsEventType, NormalizedAnalyticsEvent } from './types';

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const UUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const BEARER_RE = /Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi;

function parseTimeMs(raw: unknown, fallbackMs: number): number {
  if (typeof raw !== 'string') return fallbackMs;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? ms : fallbackMs;
}

function asString(v: unknown): string | undefined {
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

function asNumber(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

/**
 * Strips any e-mail addresses, JWT bearer tokens or raw user UUIDs from error or rejection text
 * before it can enter Redis, logs, snapshots or SSE frames.
 */
export function redactSensitiveText(text: string | undefined, maxLen = 160): string | undefined {
  if (!text) return undefined;
  const cleaned = text
    .replace(EMAIL_RE, '[redacted-email]')
    .replace(BEARER_RE, 'Bearer [redacted]')
    .replace(UUID_RE, '[redacted-id]')
    .replace(/[\r\n\t]+/g, ' ')
    .trim();
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 1)}…` : cleaned;
}

/**
 * Ingestion-boundary PII anonymizer (Real-time Analytics Maximum #5 & Doc #4).
 *
 * Raw personal identifiers (ownerUserId, agentUserId, userId, email, fullName) are stripped at
 * ingestion and replaced with a non-reversible salted HMAC-SHA-256 pseudonym (`anon_<12hex>`).
 * Every NormalizedAnalyticsEvent is built via a strict allow-list projection so accidental
 * upstream fields can never leak into storage or live client streams.
 */
export class PiiAnonymizer {
  private readonly salt: string;

  constructor(salt?: string) {
    this.salt = salt && salt.trim().length > 0 ? salt.trim() : randomBytes(32).toString('hex');
  }

  pseudonymize(rawUserId: unknown): string | undefined {
    if (typeof rawUserId !== 'string' || rawUserId.trim().length === 0) return undefined;
    const digest = createHmac('sha256', this.salt).update(rawUserId.trim()).digest('hex');
    return `anon_${digest.slice(0, 12)}`;
  }

  normalize(
    type: AnalyticsEventType,
    rawBody: Record<string, unknown>,
    meta: { eventId: string; receivedAtMs?: number },
  ): NormalizedAnalyticsEvent {
    const receivedAtMs = meta.receivedAtMs ?? Date.now();
    const receivedAt = new Date(receivedAtMs).toISOString();

    const provenance =
      rawBody.provenance && typeof rawBody.provenance === 'object'
        ? (rawBody.provenance as Record<string, unknown>)
        : undefined;

    const rawActor = rawBody.ownerUserId ?? provenance?.agentUserId ?? rawBody.userId ?? rawBody.email;
    const actorAnonId = this.pseudonymize(rawActor);

    let occurredAtMs = receivedAtMs;
    if (type === 'JobQueued') occurredAtMs = parseTimeMs(rawBody.queuedAt, receivedAtMs);
    else if (type === 'InferenceStarted') occurredAtMs = parseTimeMs(rawBody.startedAt, receivedAtMs);
    else if (type === 'InferenceCompleted') occurredAtMs = parseTimeMs(rawBody.finishedAt, receivedAtMs);
    else if (type === 'InferenceFailed') occurredAtMs = parseTimeMs(rawBody.finishedAt, receivedAtMs);
    else if (type === 'ResultProduced') occurredAtMs = parseTimeMs(provenance?.activityEndedAt, receivedAtMs);
    else if (type === 'TrainingEpochReported') occurredAtMs = parseTimeMs(rawBody.reportedAt, receivedAtMs);

    const occurredAt = new Date(occurredAtMs).toISOString();
    const processingLagMs = Math.max(0, Math.round(receivedAtMs - occurredAtMs));

    const base: NormalizedAnalyticsEvent = {
      eventId: meta.eventId,
      type,
      occurredAt,
      occurredAtMs,
      receivedAt,
      receivedAtMs,
      processingLagMs,
      ...(asString(rawBody.jobId) ? { jobId: asString(rawBody.jobId) } : {}),
      ...(asString(rawBody.batchId) ? { batchId: asString(rawBody.batchId) } : {}),
      ...(asString(rawBody.resultId) ? { resultId: asString(rawBody.resultId) } : {}),
      ...(asString(rawBody.modelVersionId) ? { modelVersionId: asString(rawBody.modelVersionId) } : {}),
      ...(actorAnonId ? { actorAnonId } : {}),
    };

    if (type === 'JobQueued') {
      const bins = asNumber(rawBody.spectrumBins);
      if (bins !== undefined) base.spectrumBins = Math.trunc(bins);
    } else if (type === 'InferenceCompleted') {
      const startedMs = parseTimeMs(rawBody.startedAt, occurredAtMs);
      base.inferenceDurationMs = Math.max(0, Math.round(occurredAtMs - startedMs));
      const oodScore = asNumber(rawBody.oodScore);
      const oodThreshold = asNumber(rawBody.oodThreshold);
      if (oodScore !== undefined) base.oodScore = oodScore;
      if (oodThreshold !== undefined) base.oodThreshold = oodThreshold;
      if (oodScore !== undefined && oodThreshold !== undefined) {
        base.isInDistribution = oodScore <= oodThreshold;
      }
      const sw = asString(rawBody.softwareVersion);
      if (sw) base.softwareVersion = sw;
      if (Array.isArray(rawBody.parameters)) base.parameterCount = rawBody.parameters.length;
    } else if (type === 'InferenceFailed') {
      base.errorSummary = redactSensitiveText(asString(rawBody.reason)) ?? 'Inference failed';
    } else if (type === 'ResultProduced') {
      if (typeof rawBody.isInDistribution === 'boolean') base.isInDistribution = rawBody.isInDistribution;
      const oodScore = asNumber(rawBody.oodScore);
      const oodThreshold = asNumber(rawBody.oodThreshold);
      if (oodScore !== undefined) base.oodScore = oodScore;
      if (oodThreshold !== undefined) base.oodThreshold = oodThreshold;
      const sw = asString(provenance?.softwareVersion);
      if (sw) base.softwareVersion = sw;
      if (Array.isArray(rawBody.parameters)) base.parameterCount = rawBody.parameters.length;
      const startedMs = parseTimeMs(provenance?.activityStartedAt, NaN);
      const endedMs = parseTimeMs(provenance?.activityEndedAt, NaN);
      if (Number.isFinite(startedMs) && Number.isFinite(endedMs) && endedMs >= startedMs) {
        base.inferenceDurationMs = Math.round(endedMs - startedMs);
      }
    } else if (type === 'ResultRejected') {
      base.errorSummary = redactSensitiveText(asString(rawBody.reason)) ?? 'Result rejected';
    } else if (type === 'TrainingEpochReported') {
      const runId = asString(rawBody.runId);
      const modelId = asString(rawBody.modelId);
      const epoch = asNumber(rawBody.epoch);
      const totalEpochs = asNumber(rawBody.totalEpochs);
      const trainNll = asNumber(rawBody.trainNll);
      const valNll = asNumber(rawBody.valNll);
      const bestValNll = asNumber(rawBody.bestValNll);
      const epochDurationMs = asNumber(rawBody.epochDurationMs);
      if (
        runId &&
        modelId &&
        epoch !== undefined &&
        totalEpochs !== undefined &&
        trainNll !== undefined &&
        valNll !== undefined &&
        bestValNll !== undefined &&
        epochDurationMs !== undefined
      ) {
        const safeRunId = runId
          .replace(EMAIL_RE, '[redacted-email]')
          .replace(BEARER_RE, 'Bearer [redacted]')
          .slice(0, 120);
        const safeModelId = modelId
          .replace(EMAIL_RE, '[redacted-email]')
          .replace(BEARER_RE, 'Bearer [redacted]')
          .slice(0, 120);
        base.training = {
          runId: safeRunId,
          modelId: safeModelId,
          epoch: Math.trunc(epoch),
          totalEpochs: Math.trunc(totalEpochs),
          trainNll,
          valNll,
          bestValNll,
          epochDurationMs,
        };
      }
    }

    return base;
  }
}

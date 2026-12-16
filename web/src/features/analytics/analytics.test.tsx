import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  analyticsApi,
  buildAnalyticsQuery,
  parseAnalyticsSse,
  streamAnalytics,
  type AnalyticsSnapshot,
  type AnalyticsStreamFrame,
} from '@/api/analytics';
import { configureClient } from '@/api/client';
import { AnalyticsPage } from '@/pages/analytics';
import { useAuth } from '@/stores/auth';
import { renderWithProviders } from '@/test/render';
import { backoffDelayMs } from './use-analytics-stream';

function makeSnapshot(overrides: Partial<AnalyticsSnapshot> = {}): AnalyticsSnapshot {
  const nowMs = Date.parse('2026-12-16T15:00:00.000Z');
  return {
    generatedAt: '2026-12-16T15:00:00.010Z',
    window: '5m',
    windowMs: 300_000,
    bucketMs: 10_000,
    filters: { modelVersionId: null, eventType: null, reliability: 'all' },
    live: { queueDepth: 2, inFlightJobs: 1 },
    summary: {
      eventsTotal: 4,
      eventsPerMin: 0.8,
      jobsQueued: 2,
      jobsStarted: 1,
      jobsCompleted: 1,
      jobsFailed: 0,
      resultsStored: 1,
      resultsRejected: 0,
      throughputJobsPerMin: 0.2,
      inferenceLatencyMs: { avg: 215, p50: 215, p95: 215, max: 215, samples: 1 },
      queueWaitMs: { avg: 14, p50: 14, p95: 14, max: 14, samples: 1 },
      endToEndLatencyMs: { avg: 260, p50: 260, p95: 260, max: 260, samples: 1 },
      oodRatePct: 0,
      oodFlaggedCount: 0,
      oodEvaluatedCount: 1,
      meanOodScore: 3.4,
      failureRatePct: 0,
    },
    buckets: [
      {
        bucketStart: '2026-12-16T14:59:50.000Z',
        bucketStartMs: nowMs - 10_000,
        events: 2,
        jobsQueued: 1,
        jobsCompleted: 1,
        jobsFailed: 0,
        oodFlagged: 0,
        avgInferenceMs: 210,
        p95InferenceMs: 210,
      },
      {
        bucketStart: '2026-12-16T15:00:00.000Z',
        bucketStartMs: nowMs,
        events: 2,
        jobsQueued: 1,
        jobsCompleted: 1,
        jobsFailed: 1,
        oodFlagged: 1,
        avgInferenceMs: 220,
        p95InferenceMs: 245,
      },
    ],
    byModelVersion: [
      {
        modelVersionId: '00000000-0000-4000-8000-000000000211',
        jobsQueued: 2,
        jobsCompleted: 1,
        jobsFailed: 0,
        oodFlagged: 0,
        oodEvaluated: 1,
        avgInferenceMs: 215,
        p95InferenceMs: 215,
      },
    ],
    trainingRuns: [],
    recentEvents: [
      {
        eventId: 'ev-1',
        type: 'InferenceCompleted',
        occurredAt: '2026-12-16T15:00:00.000Z',
        occurredAtMs: nowMs,
        receivedAt: '2026-12-16T15:00:00.008Z',
        receivedAtMs: nowMs + 8,
        processingLagMs: 8,
        jobId: 'aaaaaaaa-0000-4000-8000-000000000001',
        modelVersionId: '00000000-0000-4000-8000-000000000211',
        actorAnonId: 'anon_123456abcdef',
        inferenceDurationMs: 215,
        isInDistribution: true,
      },
    ],
    ...overrides,
  };
}

function makeControlledStream() {
  const encoder = new TextEncoder();
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
    },
  });
  return {
    stream,
    push(text: string) {
      controller.enqueue(encoder.encode(text));
    },
    close() {
      controller.close();
    },
  };
}

describe('Real-time analytics API, SSE parser, stream hook and page', () => {
  const origFetch = globalThis.fetch;

  beforeEach(() => {
    configureClient(
      () => 'test-jwt-token',
      () => undefined,
    );
    useAuth.setState({
      session: {
        token: 'test-jwt-token',
        userId: 'u-1',
        roles: ['researcher'],
        expiresAt: Date.now() + 60_000,
      },
      expired: false,
    });
  });

  afterEach(() => {
    globalThis.fetch = origFetch;
    vi.restoreAllMocks();
  });

  it('parses SSE frames, ignores heartbeats/damaged frames, builds queries and computes exponential backoff', () => {
    const snap = makeSnapshot();
    const raw =
      `: heartbeat 2026-12-16T15:00:00.000Z\n\n` +
      `event: snapshot\ndata: ${JSON.stringify({ type: 'snapshot', snapshot: snap })}\n\n` +
      `event: bad\ndata: {broken\n\n` +
      `event: update\ndata: {"type":"update"`;
    const parsed = parseAnalyticsSse(raw);
    expect(parsed.frames).toHaveLength(1);
    expect(parsed.frames[0].type).toBe('snapshot');
    expect(parsed.rest).toContain('{"type":"update"');

    expect(
      buildAnalyticsQuery({
        window: '1m',
        modelVersionId: 'mv-1',
        eventType: 'JobQueued',
        reliability: 'oodFlagged',
      }),
    ).toBe('window=1m&modelVersionId=mv-1&eventType=JobQueued&reliability=oodFlagged');

    expect(backoffDelayMs(1, 1000, 30_000, 0)).toBe(1000);
    expect(backoffDelayMs(3, 1000, 30_000, 0)).toBe(4000);
    expect(backoffDelayMs(10, 1000, 30_000, 0)).toBe(30_000);
  });

  it('streamAnalytics sends Authorization Bearer header and calls REST snapshot & diagnostics wrappers', async () => {
    const snap = makeSnapshot();
    const seenHeaders: string[] = [];
    const seenUrls: string[] = [];
    const controlled = makeControlledStream();

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      seenUrls.push(url);
      const h = new Headers(init?.headers);
      seenHeaders.push(h.get('authorization') ?? '');
      if (url.includes('/v1/stream')) {
        return new Response(controlled.stream, {
          status: 200,
          headers: { 'content-type': 'text/event-stream' },
        });
      }
      return new Response(JSON.stringify(snap), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    await analyticsApi.snapshot({ window: '5m' });
    await analyticsApi.diagnostics();
    expect(seenUrls).toContain('/api/analytics/v1/snapshot?window=5m');
    expect(seenUrls).toContain('/api/analytics/v1/diagnostics');

    const received: AnalyticsStreamFrame[] = [];
    const ac = new AbortController();
    const done = streamAnalytics({ window: '5m' }, (f) => received.push(f), ac.signal);
    controlled.push(`event: snapshot\ndata: ${JSON.stringify({ type: 'snapshot', snapshot: snap })}\n\n`);
    controlled.close();
    await done;
    expect(received).toHaveLength(1);
    expect(seenHeaders.every((h) => h === 'Bearer test-jwt-token')).toBe(true);
  });

  it('AnalyticsPage updates dynamically over SSE without reload, handles pause/resume and filter switches', async () => {
    const controlled = makeControlledStream();
    const snap1 = makeSnapshot();
    const snap2 = makeSnapshot({
      live: { queueDepth: 0, inFlightJobs: 0 },
      summary: {
        ...snap1.summary,
        eventsTotal: 5,
        jobsCompleted: 2,
        inferenceLatencyMs: { avg: 250, p50: 250, p95: 285, max: 285, samples: 2 },
      },
      trainingRuns: [
        {
          runId: 'run-unit-1',
          modelId: 'M4-flow0',
          latestEpoch: 2,
          totalEpochs: 10,
          progressPct: 20,
          latestTrainNll: -1.7,
          latestValNll: -1.55,
          bestValNll: -1.55,
          lastEpochDurationMs: 280,
          updatedAt: '2026-12-16T15:00:02.000Z',
          history: [
            {
              epoch: 1,
              trainNll: -1.2,
              valNll: -1.1,
              bestValNll: -1.1,
              epochDurationMs: 300,
              reportedAt: '2026-12-16T15:00:00.000Z',
            },
            {
              epoch: 2,
              trainNll: -1.7,
              valNll: -1.55,
              bestValNll: -1.55,
              epochDurationMs: 280,
              reportedAt: '2026-12-16T15:00:02.000Z',
            },
          ],
        },
      ],
      recentEvents: [
        {
          eventId: 'ev-2',
          type: 'InferenceFailed',
          occurredAt: '2026-12-16T15:00:01.000Z',
          occurredAtMs: Date.parse('2026-12-16T15:00:01.000Z'),
          receivedAt: '2026-12-16T15:00:01.005Z',
          receivedAtMs: Date.parse('2026-12-16T15:00:01.005Z'),
          processingLagMs: 5,
          jobId: 'bbbbbbbb-0000-4000-8000-000000000002',
          actorAnonId: 'anon_fedcba654321',
          errorSummary: 'worker timeout',
        },
        ...snap1.recentEvents,
      ],
      staffDiagnostics: {
        brokerConnected: true,
        redisState: 'connected',
        activeSseClients: 3,
        maxSseClients: 200,
        deadLetteredInvalid: 0,
        deadLetteredExhausted: 0,
        deduplicatedEvents: 1,
        droppedSlowClients: 0,
        pubsubPublished: 5,
        pubsubReceived: 2,
        recentErrors: [],
      },
    });

    let streamCalls = 0;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/catalog/model-versions')) {
        return new Response(JSON.stringify([]), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (url.includes('/analytics/v1/stream')) {
        streamCalls += 1;
        if (streamCalls === 1) {
          return new Response(controlled.stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
        }
        return new Response(`event: snapshot\ndata: ${JSON.stringify({ type: 'snapshot', snapshot: snap2 })}\n\n`, {
          status: 200,
          headers: { 'content-type': 'text/event-stream' },
        });
      }
      return new Response(JSON.stringify({}), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;

    renderWithProviders(<AnalyticsPage />);

    act(() => {
      controlled.push(`event: snapshot\ndata: ${JSON.stringify({ type: 'snapshot', snapshot: snap1 })}\n\n`);
    });

    await waitFor(() => expect(screen.getByText('Live')).toBeInTheDocument());
    expect(screen.getByText('anon_123456abcdef')).toBeInTheDocument();

    // Push a live SSE update without reload and verify KPI + training curve + staff diagnostics update.
    act(() => {
      controlled.push(
        `event: update\ndata: ${JSON.stringify({ type: 'update', event: snap2.recentEvents[0], snapshot: snap2 })}\n\n`,
      );
    });

    await waitFor(() => expect(screen.getByText('anon_fedcba654321')).toBeInTheDocument());
    expect(screen.getByText(/M4-flow0/)).toBeInTheDocument();
    expect(screen.getByText('Operational stream diagnostics')).toBeInTheDocument();

    // Pause and resume UI toggle
    fireEvent.click(screen.getByRole('button', { name: 'Pause UI' }));
    expect(screen.getByRole('button', { name: 'Resume UI' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Resume UI' }));

    // Changing sliding window reopens stream with new query parameter
    fireEvent.change(screen.getByLabelText('Sliding window'), { target: { value: '15m' } });
    await waitFor(() => expect(streamCalls).toBeGreaterThanOrEqual(2));

    act(() => {
      controlled.close();
    });
  });

  it('AnalyticsPage shows explicit unavailable banner when stream fails and recovers via Reconnect', async () => {
    let calls = 0;
    const controlled = makeControlledStream();
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/catalog/model-versions')) {
        return new Response(JSON.stringify([]), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (url.includes('/analytics/v1/stream')) {
        calls += 1;
        if (calls === 1) {
          return new Response(JSON.stringify({ message: 'Analytics unavailable' }), {
            status: 503,
            headers: { 'content-type': 'application/json', 'retry-after': '10' },
          });
        }
        return new Response(controlled.stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
      }
      return new Response(JSON.stringify({}), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;

    renderWithProviders(<AnalyticsPage />);
    await waitFor(() => expect(screen.getByText('Live data is currently unavailable')).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: 'Reconnect now' }));
    act(() => {
      controlled.push(`event: snapshot\ndata: ${JSON.stringify({ type: 'snapshot', snapshot: makeSnapshot() })}\n\n`);
    });
    await waitFor(() => expect(screen.getByText('Live')).toBeInTheDocument());
    expect(screen.queryByText('Live data is currently unavailable')).not.toBeInTheDocument();

    // Browser offline event switches status immediately to Connection lost; online recovers cleanly without stale-controller race.
    const recovered = makeControlledStream();
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/analytics/v1/stream')) {
        return new Response(recovered.stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
      }
      return new Response(JSON.stringify([]), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;

    act(() => {
      window.dispatchEvent(new Event('offline'));
    });
    await waitFor(() => expect(screen.getByText('Connection lost')).toBeInTheDocument());

    act(() => {
      window.dispatchEvent(new Event('online'));
      recovered.push(`event: snapshot\ndata: ${JSON.stringify({ type: 'snapshot', snapshot: makeSnapshot() })}\n\n`);
    });
    await waitFor(() => expect(screen.getByText('Live')).toBeInTheDocument());
    expect(screen.queryByText('Live data is currently unavailable')).not.toBeInTheDocument();

    act(() => {
      controlled.close();
      recovered.close();
    });
  });

  it('automatically detects stream drop and auto-reconnects to Live without any user click, plus heartbeat stall watchdog', async () => {
    const firstStream = makeControlledStream();
    const secondStream = makeControlledStream();
    let streamCalls = 0;

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/catalog/model-versions')) {
        return new Response(JSON.stringify([]), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (url.includes('/analytics/v1/stream')) {
        streamCalls += 1;
        if (streamCalls === 1) {
          return new Response(firstStream.stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
        }
        if (streamCalls === 2) {
          return new Response(JSON.stringify({ message: 'The analytics service is temporarily unavailable.' }), {
            status: 503,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response(secondStream.stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
      }
      return new Response(JSON.stringify({}), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;

    renderWithProviders(<AnalyticsPage />);

    act(() => {
      firstStream.push(`event: snapshot\ndata: ${JSON.stringify({ type: 'snapshot', snapshot: makeSnapshot() })}\n\n`);
    });
    await waitFor(() => expect(screen.getByText('Live')).toBeInTheDocument());

    // Simulate backend stop: server closes SSE stream -> unavailable banner appears with ZERO clicks.
    act(() => {
      firstStream.close();
    });
    await waitFor(() => expect(screen.getByText('Live data is currently unavailable')).toBeInTheDocument());

    // Wait for automatic retry to hit 503 (call 2) and then reconnect automatically on call 3 with ZERO clicks.
    await waitFor(() => expect(streamCalls).toBeGreaterThanOrEqual(3), { timeout: 6000 });
    act(() => {
      secondStream.push(`event: snapshot\ndata: ${JSON.stringify({ type: 'snapshot', snapshot: makeSnapshot() })}\n\n`);
    });
    await waitFor(() => expect(screen.getByText('Live')).toBeInTheDocument());
    expect(screen.queryByText('Live data is currently unavailable')).not.toBeInTheDocument();

    act(() => {
      secondStream.close();
    });

    // Heartbeat stall watchdog: silent hung stream rejects automatically without waiting forever.
    const silent = makeControlledStream();
    globalThis.fetch = vi.fn(async () => {
      return new Response(silent.stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    }) as typeof fetch;
    const ac = new AbortController();
    await expect(
      streamAnalytics({ window: '5m' }, () => undefined, ac.signal, { connectTimeoutMs: 500, stallTimeoutMs: 60 }),
    ).rejects.toThrow(/heartbeat timed out/i);
  });
});

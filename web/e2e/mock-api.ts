import type { Page, Route } from '@playwright/test';

/**
 * Mocked API for the interface tests: invented data in the shape of the real API (docs/api). The tests need no
 * backend; the services are checked by scripts/e2e.sh. Unknown calls answer 501, so a missing mock fails the test.
 */
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
export const tokenFor = (roles: string[], sub = 'u-1') =>
  `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub, roles, exp: Math.floor(Date.now() / 1000) + 3600 })}.signature`;

export const MV = '00000000-0000-4000-8000-000000000211';
export const MV_NC = '00000000-0000-4000-8000-000000000212';
export const R1 = 'aaaaaaaa-0000-4000-8000-000000000001';
export const R2 = 'bbbbbbbb-0000-4000-8000-000000000002';
export const GRID = [1.0, 1.9, 2.8, 3.7, 4.6, 5.5, 6.4, 7.3];

const USERS: Record<string, { sub: string; fullName: string; roles: string[] }> = {
  'tom.novak@example.org': { sub: 'u-tom', fullName: 'Tom Novak', roles: ['researcher'] },
  'anna.weber@example.org': { sub: 'u-anna', fullName: 'Anna Weber', roles: ['curator'] },
  'admin@example.org': { sub: 'u-admin', fullName: 'Ada Admin', roles: ['admin'] },
};
const parameters = [
  { id: 1, code: 'temperature', name: 'Atmospheric temperature', unit: 'K' },
  { id: 2, code: 'log_h2o', name: 'Water abundance', unit: 'log10 mixing ratio' },
];
const dataset = (name: string, licence: string, allowed: boolean) => ({
  id: `d-${licence}`,
  code: licence.toLowerCase(),
  name,
  sourceUrl: 'https://example.org/dataset',
  licence: { code: licence, name: licence, url: 'https://example.org/licence', commercialUseAllowed: false },
  redistributionAllowed: allowed,
  derivedExportAllowed: allowed,
});
const model = (id: string, name: string, ds: ReturnType<typeof dataset>) => ({
  id,
  model: name,
  stage: 2,
  version: '0.1.0',
  status: 'active',
  calibrationPassed: true,
  artifactSha256: 'c'.repeat(64),
  trainedOn: ds,
  trainedOnDatasetVersionId: '00000000-0000-4000-8000-000000000111',
  trainedOnDatasetVersionLabel: 'test-1',
  parameters,
});
const MODELS = [
  model(MV, 'surrogate', dataset('ABC database', 'CC-BY-4.0', true)),
  model(MV_NC, 'pipeline', dataset('ADC 2025', 'CC-BY-NC-4.0', false)),
];

export const result = (
  id: string,
  visibility: string,
  inDistribution = true,
  modelVersionId = MV,
  owner = 'u-tom',
) => ({
  id,
  jobId: 'job-1',
  modelVersionId,
  isInDistribution: inDistribution,
  oodScore: inDistribution ? 0.8 : 9.4,
  oodThreshold: 3,
  oodReason: inDistribution ? undefined : 'transit depth outside the training range',
  visibility,
  createdAt: '2026-11-20T10:00:00Z',
  sharedAt: visibility === 'private' ? undefined : '2026-11-21T10:00:00Z',
  parameters: [
    { parameterId: 1, median: 1220, ci68Low: 1130, ci68High: 1310, ci95Low: 1040, ci95High: 1400 },
    { parameterId: 2, median: -3.6, ci68Low: -4, ci68High: -3.2, ci95Low: -4.4, ci95High: -2.8 },
  ],
  provenance: {
    spectrumSha256: 'a'.repeat(64),
    spectrumSource: 'Simulation, test data',
    reductionPipeline: 'none: forward model',
    targetName: 'Test planet a',
    modelArtifactSha256: 'c'.repeat(64),
    datasetVersionId: '00000000-0000-4000-8000-000000000111',
    softwareVersion: 'stub-0.1.0',
    activityStartedAt: '2026-11-20T10:00:00Z',
    activityEndedAt: '2026-11-20T10:00:00.400Z',
    agentUserId: owner,
    agentService: 'retrieval-service',
  },
});

export interface MockOptions {
  /** Answer every authenticated call with 401 after the first n calls (expired session). */
  expireAfter?: number;
  /** The first POST /retrieval/jobs answers 503 (inference service not available). */
  failFirstJob?: boolean;
  /** The first run of the job ends as failed (inference down while it runs); after Retry it succeeds. */
  failFirstRun?: boolean;
  /** Shared results in the registry. */
  registry?: ReturnType<typeof result>[];
  /** Answer POST /assistant/v1/chat/stream with HTTP 429 and Retry-After: 9. */
  assistantRateLimit?: boolean;
  /** Answer the first GET /analytics/v1/stream with HTTP 503 so reconnect recovery is tested. */
  analyticsFailFirst?: boolean;
}
export interface MockState {
  jobPolls: number;
  exportBodies: unknown[];
  batchBody?: unknown;
  failedOnce?: boolean;
  jobPosts: number;
  calls: string[];
}

/** Routes every /api call of the page to the mock. */
export async function mockApi(page: Page, opts: MockOptions = {}): Promise<MockState> {
  const state: MockState = { jobPolls: 0, jobPosts: 0, exportBodies: [], calls: [] };
  let authed = 0;
  let analyticsStreamCalls = 0;
  const json = (route: Route, body: unknown, status = 200) =>
    route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  const registry = opts.registry ?? [result(R1, 'shared'), result(R2, 'public', false, MV_NC, 'u-lea')];
  const sessions: { id: string; title: string; created_at: string }[] = [];
  const profile = {
    settings: { formality: 'neutral', length: 'medium', level: 'intermediate' },
    facts: ['Hot Jupiters'],
  };
  const assistantAnswer = {
    sessionId: 'sess-e2e-1',
    messageId: 42,
    answer:
      'The ABC neural surrogate uses a 5-flow Conditional MAF ensemble with Mahalanobis OOD threshold 11.65 [S1].',
    language: 'en',
    intent: 'methods',
    outcome: 'ok',
    sources: [
      {
        label: 'S1',
        title: 'Model card (docs/ml/model-card.md)',
        section: 'OOD reliability flag',
        page: null,
        kind: 'platform-doc',
        licence: 'MIT (own work of the repository)',
        source: 'docs/ml/model-card.md',
      },
    ],
    tools: [],
    model: 'gemini-3-flash-preview',
    fallbackFrom: null,
    degraded: null,
    warnings: [],
    cached: false,
    latencyMs: 620,
  };
  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace(/^\/api/, '');
    const m = req.method();
    state.calls.push(`${m} ${path}${url.search}`);
    const token = (req.headers()['authorization'] ?? '').replace('Bearer ', '');
    const sub = token ? JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()).sub : undefined;
    const user = Object.values(USERS).find((u) => u.sub === sub);

    if (m === 'POST' && path === '/identity/auth/login') {
      const { email } = req.postDataJSON();
      const u = USERS[email];
      if (!u)
        return json(
          route,
          { statusCode: 401, error: 'UNAUTHORIZED', message: 'E-mail or password is not correct' },
          401,
        );
      return json(route, { accessToken: tokenFor(u.roles, u.sub), expiresIn: 3600 });
    }
    if (path === '/catalog/parameters') return json(route, parameters);
    if (path.startsWith('/registry/public/results/'))
      return json(route, { ...registry[1], provenance: { ...registry[1].provenance, agentUserId: undefined } });
    if (opts.expireAfter !== undefined && token && ++authed > opts.expireAfter)
      return json(route, { statusCode: 401, error: 'UNAUTHORIZED', message: 'The token has expired' }, 401);

    if (path === '/identity/users/me' && user)
      return json(route, {
        id: user.sub,
        email: Object.keys(USERS).find((e) => USERS[e] === user),
        fullName: user.fullName,
        roles: user.roles,
        createdAt: '2026-11-01T00:00:00Z',
      });
    if (m === 'POST' && path === '/identity/users/me/delete')
      return req.postDataJSON().password === 'Test-password-1'
        ? json(route, { message: 'Your account has been deleted.' })
        : json(route, { statusCode: 403, error: 'FORBIDDEN', message: 'The password is not correct' }, 403);
    if (path === '/catalog/model-versions') return json(route, MODELS);
    const mv = MODELS.find((x) => path === `/catalog/model-versions/${x.id}`);
    if (mv) return json(route, mv);
    if (path === '/catalog/datasets')
      return json(
        route,
        MODELS.map((x) => x.trainedOn),
      );
    if (path === '/retrieval/grid')
      return json(route, {
        code: 'demo-8',
        bins: GRID.map((w, i) => ({ binIndex: i, wavelengthUm: w })),
        maxFileBytes: 104857600,
      });
    if (m === 'POST' && path === '/retrieval/spectra') {
      const body = req.postDataBuffer()?.toString('utf8') ?? '';
      if (body.includes('server_rejects.csv'))
        return json(
          route,
          { statusCode: 422, error: 'UNPROCESSABLE_ENTITY', message: 'Row 4: depth must be between 0 and 1.' },
          422,
        );
      return json(
        route,
        {
          id: 'sp-1',
          fileName: 'planet.csv',
          checksumSha256: 'a'.repeat(64),
          grid: 'demo-8',
          bins: 8,
          uploadedAt: '2026-11-20T10:00:00Z',
          source: 'Simulation, test data',
          reductionPipeline: 'none: forward model',
          targetName: 'Test planet a',
        },
        201,
      );
    }
    if (m === 'POST' && path === '/retrieval/jobs' && opts.failFirstJob && !state.failedOnce) {
      state.failedOnce = true;
      return json(route, { statusCode: 503, error: 'SERVICE_UNAVAILABLE', message: 'inference answered 503' }, 503);
    }
    if (m === 'POST' && path === '/retrieval/jobs') {
      state.jobPosts += 1;
      state.jobPolls = 0;
    }
    if (m === 'POST' && path === '/retrieval/jobs')
      return json(
        route,
        { id: 'job-1', spectrumId: 'sp-1', modelVersionId: MV, status: 'queued', submittedAt: '2026-11-20T10:00:00Z' },
        201,
      );
    if (path === '/retrieval/jobs/job-1') {
      state.jobPolls += 1;
      return json(route, {
        id: 'job-1',
        spectrumId: 'sp-1',
        modelVersionId: MV,
        status:
          opts.failFirstRun && state.jobPosts === 1
            ? state.jobPolls < 2
              ? 'running'
              : 'failed'
            : state.jobPolls < 2
              ? 'running'
              : 'succeeded',
        ...(opts.failFirstRun && state.jobPosts === 1 && state.jobPolls >= 2
          ? { error: 'inference answered 503', finishedAt: '2026-11-20T10:00:02Z' }
          : {}),
        submittedAt: '2026-11-20T10:00:00Z',
      });
    }
    if (path === '/retrieval/jobs/job-1/spectrum')
      return json(route, {
        id: 'sp-1',
        fileName: 'planet.csv',
        checksumSha256: 'a'.repeat(64),
        grid: 'demo-8',
        bins: 8,
        uploadedAt: '2026-11-20T10:00:00Z',
        source: 'Simulation, test data',
        reductionPipeline: 'none: forward model',
        targetName: 'Test planet a',
        points: GRID.map((w, i) => ({ wavelengthUm: w, depth: 0.0145 + i * 1e-4, depthErr: 4e-5 })),
      });
    const batch = {
      id: 'b0b0b0b0-0000-4000-8000-000000000001',
      label: 'Survey',
      submittedAt: '2026-11-20T10:00:00Z',
      jobsTotal: 1,
      jobsSucceeded: 1,
      jobsFailed: 0,
      jobsOpen: 0,
    };
    if (m === 'POST' && path === '/retrieval/batches') {
      state.batchBody = req.postDataJSON();
      return json(
        route,
        { ...batch, label: (state.batchBody as { label: string }).label, jobsOpen: 1, jobsSucceeded: 0 },
        201,
      );
    }
    if (path === `/retrieval/batches/${batch.id}`) return json(route, batch);
    if (path === '/retrieval/batches') return json(route, [batch]);
    if (path === '/registry/results')
      return json(
        route,
        user?.roles.includes('researcher') ? { total: 1, items: [result(R1, 'private')] } : { total: 0, items: [] },
      );
    if (path === `/registry/results/${R1}`)
      return json(route, result(R1, user?.roles.includes('researcher') ? 'private' : 'shared'));
    if (path.startsWith('/registry/results/'))
      return json(route, { statusCode: 404, error: 'NOT_FOUND', message: 'No such result' }, 404);
    if (path === '/registry/registry/results') {
      const q = url.searchParams.get('q');
      const target = url.searchParams.get('target')?.toLowerCase();
      const items = registry.filter(
        (r) => (!q || r.id.startsWith(q)) && (!target || r.provenance.targetName.toLowerCase().startsWith(target)),
      );
      return json(route, { total: items.length, items });
    }
    if (m === 'POST' && path === '/registry/exports') {
      const body = req.postDataJSON();
      state.exportBodies.push(body);
      return json(
        route,
        {
          id: `ex-${body.format}`,
          included: [R1],
          refused: [{ resultId: R2, reason: 'The terms of ADC 2025 do not allow export of derived results' }],
          mediaType: 'text/plain',
          content: 'x\n',
        },
        201,
      );
    }
    if (m === 'GET' && path === '/assistant/v1/sessions') return json(route, { sessions });
    if (m === 'GET' && path === '/assistant/v1/sessions/sess-e2e-1')
      return json(route, {
        id: 'sess-e2e-1',
        title: 'OOD threshold question',
        messages: [
          { id: 41, role: 'user', content: 'What is the OOD threshold?', meta: {}, createdAt: '2026-12-15T12:00:00Z' },
          {
            id: 42,
            role: 'assistant',
            content: assistantAnswer.answer,
            meta: assistantAnswer,
            createdAt: '2026-12-15T12:00:01Z',
          },
        ],
      });
    if (m === 'DELETE' && path.startsWith('/assistant/v1/sessions/')) {
      const sid = path.split('/').pop();
      const idx = sessions.findIndex((s) => s.id === sid);
      if (idx >= 0) sessions.splice(idx, 1);
      return route.fulfill({ status: 204, body: '' });
    }
    if (m === 'GET' && path === '/assistant/v1/profile') return json(route, profile);
    if (m === 'PUT' && path === '/assistant/v1/profile') {
      const body = req.postDataJSON();
      if (body.settings) Object.assign(profile.settings, body.settings);
      return json(route, profile);
    }
    if (m === 'DELETE' && path === '/assistant/v1/profile') {
      sessions.length = 0;
      profile.facts = [];
      return json(route, { sessionsDeleted: 1 });
    }
    if (m === 'POST' && path === '/assistant/v1/feedback') return json(route, { status: 'ok' });
    if (m === 'POST' && path === '/assistant/v1/chat/stream') {
      if (opts.assistantRateLimit) {
        return route.fulfill({
          status: 429,
          headers: { 'content-type': 'application/json', 'retry-after': '9' },
          body: JSON.stringify({
            statusCode: 429,
            error: 'TOO_MANY_REQUESTS',
            message: 'Too many questions. Please wait before asking again.',
          }),
        });
      }
      if (!sessions.some((s) => s.id === 'sess-e2e-1')) {
        sessions.unshift({ id: 'sess-e2e-1', title: 'OOD threshold question', created_at: '2026-12-15T12:00:00Z' });
      }
      const reqBody = req.postDataJSON() as {
        message?: string;
        image?: { mediaType: string; data: string; filename?: string };
      };
      const responsePayload = reqBody.image
        ? {
            ...assistantAnswer,
            intent: 'image_analysis',
            answer:
              'The attached spectrum plot shows transit depth across wavelength bins [I1] and aligns with the ABC surrogate documentation [S1].',
            image: {
              mediaType: reqBody.image.mediaType,
              bytes: Math.floor((reqBody.image.data.length * 3) / 4),
              width: 640,
              height: 480,
              filename: reqBody.image.filename || 'image.png',
            },
          }
        : assistantAnswer;
      const events = [
        { type: 'status', stage: 'searching', sessionId: 'sess-e2e-1' },
        { type: 'token', text: responsePayload.answer.slice(0, 24) },
        { type: 'done', response: responsePayload },
      ];
      return route.fulfill({
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
        body: events.map((e) => `event: e\ndata: ${JSON.stringify(e)}\n\n`).join(''),
      });
    }
    if (m === 'GET' && (path === '/analytics/v1/snapshot' || path === '/analytics/v1/stream')) {
      const win = (url.searchParams.get('window') ?? '5m') as '1m' | '5m' | '15m';
      const isStaff = Boolean(user?.roles.includes('curator') || user?.roles.includes('admin'));
      const nowMs = Date.parse('2026-12-16T15:00:00.000Z');
      const bucketMs = win === '15m' ? 30_000 : 10_000;
      const windowMs = win === '1m' ? 60_000 : win === '15m' ? 900_000 : 300_000;
      const count = Math.round(windowMs / bucketMs);
      const buckets = Array.from({ length: count }, (_, i) => {
        const ms = nowMs - (count - 1 - i) * bucketMs;
        const last = i === count - 1;
        return {
          bucketStart: new Date(ms).toISOString(),
          bucketStartMs: ms,
          events: last ? 3 : 0,
          jobsQueued: last ? 1 : 0,
          jobsCompleted: last ? 1 : 0,
          jobsFailed: 0,
          oodFlagged: 0,
          avgInferenceMs: last ? 240 : null,
          p95InferenceMs: last ? 240 : null,
        };
      });
      const sampleEvent = {
        eventId: 'ev-e2e-1',
        type: 'InferenceCompleted',
        occurredAt: '2026-12-16T15:00:00.000Z',
        occurredAtMs: nowMs,
        receivedAt: '2026-12-16T15:00:00.012Z',
        receivedAtMs: nowMs + 12,
        processingLagMs: 12,
        jobId: 'aaaaaaaa-0000-4000-8000-000000000099',
        modelVersionId: MV,
        actorAnonId: 'anon_a1b2c3d4e5f6',
        inferenceDurationMs: 240,
        isInDistribution: true,
        oodScore: 4.1,
        oodThreshold: 11.65,
        softwareVersion: 'surrogate-maf5-0.1.0',
      };
      const snap = {
        generatedAt: '2026-12-16T15:00:00.015Z',
        window: win,
        windowMs,
        bucketMs,
        filters: {
          modelVersionId: url.searchParams.get('modelVersionId'),
          eventType: url.searchParams.get('eventType'),
          reliability: url.searchParams.get('reliability') ?? 'all',
        },
        live: { queueDepth: 1, inFlightJobs: 1 },
        summary: {
          eventsTotal: 3,
          eventsPerMin: win === '1m' ? 3 : 0.6,
          jobsQueued: 2,
          jobsStarted: 2,
          jobsCompleted: 1,
          jobsFailed: 0,
          resultsStored: 1,
          resultsRejected: 0,
          throughputJobsPerMin: win === '1m' ? 1 : 0.2,
          inferenceLatencyMs: { avg: 240, p50: 240, p95: 240, max: 240, samples: 1 },
          queueWaitMs: { avg: 18, p50: 18, p95: 18, max: 18, samples: 1 },
          endToEndLatencyMs: { avg: 295, p50: 295, p95: 295, max: 295, samples: 1 },
          oodRatePct: 0,
          oodFlaggedCount: 0,
          oodEvaluatedCount: 1,
          meanOodScore: 4.1,
          failureRatePct: 0,
        },
        buckets,
        byModelVersion: [
          {
            modelVersionId: MV,
            jobsQueued: 2,
            jobsCompleted: 1,
            jobsFailed: 0,
            oodFlagged: 0,
            oodEvaluated: 1,
            avgInferenceMs: 240,
            p95InferenceMs: 240,
          },
        ],
        trainingRuns: [
          {
            runId: 'run-abc-e2e',
            modelId: 'M4-flow0',
            latestEpoch: 2,
            totalEpochs: 10,
            progressPct: 20,
            latestTrainNll: -1.62,
            latestValNll: -1.48,
            bestValNll: -1.48,
            lastEpochDurationMs: 310,
            updatedAt: '2026-12-16T15:00:00.000Z',
            history: [
              {
                epoch: 1,
                trainNll: -1.1,
                valNll: -1.05,
                bestValNll: -1.05,
                epochDurationMs: 320,
                reportedAt: '2026-12-16T14:59:58.000Z',
              },
              {
                epoch: 2,
                trainNll: -1.62,
                valNll: -1.48,
                bestValNll: -1.48,
                epochDurationMs: 310,
                reportedAt: '2026-12-16T15:00:00.000Z',
              },
            ],
          },
        ],
        recentEvents: [sampleEvent],
        ...(isStaff
          ? {
              staffDiagnostics: {
                brokerConnected: true,
                redisState: 'connected',
                activeSseClients: 2,
                maxSseClients: 200,
                deadLetteredInvalid: 0,
                deadLetteredExhausted: 0,
                deduplicatedEvents: 1,
                droppedSlowClients: 0,
                pubsubPublished: 3,
                pubsubReceived: 0,
                recentErrors: [],
              },
            }
          : {}),
      };
      if (path === '/analytics/v1/snapshot') return json(route, snap);
      analyticsStreamCalls += 1;
      if (opts.analyticsFailFirst && analyticsStreamCalls === 1) {
        return json(
          route,
          {
            statusCode: 503,
            error: 'SERVICE_UNAVAILABLE',
            message: 'The analytics service is temporarily unavailable.',
          },
          503,
        );
      }
      const frames = [
        `event: snapshot\ndata: ${JSON.stringify({ type: 'snapshot', snapshot: snap })}\n\n`,
        `event: update\ndata: ${JSON.stringify({ type: 'update', event: sampleEvent, snapshot: snap })}\n\n`,
      ];
      return route.fulfill({
        status: 200,
        headers: { 'content-type': 'text/event-stream; charset=utf-8' },
        body: frames.join(''),
      });
    }
    return json(route, { statusCode: 501, message: `Not mocked: ${m} ${path}` }, 501);
  });
  return state;
}

export async function signIn(page: Page, email = 'tom.novak@example.org') {
  await page.goto('/sign-in');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Password', { exact: true }).fill('Test-password-1');
  await page.getByRole('button', { name: 'Sign in' }).click();
}

/** The fields next to the file (BA US-5.1), equal to what the mock stores. */
export async function fillDetails(page: Page) {
  await page.getByLabel('Source').fill('Simulation, test data');
  await page.getByLabel('Reduction pipeline').fill('none: forward model');
  await page.getByLabel('Target (optional)').fill('Test planet a');
}

export const csv = (name: string, rows = GRID.map((w) => `${w},0.0145,0.00004`)) => ({
  name,
  mimeType: 'text/csv',
  buffer: Buffer.from(['wavelength_um,depth,depth_err', ...rows].join('\n')),
});

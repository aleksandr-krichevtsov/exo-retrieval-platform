import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import type { JsonLogger } from './logger';

/*
 * Log shipping to Grafana Loki. The logger reads LOKI_URL when it is loaded, so it is loaded here after a stand-in for
 * Loki is listening. What matters: the format of the push API, and that a Loki that fails never disturbs the service.
 */

interface Push {
  url?: string;
  streams: { stream: Record<string, string>; values: [string, string][] }[];
}

let loki: Server;
let logger: JsonLogger;
let status = 204;
let pushes: Push[] = [];
const original = [process.stdout.write.bind(process.stdout), process.stderr.write.bind(process.stderr)] as const;
let printed: { out: string[]; err: string[] };

/** Runs `fn` while stdout and stderr are kept in `printed` instead of being shown. */
function quietly(fn: () => void): void {
  process.stdout.write = ((s: string) => printed.out.push(s)) as never;
  process.stderr.write = ((s: string) => printed.err.push(s)) as never;
  try {
    fn();
  } finally {
    process.stdout.write = original[0] as never;
    process.stderr.write = original[1] as never;
  }
}

async function until(condition: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 400 && !condition(); i++) await new Promise((r) => setTimeout(r, 10));
  assert.ok(condition(), `not seen within 4 s: ${what}`);
}

before(async () => {
  loki = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      pushes.push({ url: req.url, ...JSON.parse(body) });
      res.writeHead(status).end();
    });
  });
  await new Promise<void>((ok) => loki.listen(0, '127.0.0.1', ok));
  process.env.LOKI_URL = `http://127.0.0.1:${(loki.address() as AddressInfo).port}/`;
  process.env.LOG_LEVEL = 'info';
  logger = new (await import('./logger.js')).JsonLogger('unit');
});
beforeEach(() => {
  pushes = [];
  printed = { out: [], err: [] };
});
after(() => {
  loki.closeAllConnections();
  loki.close();
});

test('lines are pushed in one batch, grouped by level, with the time in nanoseconds; debug is below the level', async () => {
  quietly(() => {
    logger.log('one', 'Ctx');
    logger.warn('two');
    logger.log({ three: 3 });
    logger.debug('hidden');
    logger.verbose('hidden too');
  });
  await until(() => pushes.length > 0, 'a push');
  assert.equal(pushes.length, 1);
  assert.equal(pushes[0].url, '/loki/api/v1/push', 'the slash at the end of LOKI_URL is not doubled');
  const byLevel = Object.fromEntries(pushes[0].streams.map((s) => [s.stream.level, s]));
  assert.deepEqual(Object.keys(byLevel).sort(), ['info', 'warn']);
  assert.deepEqual(byLevel.info.stream, { app: 'exo-retrieval', service: 'unit', level: 'info' });
  assert.deepEqual(
    byLevel.info.values.map(([, line]) => JSON.parse(line).message),
    ['one', '{"three":3}'],
  );
  assert.match(byLevel.warn.values[0][0], /^\d{19}$/);
  assert.deepEqual(
    [...printed.out, ...printed.err].map((l) => l.trim()).sort(),
    [...pushes[0].streams.flatMap((s) => s.values.map(([, line]) => line))].sort(),
  );
});

test('500 lines are pushed at once, without waiting for the next flush of the second', async () => {
  quietly(() => logger.log('marks the moment of a regular flush'));
  await until(() => pushes.length === 1, 'the regular flush');
  const flushed = Date.now(); // the next regular flush comes one second later
  quietly(() => {
    for (let i = 0; i < 500; i++) logger.log(`line ${i}`);
  });
  await until(() => pushes.length === 2, 'the full batch');
  assert.ok(Date.now() - flushed < 800, 'the full batch did not wait for the regular flush');
  assert.equal(pushes[1].streams[0].values.length, 500);
});

test('when Loki refuses or cannot be reached, the line is still printed and nothing is thrown or sent again', async () => {
  status = 500;
  quietly(() => logger.error('refused', 'stack', 'Ctx'));
  await until(() => pushes.length > 0, 'the refused push');
  assert.equal(JSON.parse(printed.err[0]).message, 'refused');
  status = 204;
  await new Promise((r) => setTimeout(r, 1200)); // one regular flush, which Loki would accept
  assert.equal(pushes.length, 1, 'the refused batch was dropped, not repeated');

  loki.closeAllConnections();
  await new Promise((ok) => loki.close(ok));
  quietly(() => logger.error('unreachable'));
  await new Promise((r) => setTimeout(r, 1200)); // one flush interval
  assert.equal(JSON.parse(printed.err[1]).message, 'unreachable');
});

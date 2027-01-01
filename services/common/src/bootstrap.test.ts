import { test } from 'node:test';
import assert from 'node:assert/strict';
import 'reflect-metadata';
import { AddressInfo, createServer } from 'node:net';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Body, Controller, Get, Module, Post } from '@nestjs/common';
import { ApiProperty } from '@nestjs/swagger';
import { IsString, Length } from 'class-validator';
import { Public } from './auth';
import { databaseOptions, required, startService } from './bootstrap';

/* What every service gets from startService(): a listening port, strict validation, and the OpenAPI description. */

class NoteDto {
  @ApiProperty() @IsString() @Length(1, 5) text!: string;
}

@Controller('notes')
class NotesController {
  @Get('open')
  @Public()
  open() {
    return { ok: true };
  }
  @Post()
  create(@Body() dto: NoteDto) {
    return dto;
  }
}

@Module({ controllers: [NotesController] })
class NotesModule {}

test('a missing environment variable stops the start with its name; the database options never change the schema', () => {
  delete process.env.DATABASE_URL;
  assert.throws(() => required('DATABASE_URL'), /Environment variable DATABASE_URL is not set/);
  process.env.DATABASE_URL = 'postgres://unused';
  const o = databaseOptions('notes', []);
  assert.equal(o.schema, 'notes');
  assert.equal(o.url, 'postgres://unused');
  assert.equal(o.synchronize, false);
  assert.equal(o.migrationsRun, false);
});

test('startService listens on PORT, refuses unknown fields and bad values, and describes public endpoints without a token', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'exo openapi '));
  const free = createServer().listen(0, '127.0.0.1');
  await new Promise((ok) => free.once('listening', ok));
  const port = (free.address() as AddressInfo).port;
  await new Promise((ok) => free.close(ok));
  process.env.PORT = String(port);
  process.env.OPENAPI_OUT = join(dir, 'openapi.json');
  const app = await startService(NotesModule, 'notes', 'Notes', 'Test service');
  try {
    const url = `http://127.0.0.1:${port}`;
    const post = async (body: unknown) => {
      const res = await fetch(`${url}/notes`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      return { status: res.status, body: await res.json() };
    };
    assert.deepEqual(await post({ text: 'abc' }), { status: 201, body: { text: 'abc' } });
    assert.equal((await post({ text: 'abcdef' })).status, 400);
    const extra = await post({ text: 'abc', admin: true });
    assert.equal(extra.status, 400);
    assert.match(JSON.stringify(extra.body), /admin should not exist/);

    const served = await (await fetch(`${url}/openapi.json`)).json();
    assert.deepEqual(
      JSON.parse(readFileSync(process.env.OPENAPI_OUT, 'utf8')),
      served,
      'OPENAPI_OUT = the served file',
    );
    assert.equal(served.servers[0].url, '/api/notes');
    assert.deepEqual(served.paths['/notes/open'].get.security, []);
    assert.equal('x-public' in served.paths['/notes/open'].get, false);
    assert.equal(served.paths['/notes'].post.security, undefined);
  } finally {
    await app.close();
    delete process.env.OPENAPI_OUT;
    rmSync(dir, { recursive: true, force: true });
  }
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadSecretEnv } from "./secrets";

function secretFile(content: string): string {
  const path = join(mkdtempSync(join(tmpdir(), "exo-secret-")), "secret");
  writeFileSync(path, content);
  return path;
}

test("NAME_FILE fills NAME from the file; one trailing newline is removed, inner characters are kept", () => {
  const env: NodeJS.ProcessEnv = {
    JWT_SECRET_FILE: secretFile("abc def\n"),
    CRLF_FILE: secretFile("x y\r\n"),
    OTHER: "kept",
  };
  const loaded = loadSecretEnv(env);
  assert.deepEqual(loaded.sort(), ["CRLF", "JWT_SECRET"]);
  assert.equal(env.JWT_SECRET, "abc def");
  assert.equal(env.CRLF, "x y");
  assert.equal(env.OTHER, "kept");
});

test("does nothing when no *_FILE variable is set, and ignores an empty one", () => {
  const env: NodeJS.ProcessEnv = { PORT: "3000", EMPTY_FILE: "" };
  assert.deepEqual(loadSecretEnv(env), []);
  assert.deepEqual(env, { PORT: "3000", EMPTY_FILE: "" });
});

test("setting both NAME and NAME_FILE is an error that names the variables but not the value", () => {
  const env: NodeJS.ProcessEnv = {
    JWT_SECRET: "inline-value",
    JWT_SECRET_FILE: secretFile("x"),
  };
  assert.throws(
    () => loadSecretEnv(env),
    (e: Error) =>
      /JWT_SECRET and JWT_SECRET_FILE/.test(e.message) &&
      !e.message.includes("inline-value"),
  );
});

test("an unreadable file is an error that names the variable and the path", () => {
  assert.throws(
    () => loadSecretEnv({ JWT_SECRET_FILE: "/definitely/not/here" }),
    /JWT_SECRET_FILE points to \/definitely\/not\/here/,
  );
});

test("${NAME} in a *_URL variable is replaced by the secret read from its file", () => {
  const env: NodeJS.ProcessEnv = {
    DB_PASSWORD_FILE: secretFile("s3cret\n"),
    DATABASE_URL: "postgres://identity_app:${DB_PASSWORD}@db:5432/exo",
    AMQP_URL: "amqp://exo:${DB_PASSWORD}@rabbitmq:5672",
  };
  loadSecretEnv(env);
  assert.equal(env.DATABASE_URL, "postgres://identity_app:s3cret@db:5432/exo");
  assert.equal(env.AMQP_URL, "amqp://exo:s3cret@rabbitmq:5672");
});

test("a reference to an unset variable is an error; variables that are not *_URL are never expanded", () => {
  assert.throws(
    () => loadSecretEnv({ REDIS_URL: "redis://:${REDIS_PASSWORD}@redis:6379" }),
    /REDIS_URL refers to \$\{REDIS_PASSWORD\}, which is not set/,
  );
  const env: NodeJS.ProcessEnv = { MAIL_FROM: "Exo ${NOT_EXPANDED}" };
  loadSecretEnv(env);
  assert.equal(env.MAIL_FROM, "Exo ${NOT_EXPANDED}");
});

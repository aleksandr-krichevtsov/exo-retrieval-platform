import { readFileSync } from "node:fs";

/**
 * Secrets from files (Docker secrets, Kubernetes secrets, a Key Vault volume), using the same convention as the
 * official PostgreSQL, RabbitMQ and Grafana images: when NAME_FILE is set, the content of that file becomes NAME.
 * A secret then never appears in `docker inspect`, in the process list or in an .env file on the server.
 *
 * Connection URLs (DATABASE_URL, AMQP_URL, REDIS_URL) may refer to such a secret as ${NAME}; the reference is replaced
 * after the files are read. Example: DATABASE_URL=postgres://app:${DB_PASSWORD}@db:5432/exo with
 * DB_PASSWORD_FILE=/run/secrets/db_password. Only variables whose name ends in _URL are expanded.
 *
 * Called first in every service (load-secrets.ts), before any module reads its configuration. Returns the names of
 * the variables that were filled from files (names only, never values).
 */
export function loadSecretEnv(
  env: NodeJS.ProcessEnv = process.env,
  read: (path: string) => string = (path) => readFileSync(path, "utf8"),
): string[] {
  const loaded: string[] = [];
  for (const [key, path] of Object.entries(env)) {
    if (!key.endsWith("_FILE") || !path) continue;
    const target = key.slice(0, -"_FILE".length);
    if (env[target])
      throw new Error(
        `${target} and ${key} are both set; set only one of them`,
      );
    let content: string;
    try {
      content = read(path);
    } catch (e) {
      throw new Error(
        `${key} points to ${path}, which cannot be read: ${(e as Error).message}`,
        { cause: e },
      );
    }
    env[target] = content.replace(/\r?\n$/, ""); // one trailing newline is an editor's habit, not part of the secret
    loaded.push(target);
  }
  for (const [key, value] of Object.entries(env)) {
    if (!key.endsWith("_URL") || !value || !value.includes("${")) continue;
    env[key] = value.replace(
      /\$\{([A-Za-z0-9_]+)\}/g,
      (_match, name: string) => {
        const replacement = env[name];
        if (replacement === undefined)
          throw new Error(`${key} refers to \${${name}}, which is not set`);
        return replacement;
      },
    );
  }
  return loaded;
}

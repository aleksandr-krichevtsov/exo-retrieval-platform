"""Secrets from files, the same convention as the Node services (common/src/secrets.ts) and the official PostgreSQL,
RabbitMQ and Grafana images: when NAME_FILE is set, the content of that file becomes NAME. Connection URLs
(variables whose name ends in _URL) may refer to such a secret as ${NAME}.

    AMQP_URL=amqp://exo:${RABBITMQ_PASSWORD}@rabbitmq:5672
    RABBITMQ_PASSWORD_FILE=/run/secrets/rabbitmq_password

Returns the names of the variables that were filled from files (names only, never values)."""
import os
import re

_REFERENCE = re.compile(r"\$\{([A-Za-z0-9_]+)\}")


def load_secret_env(env=None, read=None):
    env = os.environ if env is None else env
    read = read or _read_file
    loaded = []
    for key, path in list(env.items()):
        if not key.endswith("_FILE") or not path:
            continue
        target = key[: -len("_FILE")]
        if env.get(target):
            raise ValueError(f"{target} and {key} are both set; set only one of them")
        try:
            content = read(path)
        except OSError as error:
            raise ValueError(f"{key} points to {path}, which cannot be read: {error}") from error
        env[target] = re.sub(r"\r?\n\Z", "", content, count=1)  # one trailing newline is an editor's habit
        loaded.append(target)
    for key, value in list(env.items()):
        if key.endswith("_URL") and value and "${" in value:
            env[key] = _REFERENCE.sub(lambda match: _lookup(env, key, match.group(1)), value)
    return loaded


def _lookup(env, key, name):
    if name not in env:
        raise ValueError(f"{key} refers to ${{{name}}}, which is not set")
    return env[name]


def _read_file(path):
    with open(path, encoding="utf-8") as handle:
        return handle.read()

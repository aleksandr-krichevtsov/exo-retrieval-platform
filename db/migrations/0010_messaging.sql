-- Up Migration
-- Asynchronous messaging through RabbitMQ (docs/architecture/README.md, section Communication; docs/architecture/asyncapi.yaml).
-- Transactional outbox: a service writes a message in the same transaction as the change it announces, and a relay
-- publishes it afterwards, so a change is never committed without its message and no message announces a change that
-- was rolled back. Inbox: the IDs of the messages a service has already handled, written in the same transaction as
-- the change the message caused, so a message delivered twice changes nothing the second time.
-- Only retrieval and registry publish and consume from Node services; the inference worker keeps no state.

CREATE TABLE retrieval.outbox (
    message_id    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    exchange      text NOT NULL CHECK (exchange IN ('exo.commands', 'exo.events')),
    routing_key   text NOT NULL CHECK (length(routing_key) BETWEEN 1 AND 100),
    message_type  text NOT NULL CHECK (length(message_type) BETWEEN 1 AND 100),
    payload       jsonb NOT NULL,
    headers       jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at    timestamptz NOT NULL DEFAULT now(),
    published_at  timestamptz,
    attempts      integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    last_error    text,
    CHECK (published_at IS NULL OR published_at >= created_at)
);
CREATE INDEX outbox_pending_idx ON retrieval.outbox (created_at) WHERE published_at IS NULL;
COMMENT ON TABLE retrieval.outbox IS 'Messages of the retrieval service waiting to be published to RabbitMQ (transactional outbox).';
COMMENT ON COLUMN retrieval.outbox.message_id IS 'AMQP message ID; consumers use it to recognise a repeated delivery.';
COMMENT ON COLUMN retrieval.outbox.exchange IS 'RabbitMQ exchange: exo.commands (work for one consumer) or exo.events (domain events for every subscriber).';
COMMENT ON COLUMN retrieval.outbox.routing_key IS 'Routing key, for example inference.request or retrieval.result.produced.';
COMMENT ON COLUMN retrieval.outbox.message_type IS 'Message name of the AsyncAPI description, for example InferenceRequested.';
COMMENT ON COLUMN retrieval.outbox.payload IS 'Message body (JSON), valid against the message schema.';
COMMENT ON COLUMN retrieval.outbox.headers IS 'AMQP headers captured when the message was written: correlation ID and trace context (traceparent).';
COMMENT ON COLUMN retrieval.outbox.created_at IS 'When the message was written, in the transaction of the change it announces.';
COMMENT ON COLUMN retrieval.outbox.published_at IS 'When the broker confirmed the message; NULL while it waits.';
COMMENT ON COLUMN retrieval.outbox.attempts IS 'How many times publishing failed.';
COMMENT ON COLUMN retrieval.outbox.last_error IS 'Last publishing error, for the operator.';
COMMENT ON INDEX retrieval.outbox_pending_idx IS 'The relay reads only the messages that still wait, oldest first.';

CREATE TABLE retrieval.inbox (
    message_id    uuid PRIMARY KEY,
    message_type  text NOT NULL CHECK (length(message_type) BETWEEN 1 AND 100),
    handled_at    timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE retrieval.inbox IS 'Messages the retrieval service has already handled (idempotent consumers).';
COMMENT ON COLUMN retrieval.inbox.message_id IS 'AMQP message ID of the handled message.';
COMMENT ON COLUMN retrieval.inbox.message_type IS 'Message name of the AsyncAPI description.';
COMMENT ON COLUMN retrieval.inbox.handled_at IS 'When the change caused by the message was committed.';

CREATE TABLE registry.outbox (
    message_id    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    exchange      text NOT NULL CHECK (exchange IN ('exo.commands', 'exo.events')),
    routing_key   text NOT NULL CHECK (length(routing_key) BETWEEN 1 AND 100),
    message_type  text NOT NULL CHECK (length(message_type) BETWEEN 1 AND 100),
    payload       jsonb NOT NULL,
    headers       jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at    timestamptz NOT NULL DEFAULT now(),
    published_at  timestamptz,
    attempts      integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    last_error    text,
    CHECK (published_at IS NULL OR published_at >= created_at)
);
CREATE INDEX outbox_pending_idx ON registry.outbox (created_at) WHERE published_at IS NULL;
COMMENT ON TABLE registry.outbox IS 'Messages of the registry service waiting to be published to RabbitMQ (transactional outbox).';
COMMENT ON COLUMN registry.outbox.message_id IS 'AMQP message ID; consumers use it to recognise a repeated delivery.';
COMMENT ON COLUMN registry.outbox.exchange IS 'RabbitMQ exchange: exo.commands (work for one consumer) or exo.events (domain events for every subscriber).';
COMMENT ON COLUMN registry.outbox.routing_key IS 'Routing key, for example registry.result.stored.';
COMMENT ON COLUMN registry.outbox.message_type IS 'Message name of the AsyncAPI description, for example ResultStored.';
COMMENT ON COLUMN registry.outbox.payload IS 'Message body (JSON), valid against the message schema.';
COMMENT ON COLUMN registry.outbox.headers IS 'AMQP headers captured when the message was written: correlation ID and trace context (traceparent).';
COMMENT ON COLUMN registry.outbox.created_at IS 'When the message was written, in the transaction of the change it announces.';
COMMENT ON COLUMN registry.outbox.published_at IS 'When the broker confirmed the message; NULL while it waits.';
COMMENT ON COLUMN registry.outbox.attempts IS 'How many times publishing failed.';
COMMENT ON COLUMN registry.outbox.last_error IS 'Last publishing error, for the operator.';
COMMENT ON INDEX registry.outbox_pending_idx IS 'The relay reads only the messages that still wait, oldest first.';

CREATE TABLE registry.inbox (
    message_id    uuid PRIMARY KEY,
    message_type  text NOT NULL CHECK (length(message_type) BETWEEN 1 AND 100),
    handled_at    timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE registry.inbox IS 'Messages the registry service has already handled (idempotent consumers).';
COMMENT ON COLUMN registry.inbox.message_id IS 'AMQP message ID of the handled message.';
COMMENT ON COLUMN registry.inbox.message_type IS 'Message name of the AsyncAPI description.';
COMMENT ON COLUMN registry.inbox.handled_at IS 'When the change caused by the message was committed.';

-- Privileges come from the default privileges of migrations 0003 and 0004 (tables created by exo_admin in these
-- schemas are readable and writable by retrieval_rw / registry_rw and readable by app_read).

-- Down Migration
DROP TABLE registry.inbox;
DROP TABLE registry.outbox;
DROP TABLE retrieval.inbox;
DROP TABLE retrieval.outbox;

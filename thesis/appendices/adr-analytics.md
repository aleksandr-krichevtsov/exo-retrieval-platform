# Real-time analytics: decision record and checklist {.appendix #app:adr-analytics}

**Status.** Accepted. Built on 16 December 2026, in the cloud since 19 December 2026.

**Context.** The topic application promises a view of the running system with a delay of at most 2 seconds. The pages of a job and of a batch ask the server for their own state every few seconds; before this service, nobody could see whether the queue grew, the model became slower or many spectra were flagged. Two seconds fit the task: a retrieval takes about a second, so a slower display would lag behind several results.

**Decision.** A separate service subscribes to the events that the retrieval process already publishes (@@fig:analytics). "Real time" therefore means that every change of a job is an event that is pushed to the browser, not that the browser asks again.

:::figure fig:analytics analytics-path.png 17cm
Path of an event from its source to the browser
:::

- *Ingestion.* Each event is checked against its schema. Only listed fields are kept, user identifiers are replaced by keyed hashes, and e-mail addresses, identifiers and tokens are removed from error texts.
- *Processing.* Repeated events are dropped. The service counts the waiting and running jobs. For windows of 1, 5 and 15 minutes it computes waiting and computing times (median and 95th percentile) and the shares of failures and of flagged results; a filter limits them to one model version.
- *Storage and delivery.* Redis keeps the events of the last 15 minutes, so a new copy of the service starts with a full window. Updates are sent as Server-Sent Events. The same state can be read by an ordinary request.

**Load and faults.** Clients with the same filter receive the same prepared message, so it is computed once. At most 200 clients are accepted per copy; a client that does not read is disconnected after 25 blocked writes. If Redis fails, the service continues from its memory. The browser reconnects with growing pauses and then receives the complete state. More copies of the service share one queue and exchange events through Redis.

**Protection.** The stream needs a valid token, which is sent in the header of the request and never in the address. Technical details, such as the state of the broker, are visible only to curators and administrators.

@@tbl:an-alt, @@tbl:an-lim and @@tbl:an-check contain the alternatives, limitations and requirements.

:::table tbl:an-alt Alternatives for real-time analytics

| Alternative | Advantage | Disadvantage | Why not chosen |
|:------------------|:-------------------|:-----------------------|:-----------------------|
| Kafka or NATS for the events | Made for event streams | A second broker beside RabbitMQ | RabbitMQ already distributes the events |
| Time-series database | Long history | A second database for 15 minutes of data | Lasting results are in the registry |
| Memory of the service only | Simplest | A restart empties the window; copies differ | Redis is already present |
| WebSocket | Works in both directions | The browser cannot send the token in the header | Data flow only to the browser |
| Chart library | Many kinds of charts | 150 to 400 kB more to load | Own vector graphics follow the themes of the interface |

:::

**Consequences.** *Positive:* no additional server was needed, and the stream contains pseudonyms instead of user identifiers, names and addresses. *Negative:* one more service to operate. *Neutral:* the page is empty until the first event arrives; nothing is invented to fill it.

:::table tbl:an-lim Known limitations of real-time analytics

| Limitation | Effect | Possible solution |
|:-----------------------------|:-----------------------------|:-----------------------------|
| The delay was measured on one computer, with the real gateway and service but without RabbitMQ, Redis and a network | The delay in the cloud is not known | Measurement on the public address |
| Azure documents a limit of 240 seconds for one request | A stream may be cut; in the one observation it stayed open for 15.6 minutes | The browser reconnects by itself |
| Only 15 minutes are kept | No comparison between days | Export to a store for metrics |
| Training runs appear only if a script reports them | The training chart is usually empty | Training managed by the platform |

:::

{{paths}} The detailed documentation is in docs/realtime-analytics/README.md.

:::table tbl:an-check Requirements of the criterion Real-time Analytics

| Requirement | Status | Where | How to check |
|:-----------------------|:-------|:----------------------------|:----------------------------|
| Minimum: a real event type | Met | Eight types; services/common/contracts | JobQueued is sent by services/retrieval |
| Path of the event described | Met | @@fig:analytics | Read |
| "Real time" and the accepted delay defined | Met | Context above; docs/realtime-analytics/README.md | Read |
| Source and format of the events | Met | docs/architecture/asyncapi.yaml | Read |
| Reception and processing on arrival, separate module | Met | services/analytics/src/processor.ts, anonymizer.ts | analytics.test.ts |
| Address for the current state | Met | GET /api/analytics/v1/snapshot | services/analytics/src/analytics.controller.ts |
| Display without reload; message when the connection is lost | Met | web/src/pages/analytics.tsx | web/e2e/analytics.spec.ts |
| Maximum: three layers, reasons, scaling, security described | Met | This record | Read |
| Low delay for many clients | Met | 95% of the updates within 55 ms for 50 clients | docs/realtime-analytics/evidence/benchmark-results.md |
| Suitable technology | Met | RabbitMQ, Redis; redis-store.ts | analytics.int.test.ts, run in every build |
| Windows, percentiles, combined values | Met | processor.ts | analytics.test.ts |
| Recovery after faults | Met | web/src/features/analytics/use-analytics-stream.ts; stream-hub.ts | Evidence file: 2 missed events restored |
| Personal data masked | Met | anonymizer.ts: pseudonyms, listed fields | Evidence file: the identifier and the e-mail address of the test user were not found in 139 million bytes |
| Restrictions: no polling, schedule, files or invented data instead of events; delay below 10 seconds | Met | The service has no database connection and no timer that creates data | analytics.service.ts |
| Smooth, useful display | Met | web/src/features/analytics/live-charts.tsx | Open the page and start a batch |

:::

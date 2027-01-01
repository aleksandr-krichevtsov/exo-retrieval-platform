## Real-time analytics {#sec:adr-analytics}

**Context.** During a batch, users need to see within 2 seconds whether the queue grows, jobs fail or many spectra are flagged.

**Decision.** The *analytics* service subscribes to the events of the retrieval process. Its first layer checks each event and replaces user identifiers with keyed hashes. The second computes rates and percentiles in sliding windows of 1, 5 and 15 minutes. The third keeps the last 15 minutes in Redis and pushes updates to the browser as Server-Sent Events. After a lost connection, the page says so, reconnects and loads the current state.

**Alternatives.** WebSocket works in both directions, but here data flow only to the browser. A time-series database would be a second engine for 15 minutes of data.

**Requirements** (@@app:adr-analytics)**.** Windowed metrics, pseudonymised users, recovery. With 50 clients at once, 95% of the updates arrived within 55 ms and all within 62 ms. *Limitation:* measured inside one computer, without RabbitMQ, Redis and a network.

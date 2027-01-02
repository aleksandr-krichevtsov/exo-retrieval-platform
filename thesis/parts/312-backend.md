## Back-end {#sec:adr-backend}

**Context.** Invalid input must be refused with a clear reason, and the cause of an error must be easy to find.

**Decision.** Every business service has three layers: a controller checks the request, a service applies the rules, and a repository accesses the database through an object–relational mapper. All services share one error format, structured logs, metrics and traces; an identifier follows each request through every service. Redis caches reference data; if it does not answer within 100 ms, the services read the source instead.

**Alternatives.** Flask was rejected for the Python services, because FastAPI checks input and describes the API itself. A cache inside each process would differ between replicas.

**Requirements** (@@app:adr-backend)**.** Layers, caching, monitoring; {{node_tests}} unit tests cover {{node_cov}} of the lines (the topic application asks for 70%). *Limitation:* the training runs, which the topic application promised to manage, remain scripts outside the platform.

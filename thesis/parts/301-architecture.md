# TECHNICAL IMPLEMENTATION

## Architecture and technology stack {#sec:arch}

The platform is a web application made of eight services (@@fig:components). A web server delivers the interface and forwards all API calls to the *gateway*, which checks the access token, limits the request rate and routes each call to a service. The *inference* service, closed to the outside, takes jobs from the message broker RabbitMQ, runs the neural model and returns the answer.

:::figure fig:components components.png 17cm
Components of the platform and their communication
:::

A large batch (K1) must not slow down sign-in or search, so retrieval and inference are separate services. Shared results must stay unchanged (BG1), so only the registry may write them. The model needs Python, so it runs in a service of its own. @@tbl:stack gives the technologies; no paid library is used.

:::table tbl:stack Technology stack

| Layer | Technology | Reason |
|:-----------------|:---------------------------|:-------------------------------------|
| Web interface | React 18, TypeScript, Vite | Typed components |
| Services | Node.js 22, NestJS 11, TypeORM, Express | One language with the interface |
| Model, assistant | Python 3.12, FastAPI, NumPy | Scientific libraries; PyTorch only for training |
| Data | PostgreSQL 16, Redis 8 | Constraints; cache |
| Messages | RabbitMQ 3.13 | Work queues with retries |
| Operation | Docker, GitHub Actions, Azure | Same images everywhere |

:::

After the research part, each subsection is a short decision record; the full records are in the appendices.

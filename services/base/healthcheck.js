// Container healthcheck of the Node services: exit 0 when GET /health/ready answers 2xx, otherwise 1.
// Needs no curl or wget in the image (a smaller image with fewer tools). PORT is the port the service listens on.
fetch(`http://127.0.0.1:${process.env.PORT || 3000}/health/ready`, { signal: AbortSignal.timeout(2500) })
  .then((response) => process.exit(response.ok ? 0 : 1))
  .catch(() => process.exit(1));

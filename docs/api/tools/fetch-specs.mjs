/**
 * Step 1: saves the OpenAPI description that every service generates from its own code (NestJS decorators) into
 * docs/api/reference/services/<service>.openapi.json. These files are the source of truth for paths, parameters and
 * data models; bundle.mjs builds the public reference from them.
 *
 *   node fetch-specs.mjs [gateway URL, default http://localhost:8080]
 */
import { writeFileSync } from 'node:fs';

const base = process.argv[2] ?? 'http://localhost:8080';
const out = new URL('../reference/services/', import.meta.url);
for (const service of ['identity', 'catalog', 'retrieval', 'registry']) {
  const res = await fetch(`${base}/api/${service}/openapi.json`);
  if (!res.ok) throw new Error(`${service}: HTTP ${res.status}`);
  const spec = await res.json();
  writeFileSync(new URL(`${service}.openapi.json`, out), JSON.stringify(spec, null, 2) + '\n');
  console.log(`${service}: ${Object.keys(spec.paths).length} paths`);
}

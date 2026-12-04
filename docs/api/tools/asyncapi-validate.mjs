/**
 * Validates the AsyncAPI description of the messages (docs/architecture/asyncapi.yaml) with the official parser and
 * checks that it names exactly the message types of the code (ROUTES in services/common/src/messaging.ts, read from
 * the JSON Schemas in services/common/contracts). Exit code 1 on any error or warning.
 *
 *   npm run asyncapi
 */
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Parser, fromFile } from '@asyncapi/parser';

const file = fileURLToPath(new URL('../../architecture/asyncapi.yaml', import.meta.url));
const contracts = fileURLToPath(new URL('../../../services/common/contracts/', import.meta.url));
const parser = new Parser();
const { document, diagnostics } = await fromFile(parser, file).parse();
const problems = diagnostics.filter((d) => d.severity <= 1); // 0 error, 1 warning
for (const d of problems) console.log(`${d.severity === 0 ? 'error' : 'warning'} ${d.code}: ${d.message} (${d.path.join('.')})`);
if (!document) {
  console.log('asyncapi.yaml is not valid');
  process.exit(1);
}
const inDoc = new Set(document.messages().all().map((m) => m.name()));
const inCode = new Set(readdirSync(contracts).filter((f) => f.endsWith('.schema.json')).map((f) => JSON.parse(readFileSync(contracts + f, 'utf8')).title));
const missing = [...inCode].filter((m) => !inDoc.has(m));
const extra = [...inDoc].filter((m) => !inCode.has(m));
if (missing.length || extra.length) console.log(`messages missing in asyncapi.yaml: ${missing.join(', ') || '—'}; not in the code: ${extra.join(', ') || '—'}`);
const ok = problems.length === 0 && !missing.length && !extra.length;
console.log(ok ? `asyncapi.yaml valid: ${document.channels().length} channels, ${document.operations().length} operations, ${inDoc.size} messages, all with the schemas of the code` : 'asyncapi.yaml has problems');
process.exit(ok ? 0 : 1);

// A small JSON Schema validator for the one schema this repository publishes for the export records
// (docs/api/export/export-record.schema.json). It is deliberately limited to the keywords that schema uses:
//   type (string, number, integer, boolean, object, array), required, properties, additionalProperties: false,
//   items, minItems, maxItems, minLength, maxLength, minimum, pattern, enum, format (uuid, date-time).
// A keyword that is not in this list makes `validate` throw, so the schema can never silently get ahead of the checker.
// Zero dependencies: the benchmark runs on the author's computer without `npm install`.

const KNOWN = new Set([
  '$schema', '$id', 'title', 'description', 'type', 'required', 'properties', 'additionalProperties', 'items', 'minItems',
  'maxItems', 'minLength', 'maxLength', 'minimum', 'pattern', 'enum', 'format',
]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

function typeOf(v) {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  if (typeof v === 'number') return Number.isInteger(v) ? 'integer' : 'number';
  return typeof v;
}

function typeMatches(want, v) {
  const t = typeOf(v);
  if (want === 'number') return (t === 'number' || t === 'integer') && Number.isFinite(v);
  return want === t;
}

/** Returns a list of problems (strings with the path); an empty list means the value is valid. */
export function validate(schema, value, path = '$') {
  for (const k of Object.keys(schema)) if (!KNOWN.has(k)) throw new Error(`json-schema-lite: keyword "${k}" is not supported`);
  const problems = [];
  const add = (m) => problems.push(`${path}: ${m}`);
  if (schema.type && !typeMatches(schema.type, value)) { add(`expected ${schema.type}, got ${typeOf(value)}`); return problems; }
  if (schema.enum && !schema.enum.includes(value)) add(`must be one of ${JSON.stringify(schema.enum)}`);
  if (typeof value === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) add(`shorter than ${schema.minLength}`);
    if (schema.maxLength !== undefined && value.length > schema.maxLength) add(`longer than ${schema.maxLength}`);
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) add(`does not match ${schema.pattern}`);
    if (schema.format === 'uuid' && !UUID.test(value)) add('not a UUID');
    if (schema.format === 'date-time' && (!DATE_TIME.test(value) || Number.isNaN(Date.parse(value)))) add('not an ISO 8601 date-time');
  }
  if (typeof value === 'number' && schema.minimum !== undefined && value < schema.minimum) add(`below ${schema.minimum}`);
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) add(`fewer than ${schema.minItems} items`);
    if (schema.maxItems !== undefined && value.length > schema.maxItems) add(`more than ${schema.maxItems} items`);
    if (schema.items) value.forEach((v, i) => problems.push(...validate(schema.items, v, `${path}[${i}]`)));
  }
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    for (const key of schema.required ?? []) if (!(key in value) || value[key] === undefined) add(`missing "${key}"`);
    const props = schema.properties ?? {};
    for (const [key, sub] of Object.entries(props)) if (key in value && value[key] !== undefined) problems.push(...validate(sub, value[key], `${path}.${key}`));
    if (schema.additionalProperties === false) for (const key of Object.keys(value)) if (!(key in props)) add(`unexpected "${key}"`);
  }
  return problems;
}

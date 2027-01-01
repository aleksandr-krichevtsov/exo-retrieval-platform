import { z } from 'zod';
import type { ModelVersion, Parameter, RegistryFilter } from '@/api/types';
import { modelLabel } from '@/lib/labels';
import { formatNumber } from '@/lib/utils';

const optionalNumber = z
  .string()
  .trim()
  .refine((s) => s === '' || Number.isFinite(Number(s.replace('−', '-'))), 'Enter a number, for example 1200 or −3.5.');

/** Registry filters (UX spec S2 step 1; BA US-5.2): search, target, model, reliability, parameter range. */
export const filterSchema = z
  .object({
    q: z.string().trim().max(64, 'Use at most 64 characters.'),
    target: z.string().trim().max(100, 'Use at most 100 characters.'),
    modelVersionId: z.string(),
    reliability: z.enum(['any', 'in', 'unusual']),
    parameterId: z.string(),
    min: optionalNumber,
    max: optionalNumber,
  })
  .refine((v) => v.min === '' || v.max === '' || toNumber(v.min)! <= toNumber(v.max)!, {
    path: ['max'],
    message: 'The upper value must not be smaller than the lower value.',
  });
export type FilterValues = z.infer<typeof filterSchema>;

export const emptyFilter = (parameterId = ''): FilterValues => ({
  q: '',
  target: '',
  modelVersionId: '',
  reliability: 'any',
  parameterId,
  min: '',
  max: '',
});

export function toNumber(s: string): number | undefined {
  return s.trim() === '' ? undefined : Number(s.trim().replace('−', '-'));
}

export const isFiltered = (v: FilterValues) =>
  !!(v.q || v.target || v.modelVersionId || v.reliability !== 'any' || v.min || v.max);

export function toQuery(v: FilterValues, limit: number, offset: number): RegistryFilter {
  const ranged = v.min !== '' || v.max !== '';
  return {
    q: v.q || undefined,
    target: v.target || undefined,
    modelVersionId: v.modelVersionId || undefined,
    inDistribution: v.reliability === 'any' ? undefined : v.reliability === 'in',
    parameterId: ranged && v.parameterId ? Number(v.parameterId) : undefined,
    min: toNumber(v.min),
    max: toNumber(v.max),
    limit,
    offset,
  };
}

/** "a temperature", but "an isothermal atmospheric temperature". */
const article = (noun: string) => (/^[aeiou]/i.test(noun) ? 'an' : 'a');

/**
 * Text of the empty state (UX spec, Figure 11): repeats the filters and says what to change, e.g.
 * "Nothing in the registry has the ID wasp-999 with a temperature between 3000 and 4000 K."
 */
export function describeEmpty(v: FilterValues, params?: Parameter[], models?: ModelVersion[]): string {
  const parts: string[] = [];
  if (v.q) parts.push(`has an ID or checksum starting with ${v.q}`);
  if (v.target) parts.push(`has a target starting with ${v.target}`);
  const m = models?.find((x) => x.id === v.modelVersionId);
  if (m) parts.push(`was produced by ${modelLabel(m)}`);
  if (v.reliability !== 'any') parts.push(`is marked ${v.reliability === 'in' ? 'In distribution' : 'Unusual input'}`);
  const p = params?.find((x) => String(x.id) === v.parameterId);
  const lo = toNumber(v.min);
  const hi = toNumber(v.max);
  const name = p ? p.name.toLowerCase() : 'parameter';
  const unit = p?.unit ? ` ${p.unit}` : '';
  if (lo !== undefined && hi !== undefined)
    parts.push(`has ${article(name)} ${name} between ${formatNumber(lo)} and ${formatNumber(hi)}${unit}`);
  else if (lo !== undefined) parts.push(`has ${article(name)} ${name} of at least ${formatNumber(lo)}${unit}`);
  else if (hi !== undefined) parts.push(`has ${article(name)} ${name} of at most ${formatNumber(hi)}${unit}`);
  const advice: string[] = [];
  if (lo !== undefined || hi !== undefined) advice.push(`widen the ${name} range`);
  if (v.q) advice.push('clear the search');
  if (v.target) advice.push('clear the target');
  if (!advice.length) advice.push('clear the filters');
  const sentence = parts.length
    ? `Nothing in the registry ${parts.join(' and ')}.`
    : 'Nothing has been shared with the registry yet.';
  const a = advice.join(' or ');
  return `${sentence} ${a.charAt(0).toUpperCase()}${a.slice(1)}.`;
}

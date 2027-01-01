import { describe, expect, it } from 'vitest';
import type { Parameter } from '@/api/types';
import { describeEmpty, emptyFilter, filterSchema, toNumber, toQuery } from './filter-schema';

const msgs = (v: object) => {
  const r = filterSchema.safeParse({ ...emptyFilter('1'), ...v });
  return r.success ? [] : r.error.issues.map((i) => i.message);
};
const params: Parameter[] = [{ id: 1, code: 'temperature', name: 'Temperature', unit: 'K' }];

describe('registry filter', () => {
  it('accepts the empty filter', () => expect(msgs({})).toEqual([]));
  it('rejects text in a number field', () => expect(msgs({ min: 'hot' })[0]).toMatch(/Enter a number/));
  it('rejects a lower value above the upper value', () =>
    expect(msgs({ min: '5', max: '2' })).toContain('The upper value must not be smaller than the lower value.'));
  it('reads the typographic minus sign', () => expect(toNumber('−3.5')).toBe(-3.5));
  it('sends the parameter only together with a range', () => {
    expect(toQuery(emptyFilter('1'), 20, 0).parameterId).toBeUndefined();
    expect(toQuery({ ...emptyFilter('1'), min: '800', max: '1700' }, 20, 40)).toMatchObject({
      parameterId: 1,
      min: 800,
      max: 1700,
      limit: 20,
      offset: 40,
    });
  });
  it('repeats the filters in the empty state (UX spec, Figure 11)', () =>
    expect(describeEmpty({ ...emptyFilter('1'), q: 'wasp-999', min: '3000', max: '4000' }, params)).toBe(
      'Nothing in the registry has an ID or checksum starting with wasp-999 and has a temperature between 3000 and 4000 K. Widen the temperature range or clear the search.',
    ));
  it('writes "an" before a vowel', () =>
    expect(
      describeEmpty({ ...emptyFilter('1'), min: '5000' }, [
        { id: 1, code: 'temperature', name: 'Isothermal atmospheric temperature', unit: 'K' },
      ]),
    ).toContain('has an isothermal atmospheric temperature of at least 5000 K.'));
});

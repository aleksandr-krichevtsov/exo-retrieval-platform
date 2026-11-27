import { describe, expect, it } from 'vitest';
import { formatDuration, formatInterval, formatNumber, formatUtc, shortHash } from './utils';

describe('number formatting', () => {
  it('uses a real minus sign and at most 2 decimals', () => expect(formatNumber(-3.14159)).toBe('−3.14'));
  it('drops decimals from large values', () => expect(formatNumber(1234.56)).toBe('1235'));
  it('writes intervals with "to"', () => expect(formatInterval(-4.2, -3.1)).toBe('−4.2 to −3.1'));
  it('shortens hashes', () => expect(shortHash('abcdef0123456789')).toBe('abcd…6789'));
});

describe('time formatting', () => {
  it('gives run times in UTC', () => expect(formatUtc('2026-11-20T14:02:30Z')).toBe('20 Nov 2026, 14:02 UTC'));
  it('writes short durations with one decimal', () =>
    expect(formatDuration('2026-11-20T14:02:00.000Z', '2026-11-20T14:02:00.400Z')).toBe('0.4 s'));
  it('writes long durations in minutes', () =>
    expect(formatDuration('2026-11-20T14:00:00Z', '2026-11-20T14:03:05Z')).toBe('3 min 5 s'));
});

import type { ParameterValue } from '@/api/types';

/** Scale of the bar: the 95% interval with a quarter of its width added on both sides. */
export function barDomain(v: ParameterValue): [number, number] {
  const pad = (v.ci95High - v.ci95Low) * 0.25 || 1;
  return [v.ci95Low - pad, v.ci95High + pad];
}

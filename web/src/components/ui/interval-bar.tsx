import type { ParameterValue } from '@/api/types';
import { formatInterval, formatNumber } from '@/lib/utils';

/**
 * 95% line, 68% band and median mark on a common scale (UX spec, component library). Positions and widths are
 * computed from the values, so they are set as inline styles; colours and sizes come from the token classes.
 */
export function IntervalBar({ value, domain }: { value: ParameterValue; domain: [number, number] }) {
  const [lo, hi] = domain;
  const span = hi - lo || 1;
  const pct = (v: number) => `${((v - lo) / span) * 100}%`;
  const w = (a: number, b: number) => `${((b - a) / span) * 100}%`;
  return (
    <div
      className="relative h-3.5 w-full min-w-24"
      role="img"
      aria-label={`Median ${formatNumber(value.median)}, 68% interval ${formatInterval(value.ci68Low, value.ci68High)}, 95% interval ${formatInterval(value.ci95Low, value.ci95High)}`}
    >
      <span
        className="absolute top-1.5 h-0.5 bg-control-border"
        style={{ left: pct(value.ci95Low), width: w(value.ci95Low, value.ci95High) }}
      />
      <span
        className="absolute top-[3px] h-2 rounded-sm bg-plot-band"
        style={{ left: pct(value.ci68Low), width: w(value.ci68Low, value.ci68High) }}
      />
      <span className="absolute top-0 h-3.5 w-0.5 bg-plot-line" style={{ left: pct(value.median) }} />
    </div>
  );
}

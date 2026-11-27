import type { SpectrumPoint } from '@/api/types';
import { useDevice } from '@/lib/use-device';

const X0 = 70;
const Y0 = 18;

/** Round tick values for an axis between lo and hi (about 4 steps). */
function ticks(lo: number, hi: number, n = 5): number[] {
  const raw = (hi - lo) / n;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw * 0.8) ?? raw;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) out.push(Number(v.toFixed(10)));
  return out;
}

const WAVE_TICKS = [0.5, 0.7, 1, 1.5, 2, 3, 4, 5, 6, 7, 8, 10];

/**
 * Input spectrum: transit depth (in %) against wavelength (log scale), points with 1σ error bars (UX spec,
 * Figure 7 and component library). The same numbers are available to screen readers as a table.
 */
export function SpectrumPlot({ points, caption }: { points: SpectrumPoint[]; caption: string }) {
  // Proportions follow the device (Adaptive UI, automatic detection): on a narrow portrait screen a narrower and
  // taller drawing, so the axis labels stay readable and the points do not crowd together.
  const { device, orientation } = useDevice();
  const narrow = device === 'watch' || (device === 'phone' && orientation === 'portrait');
  const W = narrow ? 400 : 640;
  const H = narrow ? 300 : 250;
  const X1 = W - 16;
  const Y1 = H - 40;
  if (!points.length) return null;
  const pct = points.map((p) => ({ w: p.wavelengthUm, d: p.depth * 100, e: p.depthErr * 100 }));
  const wMin = Math.min(...pct.map((p) => p.w));
  const wMax = Math.max(...pct.map((p) => p.w));
  const dLo = Math.min(...pct.map((p) => p.d - p.e));
  const dHi = Math.max(...pct.map((p) => p.d + p.e));
  const pad = (dHi - dLo) * 0.15 || dHi * 0.01;
  const lo = dLo - pad;
  const hi = dHi + pad;
  const lw0 = Math.log(wMin * 0.95);
  const lw1 = Math.log(wMax * 1.05);
  const X = (w: number) => X0 + ((Math.log(w) - lw0) / (lw1 - lw0)) * (X1 - X0);
  const Y = (d: number) => Y1 - ((d - lo) / (hi - lo)) * (Y1 - Y0);
  const yt = ticks(lo, hi);
  const decimals = Math.max(0, -Math.floor(Math.log10((yt[1] ?? hi) - (yt[0] ?? lo))) + 1);
  const xt = WAVE_TICKS.filter((t) => t >= wMin * 0.95 && t <= wMax * 1.05);
  const font = { fontSize: 11, fill: 'rgb(var(--muted))', fontFamily: 'IBM Plex Mono, monospace' };

  return (
    <figure className="m-0">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        width="100%"
        role="img"
        aria-label={`${caption}. Transit depth against wavelength with one-sigma error bars; the values are in the table below.`}
      >
        {yt.map((v) => (
          <g key={v}>
            <line x1={X0} x2={X1} y1={Y(v)} y2={Y(v)} stroke="rgb(var(--plot-grid))" />
            <text x={X0 - 8} y={Y(v) + 4} textAnchor="end" {...font}>
              {v.toFixed(decimals)}
            </text>
          </g>
        ))}
        {xt.map((t) => (
          <text key={t} x={X(t)} y={Y1 + 18} textAnchor="middle" {...font}>
            {t}
          </text>
        ))}
        <text
          x={(X0 + X1) / 2}
          y={H - 4}
          textAnchor="middle"
          fontSize={12}
          fill="rgb(var(--muted))"
          fontFamily="IBM Plex Sans, sans-serif"
        >
          Wavelength, µm
        </text>
        <text
          transform={`translate(12 ${(Y0 + Y1) / 2}) rotate(-90)`}
          textAnchor="middle"
          fontSize={12}
          fill="rgb(var(--muted))"
          fontFamily="IBM Plex Sans, sans-serif"
        >
          Transit depth, %
        </text>
        {pct.map((p) => (
          <g key={p.w}>
            <line
              x1={X(p.w)}
              x2={X(p.w)}
              y1={Y(p.d - p.e)}
              y2={Y(p.d + p.e)}
              stroke="rgb(var(--plot-line))"
              strokeWidth={1.2}
              opacity={0.7}
            />
            <circle cx={X(p.w)} cy={Y(p.d)} r={2.6} fill="rgb(var(--plot-line))" />
          </g>
        ))}
      </svg>
      <div className="sr-only">
        <table>
          <caption>{caption}: values of the plot</caption>
          <thead>
            <tr>
              <th scope="col">Wavelength, µm</th>
              <th scope="col">Transit depth, %</th>
              <th scope="col">1σ uncertainty, %</th>
            </tr>
          </thead>
          <tbody>
            {pct.map((p) => (
              <tr key={p.w}>
                <td>{p.w}</td>
                <td>{Number(p.d.toFixed(5))}</td>
                <td>{Number(p.e.toFixed(5))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  );
}

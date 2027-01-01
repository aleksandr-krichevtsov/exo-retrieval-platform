import type { Parameter, ParameterValue } from '@/api/types';
import { IntervalBar } from '@/components/ui/interval-bar';
import { Table, Td, Th } from '@/components/ui/table';
import { formatInterval, formatNumber } from '@/lib/utils';
import { barDomain } from './bar-domain';
import { parameterName } from './queries';

/**
 * Retrieved parameters (UX spec, Figure 7): median, 68% and 95% intervals as numbers and as a bar.
 * Phone: one card per parameter; from 48em: a table.
 */
export function ParameterTable({ values, parameters }: { values: ParameterValue[]; parameters?: Parameter[] }) {
  const rows = values.map((v) => ({ v, ...parameterName(parameters, v.parameterId) }));
  return (
    <>
      <ul className="flex flex-col md:hidden" aria-label="Retrieved parameters">
        {rows.map(({ v, name, unit }) => (
          <li key={v.parameterId} className="flex flex-col gap-2 border-b border-border px-4 py-3 last:border-b-0">
            <div className="flex items-baseline justify-between gap-3">
              <span className="font-medium">
                {name} {unit && <span className="text-[0.8125rem] font-normal text-muted">({unit})</span>}
              </span>
              <span className="flex shrink-0 items-baseline gap-1.5">
                <span className="text-[0.8125rem] text-muted">Value (median)</span>
                <span className="num font-mono text-[1.0625rem]">{formatNumber(v.median)}</span>
              </span>
            </div>
            <IntervalBar value={v} domain={barDomain(v)} />
            <dl className="grid grid-cols-2 gap-2 text-[0.8125rem]">
              <div>
                <dt className="text-muted">68% interval</dt>
                <dd className="num font-mono">{formatInterval(v.ci68Low, v.ci68High)}</dd>
              </div>
              <div>
                <dt className="text-muted">95% interval</dt>
                <dd className="num font-mono">{formatInterval(v.ci95Low, v.ci95High)}</dd>
              </div>
            </dl>
          </li>
        ))}
      </ul>
      <div className="hidden md:block">
        <Table>
          <caption className="sr-only">Retrieved parameters with median and credible intervals</caption>
          <thead>
            <tr>
              <Th scope="col">Parameter</Th>
              <Th scope="col" className="w-20 whitespace-normal text-right">
                Value (median)
              </Th>
              <Th scope="col" className="text-right">
                68% interval
              </Th>
              <Th scope="col" className="text-right">
                95% interval
              </Th>
              <Th scope="col" className="w-[22%] min-w-28">
                Interval and median
              </Th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ v, name, unit }) => (
              <tr key={v.parameterId}>
                <Th scope="row" className="min-w-40 whitespace-normal bg-transparent text-sm font-normal text-text">
                  {name} {unit && <span className="text-muted">({unit})</span>}
                </Th>
                <Td className="num text-right font-mono">{formatNumber(v.median)}</Td>
                <Td className="num whitespace-nowrap text-right font-mono">{formatInterval(v.ci68Low, v.ci68High)}</Td>
                <Td className="num whitespace-nowrap text-right font-mono">{formatInterval(v.ci95Low, v.ci95High)}</Td>
                <Td>
                  <IntervalBar value={v} domain={barDomain(v)} />
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </div>
      <p className="border-t border-border px-4 py-2.5 text-[0.78rem] text-muted sm:px-5">
        Bar: thin line 95% interval, band 68% interval, mark median. Each row has its own scale.
      </p>
    </>
  );
}

import { memo } from 'react';
import { Link } from 'react-router-dom';
import type { Result } from '@/api/types';
import { Checkbox } from '@/components/ui/checkbox';
import { ReliabilityChip, VisibilityChip } from '@/components/ui/chip';
import { Td } from '@/components/ui/table';
import { resultLabel } from '@/lib/labels';
import { formatDay, formatNumber } from '@/lib/utils';

interface Props {
  result: Result;
  selected: boolean;
  /** Median of the parameter shown in the table. */
  median?: number;
  model: string;
  backTo?: string;
  onToggle: (r: Result) => void;
}

/**
 * One row of the registry table. Memoised: when the curator ticks a result, only that row renders again, not the
 * whole page of rows (component memoisation, Direction 3).
 */
export const RegistryRow = memo(function RegistryRow({ result: r, selected, median, model, backTo, onToggle }: Props) {
  return (
    <tr className={selected ? 'bg-surface2' : 'hover:bg-surface2'}>
      <Td>
        <Checkbox checked={selected} onChange={() => onToggle(r)} label={`Select result ${resultLabel(r)}`} />
      </Td>
      <Td>
        <Link to={`/results/${r.id}`} state={backTo ? { backTo } : undefined} className="font-mono">
          {resultLabel(r)}
        </Link>
        {r.provenance.targetName && (
          <span className="block text-[0.8125rem] text-muted [overflow-wrap:anywhere]">{r.provenance.targetName}</span>
        )}
      </Td>
      <Td className="whitespace-nowrap font-mono">{model}</Td>
      <Td>
        <ReliabilityChip inDistribution={r.isInDistribution} />
      </Td>
      <Td className="num text-right font-mono">{median !== undefined ? formatNumber(median) : '—'}</Td>
      <Td>
        <VisibilityChip visibility={r.visibility} />
      </Td>
      <Td className="whitespace-nowrap font-mono">{r.sharedAt ? formatDay(r.sharedAt) : '—'}</Td>
    </tr>
  );
});

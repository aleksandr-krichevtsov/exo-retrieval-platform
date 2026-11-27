import { RotateCcw } from 'lucide-react';
import { PageHeader } from '@/components/layout/page-header';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Chip } from '@/components/ui/chip';
import { Panel } from '@/components/ui/panel';
import { TableSkeleton } from '@/components/ui/skeleton';
import { Table, Td, Th } from '@/components/ui/table';
import { useModelVersions } from '@/features/results/queries';
import { modelLabel, trainingDataLabel } from '@/lib/labels';

const STAGE = { 1: 'Signal extraction', 2: 'Atmospheric retrieval' } as Record<number, string>;
const STATUS = { candidate: 'Candidate', active: 'Active', retired: 'Retired' } as const;

/**
 * Reports (UX spec, Section 4: calibration reports; researchers and curators read them, because every exported value
 * refers to one). The page lists every model version with the outcome of its calibration report as recorded in the
 * catalog. Coverage figures per parameter come from the evaluation service, which is not built yet; the page says so.
 */
export function ReportsPage() {
  const versions = useModelVersions();
  return (
    <>
      <PageHeader
        title="Reports"
        crumbs="Reports"
        description="Calibration reports of the model versions: whether a version may be used for retrievals."
      />
      <Alert tone="info" title="Detailed reports are not available yet">
        Coverage of the 68% and 95% intervals per parameter will be computed by the evaluation service, which is still
        being built. Until then this page shows the outcome of each report as recorded in the catalog.
      </Alert>
      <Panel
        title="Model versions"
        aside={versions.data ? `${versions.data.length} version${versions.data.length === 1 ? '' : 's'}` : undefined}
      >
        {versions.isPending && <TableSkeleton label="Loading the model versions" />}
        {versions.isError && (
          <div className="p-4 sm:p-5">
            <Alert tone="danger" title="The model versions could not be loaded">
              <p>{versions.error.message}</p>
              <Button className="mt-2.5" size="sm" variant="secondary" onClick={() => void versions.refetch()}>
                <RotateCcw aria-hidden /> Retry
              </Button>
            </Alert>
          </div>
        )}
        {versions.data && (
          <Table>
            <caption className="sr-only">Model versions and the outcome of their calibration reports</caption>
            <thead>
              <tr>
                <Th scope="col">Model</Th>
                <Th scope="col">Stage</Th>
                <Th scope="col">Status</Th>
                <Th scope="col">Calibration report</Th>
                <Th scope="col">Training data</Th>
                <Th scope="col">Export of results</Th>
              </tr>
            </thead>
            <tbody>
              {versions.data.map((v) => (
                <tr key={v.id}>
                  <Th scope="row" className="bg-transparent text-sm font-medium text-text">
                    {modelLabel(v)}
                  </Th>
                  <Td>{STAGE[v.stage] ?? v.stage}</Td>
                  <Td>{STATUS[v.status]}</Td>
                  <Td>
                    {v.calibrationPassed ? (
                      <Chip tone="success" dot>
                        Passed
                      </Chip>
                    ) : (
                      <Chip tone="warning" dot>
                        Not passed
                      </Chip>
                    )}
                  </Td>
                  <Td className="min-w-48">{trainingDataLabel(v)}</Td>
                  <Td>{v.trainedOn.derivedExportAllowed ? 'Allowed' : 'Not allowed by the dataset terms'}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Panel>
    </>
  );
}

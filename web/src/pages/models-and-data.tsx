import { RotateCcw } from 'lucide-react';
import type { ReactNode } from 'react';
import { PageHeader } from '@/components/layout/page-header';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Chip } from '@/components/ui/chip';
import { Panel } from '@/components/ui/panel';
import { TableSkeleton } from '@/components/ui/skeleton';
import { Table, Td, Th } from '@/components/ui/table';
import { Tabs } from '@/components/ui/tabs';
import { useDatasets, useModelVersions, useParameters } from '@/features/results/queries';
import { modelLabel } from '@/lib/labels';
import { shortHash } from '@/lib/utils';

const yes = (v: boolean, no = 'No') =>
  v ? (
    <Chip tone="success" dot>
      Yes
    </Chip>
  ) : (
    <Chip tone="warning" dot>
      {no}
    </Chip>
  );

function Loading<T>({
  q,
  label,
  children,
}: {
  q: { isPending: boolean; isError: boolean; error: Error | null; data?: T; refetch: () => unknown };
  label: string;
  children: (d: T) => ReactNode;
}) {
  if (q.isPending) return <TableSkeleton label={`Loading ${label}`} />;
  if (q.isError)
    return (
      <div className="p-4 sm:p-5">
        <Alert tone="danger" title={`The ${label} could not be loaded`}>
          <p>{q.error?.message}</p>
          <Button className="mt-2.5" size="sm" variant="secondary" onClick={() => void q.refetch()}>
            <RotateCcw aria-hidden /> Retry
          </Button>
        </Alert>
      </div>
    );
  return <>{children(q.data as T)}</>;
}

/**
 * Models and data (UX spec, Section 4: administrator only). The catalog as the services see it: model versions with
 * their training data, datasets with their licences and terms, and the retrieved parameters. Entries are added by
 * database migrations; the page is read-only.
 */
export function ModelsAndDataPage() {
  const versions = useModelVersions();
  const datasets = useDatasets();
  const params = useParameters();
  return (
    <>
      <PageHeader
        title="Models and data"
        crumbs="Administration / Models and data"
        description="Model versions, the datasets they were trained on, and the parameters they retrieve."
      />
      <Alert tone="info" title="Read-only view">
        Model versions, datasets and parameters are added with database migrations (folder db/migrations), so every
        change is versioned and reviewed.
      </Alert>
      <Tabs
        label="Catalog"
        items={[
          {
            value: 'models',
            label: 'Model versions',
            content: (
              <Panel title="Model versions">
                <Loading q={versions} label="model versions">
                  {(vs) => (
                    <Table>
                      <caption className="sr-only">Model versions</caption>
                      <thead>
                        <tr>
                          <Th scope="col">Model</Th>
                          <Th scope="col">Status</Th>
                          <Th scope="col">Calibration passed</Th>
                          <Th scope="col">Model file (SHA-256)</Th>
                          <Th scope="col">Training data</Th>
                          <Th scope="col">Parameters</Th>
                        </tr>
                      </thead>
                      <tbody>
                        {vs.map((v) => (
                          <tr key={v.id}>
                            <Th scope="row" className="bg-transparent text-sm font-medium text-text">
                              {modelLabel(v)}
                            </Th>
                            <Td className="capitalize">{v.status}</Td>
                            <Td>{yes(v.calibrationPassed)}</Td>
                            <Td className="font-mono" title={v.artifactSha256}>
                              {shortHash(v.artifactSha256)}
                            </Td>
                            <Td>
                              {v.trainedOn.name}
                              {v.trainedOnDatasetVersionLabel && (
                                <span className="text-muted">, version {v.trainedOnDatasetVersionLabel}</span>
                              )}
                            </Td>
                            <Td>{v.parameters.map((p) => p.name).join(', ')}</Td>
                          </tr>
                        ))}
                      </tbody>
                    </Table>
                  )}
                </Loading>
              </Panel>
            ),
          },
          {
            value: 'datasets',
            label: 'Datasets',
            content: (
              <Panel title="Datasets">
                <Loading q={datasets} label="datasets">
                  {(ds) => (
                    <Table>
                      <caption className="sr-only">Datasets and their terms</caption>
                      <thead>
                        <tr>
                          <Th scope="col">Dataset</Th>
                          <Th scope="col">Licence</Th>
                          <Th scope="col">Redistribution</Th>
                          <Th scope="col">Export of derived results</Th>
                          <Th scope="col">Terms</Th>
                        </tr>
                      </thead>
                      <tbody>
                        {ds.map((d) => (
                          <tr key={d.id}>
                            <Th scope="row" className="bg-transparent text-sm font-medium text-text">
                              <a href={d.sourceUrl} target="_blank" rel="noreferrer">
                                {d.name}
                                <span className="sr-only"> (source, opens in a new tab)</span>
                              </a>
                            </Th>
                            <Td>
                              <a href={d.licence.url} target="_blank" rel="noreferrer">
                                {d.licence.code}
                              </a>
                            </Td>
                            <Td>{yes(d.redistributionAllowed, 'Not allowed')}</Td>
                            <Td>{yes(d.derivedExportAllowed, 'Not allowed')}</Td>
                            <Td className="min-w-56 text-[0.8125rem] text-muted">{d.termsNote ?? '—'}</Td>
                          </tr>
                        ))}
                      </tbody>
                    </Table>
                  )}
                </Loading>
              </Panel>
            ),
          },
          {
            value: 'parameters',
            label: 'Parameters',
            content: (
              <Panel title="Parameters">
                <Loading q={params} label="parameters">
                  {(ps) => (
                    <Table>
                      <caption className="sr-only">Retrieved parameters</caption>
                      <thead>
                        <tr>
                          <Th scope="col">Name</Th>
                          <Th scope="col">Code</Th>
                          <Th scope="col">Unit</Th>
                        </tr>
                      </thead>
                      <tbody>
                        {ps.map((p) => (
                          <tr key={p.id}>
                            <Td>{p.name}</Td>
                            <Td className="font-mono">{p.code}</Td>
                            <Td>{p.unit || '—'}</Td>
                          </tr>
                        ))}
                      </tbody>
                    </Table>
                  )}
                </Loading>
              </Panel>
            ),
          },
        ]}
      />
    </>
  );
}

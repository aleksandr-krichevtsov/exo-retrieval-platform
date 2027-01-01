import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { catalogApi, registryApi } from '@/api/endpoints';
import type { ModelVersion, Result } from '@/api/types';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Chip } from '@/components/ui/chip';
import { Dialog } from '@/components/ui/dialog';
import { Field, Select } from '@/components/ui/field';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, Td, Th } from '@/components/ui/table';
import { modelLabel, resultLabel } from '@/lib/labels';
import { downloadText } from '@/lib/utils';
import { toast } from '@/stores/toast';

type Format = 'both' | 'csv' | 'json';
const FORMATS: { value: Format; label: string }[] = [
  { value: 'both', label: 'CSV values + JSON provenance' },
  { value: 'csv', label: 'CSV values' },
  { value: 'json', label: 'JSON values and provenance' },
];

/**
 * Export dialog (UC-2, UX spec S2 steps 3–4 and Figure 12). Before anything leaves the platform the dialog lists the
 * selected results with their training data and says which ones the terms do not allow; the button names the
 * number of results that will be exported. The registry checks the terms again on export. Every exported result gets a
 * public page (BA US-6.3), which cannot be taken back, so the dialog says it first.
 */
export function ExportDialog({
  results,
  open,
  onOpenChange,
  onDone,
}: {
  results: Result[];
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onDone: () => void;
}) {
  const qc = useQueryClient();
  const [format, setFormat] = useState<Format>('both');
  const modelIds = [...new Set(results.map((r) => r.modelVersionId))];
  const models = useQuery({
    queryKey: ['export-models', modelIds],
    queryFn: async () =>
      new Map<string, ModelVersion>(
        (await Promise.all(modelIds.map((id) => catalogApi.modelVersion(id)))).map((m) => [m.id, m]),
      ),
    enabled: open && results.length > 0,
    staleTime: 10 * 60_000,
  });
  const allowed = (r: Result) => models.data?.get(r.modelVersionId)?.trainedOn.derivedExportAllowed ?? false;
  const included = results.filter(allowed);
  const refused = models.data ? results.filter((r) => !allowed(r)) : [];

  const run = useMutation({
    meta: { silent: true },
    mutationFn: async () => {
      const ids = results.map((r) => r.id);
      const formats: ('csv' | 'json')[] = format === 'both' ? ['csv', 'json'] : [format];
      const outs = [];
      for (const f of formats) outs.push({ f, out: await registryApi.export(ids, f) });
      return outs;
    },
    onSuccess: (outs) => {
      // The exported results are public now: lists and open results must show it.
      void qc.invalidateQueries({ queryKey: ['registry'] });
      void qc.invalidateQueries({ queryKey: ['results'] });
      const files = outs.filter((o) => o.out.content);
      files.forEach(({ f, out }) =>
        downloadText(out.content!, `exo-export-${out.id.slice(0, 8)}.${f}`, out.mediaType ?? 'text/plain'),
      );
      const n = files[0]?.out.included.length ?? 0;
      if (files.length)
        toast.success(
          files.length > 1 ? 'CSV and JSON files downloaded' : `${files[0].f.toUpperCase()} file downloaded`,
          `${n} result${n === 1 ? '' : 's'} exported.`,
        );
      else
        toast.info('Nothing was exported', 'The terms of the training data do not allow any of the selected results.');
      onOpenChange(false);
      onDone();
    },
  });

  const terms = (m?: ModelVersion) => (m ? `${m.trainedOn.name} · ${m.trainedOn.licence.code}` : '');
  const n = included.length;
  const toPublish = included.filter((r) => r.visibility !== 'public').length;

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (!o) run.reset();
      }}
      title={`Export ${results.length} result${results.length === 1 ? '' : 's'}`}
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          {models.data && n > 0 && (
            <Button loading={run.isPending} onClick={() => run.mutate()}>
              {run.isError ? <RotateCcw aria-hidden /> : <Download aria-hidden />}{' '}
              {run.isError ? 'Retry' : `Export ${n} result${n === 1 ? '' : 's'}`}
            </Button>
          )}
        </>
      }
    >
      {models.isPending && <Skeleton className="h-24 w-full rounded-control" />}
      {models.isError && (
        <Alert tone="danger" title="The terms of the training data could not be checked" live>
          {models.error.message} Nothing was exported.
        </Alert>
      )}
      {models.data && refused.length > 0 && n > 0 && (
        <Alert tone="warning" title={`${refused.length} of ${results.length} results cannot be exported`} live>
          {refused.map((r) => {
            const m = models.data.get(r.modelVersionId);
            return (
              <span key={r.id} className="block">
                <span className="font-mono">{resultLabel(r)}</span> was produced by {m ? modelLabel(m) : 'a model'},
                which is trained on {m?.trainedOn.name} ({m?.trainedOn.licence.code}). The terms of that dataset do not
                allow results derived from it to be exported.
              </span>
            );
          })}
        </Alert>
      )}
      {models.data && n === 0 && (
        <Alert tone="warning" title="None of the selected results can be exported" live>
          The terms of their training data do not allow results derived from it to be exported.
        </Alert>
      )}
      {models.data && (
        <Table>
          <thead>
            <tr>
              <Th scope="col">Result</Th>
              <Th scope="col">Training data</Th>
              <Th scope="col">Export</Th>
            </tr>
          </thead>
          <tbody>
            {results.map((r) => (
              <tr key={r.id}>
                <Td className="font-mono">{resultLabel(r)}</Td>
                <Td>{terms(models.data.get(r.modelVersionId))}</Td>
                <Td>
                  {allowed(r) ? (
                    <Chip tone="success" dot>
                      Included
                    </Chip>
                  ) : (
                    <Chip tone="danger" dot>
                      Not allowed
                    </Chip>
                  )}
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      {toPublish > 0 && (
        <Alert tone="info" title={toPublish === 1 ? '1 result becomes public' : `${toPublish} results become public`}>
          Each exported result gets a public page with its own address, so that a paper can link to it. Anyone can read
          the page without signing in; it does not show who ran the retrieval. This cannot be undone.
        </Alert>
      )}
      {models.data && n > 0 && (
        <>
          <div className="sm:w-72">
            <Field label="File format">
              {({ id }) => (
                <Select id={id} value={format} onChange={(e) => setFormat(e.target.value as Format)}>
                  {FORMATS.map((f) => (
                    <option key={f.value} value={f.value}>
                      {f.label}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          </div>
          <p className="text-[0.8125rem] text-muted">
            Each exported value is marked as model-derived (or as demonstration values for stub runs) and carries the
            model version and the calibration report.
          </p>
        </>
      )}
      {run.isError && (
        <Alert tone="danger" title="The download failed" live>
          {run.error.message} Your selection is kept; try again.
        </Alert>
      )}
    </Dialog>
  );
}

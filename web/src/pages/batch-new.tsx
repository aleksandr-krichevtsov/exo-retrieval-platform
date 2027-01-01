import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Download, RotateCcw, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { PageHeader } from '@/components/layout/page-header';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Chip } from '@/components/ui/chip';
import { Field, Input, Select } from '@/components/ui/field';
import { FileDropzone } from '@/components/ui/file-dropzone';
import { Panel } from '@/components/ui/panel';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, Td, Th } from '@/components/ui/table';
import { keys, useGrid, useUsableModelVersions } from '@/features/results/queries';
import { MAX_BATCH, uploadBatch } from '@/features/retrieval/batch-upload';
import { checkFiles } from '@/features/retrieval/check-files';
import { detailsErrors, EMPTY_DETAILS } from '@/features/retrieval/details';
import { SpectrumDetailsFields } from '@/features/retrieval/spectrum-details';
import { sampleCsv } from '@/features/retrieval/spectrum-csv';
import { modelLabel } from '@/lib/labels';
import { downloadText } from '@/lib/utils';
import { toast } from '@/stores/toast';

interface Item {
  file: File;
  error?: string;
}

const today = () => new Date().toISOString().slice(0, 10);

/**
 * New batch: many spectra, one model version. Every file is checked in the browser as soon as it is chosen, with the
 * same rules as one spectrum; files with errors are listed with the reason and left out until they are fixed.
 */
export function NewBatchPage() {
  const versions = useUsableModelVersions();
  const grid = useGrid();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [items, setItems] = useState<Item[]>([]);
  const [label, setLabel] = useState(`Batch ${today()}`);
  const [labelTouched, setLabelTouched] = useState(false);
  const [details, setDetails] = useState(EMPTY_DETAILS);
  const [modelVersionId, setModelVersionId] = useState('');
  const [progress, setProgress] = useState<{ done: number; waiting: boolean } | null>(null);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!modelVersionId && versions.data?.length) setModelVersionId(versions.data[0].id);
  }, [versions.data, modelVersionId]);
  useEffect(() => () => abort.current?.abort(), []);

  const [checking, setChecking] = useState(false);
  const add = async (files: File[]) => {
    if (!grid.data) return;
    setChecking(true);
    try {
      const errors = await checkFiles(files, grid.data);
      const checked: Item[] = files.map((file, i) => ({ file, error: errors[i] ?? undefined }));
      setItems((old) => {
        const names = new Set(checked.map((c) => c.file.name));
        return [...old.filter((o) => !names.has(o.file.name)), ...checked];
      });
    } catch (e) {
      toast.error('The files could not be checked', (e as Error).message);
    } finally {
      setChecking(false);
    }
  };

  const valid = items.filter((i) => !i.error);
  const invalid = items.length - valid.length;
  const labelError =
    labelTouched && !label.trim()
      ? 'Give the batch a name, for example the survey it belongs to.'
      : label.length > 120
        ? 'Use at most 120 characters.'
        : undefined;
  const tooMany = valid.length > MAX_BATCH;

  const run = useMutation({
    meta: { silent: true },
    mutationFn: () => {
      abort.current = new AbortController();
      setProgress({ done: 0, waiting: false });
      return uploadBatch(
        valid.map((i) => i.file),
        details,
        label.trim(),
        modelVersionId,
        (done, waiting) => setProgress({ done, waiting }),
        abort.current.signal,
      );
    },
    onSuccess: (b) => {
      void qc.invalidateQueries({ queryKey: keys.batches });
      if (b.jobsTotal === 0) {
        toast.info(
          'All spectra already processed',
          'Every spectrum in this batch already has a result for this model version.',
        );
      } else {
        toast.success('Batch started', `${b.jobsTotal} spectra are queued.`);
      }
      if (b.keptDetails > 0)
        toast.info(
          'Some details of earlier uploads were kept',
          `${b.keptDetails} file${b.keptDetails === 1 ? ' was' : 's were'} uploaded before with another source, reduction pipeline or target.`,
        );
      navigate(`/batches/${b.id}`);
    },
    onSettled: () => setProgress(null),
  });

  const busy = run.isPending;
  const described = Object.keys(detailsErrors(details)).length === 0;
  const canRun =
    valid.length > 0 && !tooMany && described && !!label.trim() && !labelError && !!modelVersionId && !busy;

  return (
    <>
      <PageHeader
        title="New batch"
        crumbs={
          <>
            <Link to="/batches">Batches</Link> / New batch
          </>
        }
        description={`Upload up to ${MAX_BATCH.toLocaleString('en-GB')} spectra; each one gets its own result.`}
      />
      {run.isError && (
        <Alert tone="danger" title="The batch was not started" live>
          {run.error.message} {progress === null && 'Files that were uploaded are kept; start again to continue.'}
        </Alert>
      )}
      <div className="grid gap-5 lg:grid-cols-[3fr_2fr]">
        <Panel title="Spectrum files">
          <form
            noValidate
            className="flex flex-col gap-5 p-4 sm:p-5"
            onSubmit={(e) => {
              e.preventDefault();
              setLabelTouched(true);
              if (canRun) run.mutate();
            }}
          >
            {grid.isError && (
              <Alert tone="danger" title="The file rules could not be loaded" live>
                <p>{grid.error.message} The files cannot be checked until they are loaded.</p>
                <Button className="mt-2.5" size="sm" variant="secondary" onClick={() => void grid.refetch()}>
                  <RotateCcw aria-hidden /> Retry
                </Button>
              </Alert>
            )}
            {grid.isPending ? (
              <Skeleton className="h-36 w-full rounded-panel" />
            ) : (
              <FileDropzone
                file={null}
                multiple
                label="Spectrum files"
                disabled={busy}
                onFiles={(fs) => void add(fs)}
              />
            )}
            {checking && (
              <p role="status" className="text-sm text-muted">
                Checking the files…
              </p>
            )}
            {items.length > 0 && (
              <div className="flex flex-col gap-2">
                <p className="text-sm">
                  <span className="num font-mono">{valid.length}</span> file{valid.length === 1 ? '' : 's'} ready
                  {invalid > 0 && (
                    <>
                      , <span className="num font-mono">{invalid}</span> with errors (left out)
                    </>
                  )}
                  .
                </p>
                <div className="max-h-72 overflow-y-auto rounded-control border border-border">
                  <Table>
                    <caption className="sr-only">Chosen files and the result of their check</caption>
                    <thead>
                      <tr>
                        <Th scope="col">File</Th>
                        <Th scope="col">Check</Th>
                        <Th scope="col">
                          <span className="sr-only">Remove</span>
                        </Th>
                      </tr>
                    </thead>
                    <tbody>
                      {items.map((i) => (
                        <tr key={i.file.name}>
                          <Td className="break-all font-mono text-[0.8125rem]">{i.file.name}</Td>
                          <Td className="text-[0.8125rem]">
                            {i.error ? (
                              <span className="flex flex-col gap-1">
                                <Chip tone="danger" dot>
                                  Error
                                </Chip>
                                <span className="text-danger">{i.error}</span>
                              </span>
                            ) : (
                              <Chip tone="success" dot>
                                Ready
                              </Chip>
                            )}
                          </Td>
                          <Td className="w-12">
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              disabled={busy}
                              aria-label={`Remove ${i.file.name}`}
                              onClick={() => setItems((old) => old.filter((o) => o !== i))}
                            >
                              <X aria-hidden />
                            </Button>
                          </Td>
                        </tr>
                      ))}
                    </tbody>
                  </Table>
                </div>
              </div>
            )}
            {tooMany && (
              <Alert tone="warning" title={`A batch can hold at most ${MAX_BATCH.toLocaleString('en-GB')} spectra`}>
                Remove {valid.length - MAX_BATCH} files or split them into two batches.
              </Alert>
            )}

            <SpectrumDetailsFields value={details} onChange={setDetails} disabled={busy} many />

            <Field
              label="Batch name"
              error={labelError}
              help="Shown in the list of batches, for example the survey it belongs to."
            >
              {({ id, describedBy, invalid: bad }) => (
                <Input
                  id={id}
                  value={label}
                  maxLength={130}
                  disabled={busy}
                  aria-describedby={describedBy}
                  aria-invalid={bad}
                  onChange={(e) => setLabel(e.target.value)}
                  onBlur={() => setLabelTouched(true)}
                />
              )}
            </Field>
            <Field label="Model version" help="Only versions that passed their calibration report are listed.">
              {({ id, describedBy }) =>
                versions.isPending ? (
                  <Skeleton className="h-11 rounded-control" />
                ) : (
                  <Select
                    id={id}
                    aria-describedby={describedBy}
                    disabled={busy}
                    value={modelVersionId}
                    onChange={(e) => setModelVersionId(e.target.value)}
                  >
                    {versions.data?.map((v) => (
                      <option key={v.id} value={v.id}>
                        {modelLabel(v)} · passed calibration report
                      </option>
                    ))}
                  </Select>
                )
              }
            </Field>

            {progress && (
              <div className="flex flex-col gap-2" role="status">
                <p className="text-sm">
                  Uploaded <span className="num font-mono">{progress.done}</span> of{' '}
                  <span className="num font-mono">{valid.length}</span> files
                  {progress.waiting && ' · waiting for the server to accept more uploads'}
                </p>
                <div className="h-2 w-full overflow-hidden rounded-full bg-surface2" aria-hidden>
                  <div
                    className="h-full bg-primary-solid transition-[width]"
                    style={{ width: `${(progress.done / Math.max(1, valid.length)) * 100}%` /* computed */ }}
                  />
                </div>
              </div>
            )}

            <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-[0.8125rem] text-muted">
                {valid.length > 0 && !described
                  ? 'Enter the source and the reduction pipeline to continue.'
                  : 'Your uploads stay private until you share a result.'}
              </p>
              <div className="flex flex-col-reverse gap-2.5 sm:flex-row">
                {busy && (
                  <Button type="button" variant="secondary" onClick={() => abort.current?.abort()}>
                    Stop uploading
                  </Button>
                )}
                <Button type="submit" loading={busy} disabled={!canRun && !busy}>
                  {busy ? 'Uploading…' : `Run batch${valid.length ? ` of ${valid.length}` : ''}`}
                </Button>
              </div>
            </div>
          </form>
        </Panel>
        <Panel title="What each file must contain">
          <div className="flex flex-col gap-3 p-4 text-sm sm:p-5">
            <p>The same CSV format as for one spectrum: a header row and one row per wavelength bin.</p>
            <ul className="list-disc space-y-1 pl-5 text-muted">
              <li>
                <span className="font-mono">wavelength_um</span>:{' '}
                {grid.data
                  ? `${grid.data.bins.length} values on the ${grid.data.code} grid`
                  : 'values on the grid of the model'}
              </li>
              <li>
                <span className="font-mono">depth</span>: between 0 and 1
              </li>
              <li>
                <span className="font-mono">depth_err</span>: 1σ uncertainty, greater than 0
              </li>
              <li>each file up to 100 MB; the same file is stored only once</li>
            </ul>
            {grid.data && (
              <Button
                type="button"
                variant="ghost"
                className="self-start"
                onClick={() => {
                  downloadText(sampleCsv(grid.data!.bins), `sample_${grid.data!.code}.csv`, 'text/csv');
                  toast.success('Sample file downloaded');
                }}
              >
                <Download aria-hidden /> Download a sample file
              </Button>
            )}
          </div>
        </Panel>
      </div>
    </>
  );
}

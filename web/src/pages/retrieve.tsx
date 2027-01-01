import { Download, Layers, RotateCcw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { PageHeader } from '@/components/layout/page-header';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field, Select } from '@/components/ui/field';
import { FileDropzone } from '@/components/ui/file-dropzone';
import { Panel } from '@/components/ui/panel';
import { Skeleton } from '@/components/ui/skeleton';
import { Stepper } from '@/components/ui/stepper';
import { Table, Td, Th } from '@/components/ui/table';
import { Tooltip } from '@/components/ui/tooltip';
import { useGrid, useUsableModelVersions } from '@/features/results/queries';
import { detailsErrors, EMPTY_DETAILS } from '@/features/retrieval/details';
import { SpectrumDetailsFields } from '@/features/retrieval/spectrum-details';
import { checkSpectrumCsv, sampleCsv } from '@/features/retrieval/spectrum-csv';
import { stepsOf, useRetrieval } from '@/features/retrieval/use-retrieval';
import { validateSpectrumFile } from '@/features/retrieval/validate-file';
import { downloadText } from '@/lib/utils';
import { toast } from '@/stores/toast';
import { modelLabel } from '@/lib/labels';

/** UC-1, UX spec scenario S1 and Figure 6: retrieve the atmospheric parameters of one spectrum. */
export function RetrievePage() {
  const versions = useUsableModelVersions();
  const grid = useGrid();
  const run = useRetrieval();
  const navigate = useNavigate();
  const [file, setFile] = useState<File | null>(null);
  const [check, setCheck] = useState<{ ok: boolean; message?: string } | null>(null);
  const [details, setDetails] = useState(EMPTY_DETAILS);
  const [modelVersionId, setModelVersionId] = useState('');

  // The safe choice is the default (UX spec S1 step 4): the first version that passed its calibration report.
  useEffect(() => {
    if (!modelVersionId && versions.data?.length) setModelVersionId(versions.data[0].id);
  }, [versions.data, modelVersionId]);

  useEffect(() => {
    if (!run.result) return;
    if (run.keptDetails)
      toast.info(
        'The details of the first upload were kept',
        'You uploaded this file before. Its source, reduction pipeline and target do not change.',
      );
    navigate(`/results/${run.result.id}`, { state: { fresh: true, reused: run.reused } });
  }, [run.result, run.reused, run.keptDetails, navigate]);

  // Validation starts as soon as a file is chosen, with no extra click (S1 steps 1–2).
  // The file being checked; a slow read of an earlier file must not overwrite the check of a later one.
  const current = useRef<File | null>(null);
  const choose = async (f: File) => {
    run.reset();
    setFile(f);
    current.current = f;
    setCheck(null);
    const first = validateSpectrumFile(f, grid.data?.maxFileBytes);
    if (first) return setCheck({ ok: false, message: first });
    if (!grid.data) return;
    const r = checkSpectrumCsv(await f.text(), grid.data.bins, grid.data.code);
    if (current.current === f) setCheck(r.ok ? { ok: true } : { ok: false, message: r.message });
  };
  useEffect(() => {
    if (file && check === null && grid.data) void choose(file);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-check once the grid has arrived
  }, [grid.data]);

  const busy = run.phase === 'uploading' || run.phase === 'running';
  const invalid = check?.ok === false || run.phase === 'invalid';
  const error = check?.ok === false ? check.message : (run.serverInvalid ?? undefined);
  const described = Object.keys(detailsErrors(details)).length === 0;
  const fileReady = !!file && check?.ok === true && run.phase !== 'invalid';
  const canRun = fileReady && described && !!modelVersionId && !busy;
  const bins = grid.data?.bins.length;
  const sample = () => {
    if (!grid.data) return;
    downloadText(sampleCsv(grid.data.bins), `sample_${grid.data.code}.csv`, 'text/csv');
    toast.success('Sample file downloaded');
  };

  return (
    <>
      <PageHeader
        title="New retrieval"
        crumbs="New retrieval"
        description="Upload one spectrum to get its atmospheric parameters in about a second."
        actions={
          <Button asChild variant="ghost">
            <Link to="/batches/new">
              <Layers aria-hidden /> Upload a batch instead
            </Link>
          </Button>
        }
      />
      <Stepper
        steps={stepsOf({ fileChosen: !!file, fileValid: check ? check.ok : file ? null : null, phase: run.phase })}
      />

      {run.failure && (
        <Alert tone="danger" title={run.failure.title} live>
          <p>{run.failure.text}</p>
          <Button className="mt-2.5" variant="secondary" size="sm" onClick={run.retry}>
            <RotateCcw aria-hidden /> Retry
          </Button>
        </Alert>
      )}
      {run.phase === 'slow' && (
        <Alert tone="info" title="The retrieval is taking longer than expected" live>
          You can leave this page. When the job finishes, the result appears in <Link to="/results">My results</Link>.
        </Alert>
      )}

      <div className="grid gap-5 lg:grid-cols-[3fr_2fr]">
        <Panel title="Spectrum file">
          <form
            noValidate
            className="flex flex-col gap-5 p-4 sm:p-5"
            onSubmit={(e) => {
              e.preventDefault();
              if (canRun) run.start({ file: file!, details, modelVersionId });
            }}
          >
            <FileDropzone
              file={file}
              error={error}
              okText={
                check?.ok ? `${bins} wavelength bins on the ${grid.data?.code} grid. The file is ready.` : undefined
              }
              disabled={busy}
              onFiles={(fs) => void choose(fs[0])}
              actions={
                grid.data && (
                  <Button type="button" variant="ghost" onClick={sample}>
                    <Download aria-hidden /> Download a sample file
                  </Button>
                )
              }
            />
            {!file && grid.data && (
              <Button type="button" variant="ghost" className="self-center" onClick={sample}>
                <Download aria-hidden /> Download a sample file
              </Button>
            )}

            <SpectrumDetailsFields value={details} onChange={setDetails} disabled={busy} />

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
            {grid.isError && (
              <Alert tone="danger" title="The file rules could not be loaded" live>
                <p>{grid.error.message} The file cannot be checked until they are loaded.</p>
                <Button className="mt-2.5" size="sm" variant="secondary" onClick={() => void grid.refetch()}>
                  <RotateCcw aria-hidden /> Retry
                </Button>
              </Alert>
            )}
            {versions.isError && (
              <Alert tone="danger" title="The model list could not be loaded" live>
                {versions.error.message}
              </Alert>
            )}
            {versions.data?.length === 0 && (
              <Alert tone="warning" title="No model version can be used right now">
                A retrieval needs a model version that passed its calibration report. Ask an administrator.
              </Alert>
            )}

            <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
              {/* UX spec, Figure 6: the reason for the disabled button; the privacy note stays in the format panel. */}
              <p className="text-[0.8125rem] text-muted">
                {invalid
                  ? 'Nothing was stored. Fix the file to continue.'
                  : fileReady && !described
                    ? 'Enter the source and the reduction pipeline to continue.'
                    : ''}
              </p>
              <Button type="submit" loading={busy} disabled={!canRun}>
                {busy ? 'Running…' : 'Run retrieval'}
              </Button>
            </div>
          </form>
        </Panel>

        <Panel title="What the file must contain">
          <div className="flex flex-col gap-3 pb-4">
            <p className="px-4 pt-4 text-sm sm:px-5">
              Nothing to fill in here: these are the three columns that your file needs. The file is checked as soon as
              you choose it.
            </p>
            <Table>
              <thead>
                <tr>
                  <Th scope="col">Column</Th>
                  <Th scope="col">Meaning</Th>
                  <Th scope="col">Rule</Th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <Td className="font-mono" translate="no">
                    wavelength_um
                  </Td>
                  <Td>Bin centre</Td>
                  <Td>{bins ? `${bins} values on the ${grid.data?.code} grid` : <Skeleton className="w-32" />}</Td>
                </tr>
                <tr>
                  <Td className="font-mono" translate="no">
                    depth
                  </Td>
                  <Td>Transit depth</Td>
                  <Td>Between 0 and 1</Td>
                </tr>
                <tr>
                  <Td className="font-mono" translate="no">
                    depth_err
                  </Td>
                  <Td>
                    <Tooltip content="1σ uncertainty of the transit depth">
                      <button
                        type="button"
                        className="cursor-help text-left underline decoration-dotted underline-offset-4"
                      >
                        1σ uncertainty
                      </button>
                    </Tooltip>
                  </Td>
                  <Td>Greater than 0</Td>
                </tr>
              </tbody>
            </Table>
            {grid.data && (
              <figure className="flex flex-col gap-2 px-4 sm:px-5">
                <figcaption className="text-[0.8125rem] font-medium">
                  Example: the first rows of a correct file
                </figcaption>
                <pre
                  translate="no"
                  className="overflow-x-auto rounded-control border border-border bg-bg p-3 font-mono text-[0.8125rem]"
                >
                  {sampleCsv(grid.data.bins).split('\n').slice(0, 4).join('\n')}
                </pre>
              </figure>
            )}
            <p className="px-4 text-[0.8125rem] text-muted sm:px-5">
              CSV with a header row, up to 100 MB. Your upload stays private until you share the result.
            </p>
          </div>
        </Panel>
      </div>
    </>
  );
}

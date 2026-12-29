import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Download, RotateCcw, Share2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { ApiError } from '@/api/client';
import { catalogApi, identityApi } from '@/api/endpoints';
import { PageHeader } from '@/components/layout/page-header';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { ReliabilityChip } from '@/components/ui/chip';
import { PageSkeleton } from '@/components/ui/skeleton';
import { isUuid, useParameters, useResult, useSpectrumOfJob } from '@/features/results/queries';
import { resultCsv } from '@/features/results/result-csv';
import { FlagWarning, ResultView, StubNotice } from '@/features/results/result-view';
import { ShareDialog } from '@/features/results/share-dialog';
import { downloadText } from '@/lib/utils';
import { useAuth } from '@/stores/auth';
import { toast } from '@/stores/toast';

function NotFound({ crumbs }: { crumbs: React.ReactNode }) {
  return (
    <>
      <PageHeader title="Result not found" crumbs={crumbs} />
      <Alert tone="danger" title="This result does not exist or is not available to you">
        Check the link, or open the result from the list.
      </Alert>
    </>
  );
}

/** Successful end of S1: a new result is stored as private; a repeated run of the same file and model opens the earlier result. */
const finishedText = (reused?: boolean) =>
  reused
    ? 'This spectrum was retrieved before with this model version; this is that result.'
    : 'The result is stored as private and listed in My results.';

/** Result page (UX spec S1 step 5, S3 steps 2–4, Figures 7–9). */
export function ResultDetailPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { fresh, reused, backTo } =
    (location.state as { fresh?: boolean; reused?: boolean; backTo?: string } | null) ?? {};
  const registryBack = typeof backTo === 'string' && backTo.startsWith('/registry') ? backTo : undefined;
  const session = useAuth((s) => s.session);
  const researcher = useAuth((s) => s.hasRole('researcher'));
  const valid = isUuid(id);
  const result = useResult(id, valid);
  const params = useParameters();
  const own = !!result.data && result.data.provenance.agentUserId === session?.userId;
  const model = useQuery({
    queryKey: ['model-version', result.data?.modelVersionId],
    queryFn: () => catalogApi.modelVersion(result.data!.modelVersionId),
    enabled: !!result.data,
    staleTime: 10 * 60_000,
  });
  const spectrum = useSpectrumOfJob(result.data?.jobId);
  const me = useQuery({ queryKey: ['me'], queryFn: identityApi.me, staleTime: 5 * 60_000, enabled: own });
  const [sharing, setSharing] = useState(false);

  // Successful end of S1: a short confirmation (once, not again after a reload).
  const told = useRef(false);
  useEffect(() => {
    if (fresh && result.data && !told.current) {
      told.current = true;
      toast.success('Retrieval finished', finishedText(reused));
      navigate(location.pathname, { replace: true, state: null });
    }
  }, [fresh, reused, result.data, navigate, location.pathname]);

  const name = spectrum.data?.fileName ?? (result.data ? `Result ${result.data.id.slice(0, 8)}` : 'Result');
  const crumbs = (
    <>
      {!registryBack && researcher && (own || !result.data) ? (
        <Link to="/results">My results</Link>
      ) : (
        <Link to={registryBack ?? '/registry'}>Registry</Link>
      )}{' '}
      / <span className="font-mono">{name}</span>
    </>
  );

  if (!valid) return <NotFound crumbs={crumbs} />;
  // Wait for the spectrum too: its file name is the title, and a title that changes after the first paint moves the
  // whole page down (layout shift). If the spectrum cannot be read, the title falls back to the result ID.
  if (result.isPending || (result.isSuccess && spectrum.isLoading)) return <PageSkeleton label="Loading the result" />;
  if (result.isError) {
    if (result.error instanceof ApiError && result.error.status === 404) return <NotFound crumbs={crumbs} />;
    return (
      <>
        <PageHeader title="Result" crumbs={crumbs} />
        <Alert tone="danger" title="The result could not be loaded">
          <p>{result.error.message}</p>
          <Button className="mt-2.5" size="sm" variant="secondary" onClick={() => void result.refetch()}>
            <RotateCcw aria-hidden /> Retry
          </Button>
        </Alert>
      </>
    );
  }

  const r = result.data;
  const download = () => {
    downloadText(
      resultCsv(r, params.data, model.data, spectrum.data),
      `${(spectrum.data?.fileName ?? r.id).replace(/\.csv$/i, '')}_result.csv`,
      'text/csv',
    );
    toast.success('CSV file downloaded');
  };

  return (
    <>
      <PageHeader
        title={name}
        crumbs={crumbs}
        description="Retrieved atmospheric parameters with credible intervals."
        badge={<ReliabilityChip inDistribution={r.isInDistribution} />}
        actions={
          <>
            {registryBack && (
              <Button asChild variant="secondary">
                <Link to={registryBack}>
                  <ArrowLeft aria-hidden /> Back to registry
                </Link>
              </Button>
            )}
            <Button variant="secondary" onClick={download}>
              <Download aria-hidden /> Download CSV
            </Button>
            {own && r.visibility === 'private' && (
              <Button onClick={() => setSharing(true)}>
                <Share2 aria-hidden /> Share with registry
              </Button>
            )}
          </>
        }
      />
      <FlagWarning result={r} />
      <StubNotice result={r} />
      <ResultView
        result={r}
        parameters={params.data}
        model={model.data}
        spectrum={spectrum}
        owner={own ? me.data : undefined}
      />
      <ShareDialog resultId={r.id} open={sharing} onOpenChange={setSharing} />
    </>
  );
}

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Share2 } from 'lucide-react';
import { registryApi } from '@/api/endpoints';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { toast } from '@/stores/toast';
import { keys } from './queries';

/**
 * Share dialog (UX spec S3 steps 3–4): the consequence is stated before the confirmation, because a shared result
 * is frozen by the database. E1: saving fails → message with Retry, the result stays private.
 */
export function ShareDialog({
  resultId,
  open,
  onOpenChange,
}: {
  resultId: string;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const qc = useQueryClient();
  const share = useMutation({
    meta: { silent: true },
    mutationFn: () => registryApi.share(resultId),
    onSuccess: (r) => {
      qc.setQueryData(keys.result(resultId), r);
      void qc.invalidateQueries({ queryKey: keys.mine });
      toast.success('Result shared with the registry', 'Curators can now find it.');
      onOpenChange(false);
    },
  });
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (!o) share.reset();
      }}
      title="Share this result with the registry?"
      description="Curators will see the result and can export it; an exported result gets a public page without your name. A shared result cannot be changed or deleted."
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button loading={share.isPending} onClick={() => share.mutate()}>
            <Share2 aria-hidden /> {share.isError ? 'Retry' : 'Share with registry'}
          </Button>
        </>
      }
    >
      {share.isError && (
        <Alert tone="danger" title="The result was not shared" live>
          {share.error.message} The result stays private.
        </Alert>
      )}
    </Dialog>
  );
}

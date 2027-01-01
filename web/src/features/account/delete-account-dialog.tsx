import { useMutation } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import { useState } from 'react';
import { ApiError } from '@/api/client';
import { assistantApi } from '@/api/assistant';
import { identityApi } from '@/api/endpoints';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input } from '@/components/ui/field';

/**
 * Delete my account (BA 2.8, GDPR Art. 17). The consequence is stated first and the password confirms it. The account
 * goes first, so that a wrong password deletes nothing; then the conversations with the assistant, which accepts the
 * token until it expires. If the assistant does not answer, the message says when they disappear.
 */
export function DeleteAccountDialog({
  open,
  onOpenChange,
  onDeleted,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  /** Called after the deletion with the message for the sign-in page. */
  onDeleted: (notice: string) => void;
}) {
  const [password, setPassword] = useState('');
  const remove = useMutation({
    meta: { silent: true },
    mutationFn: async () => {
      await identityApi.deleteAccount(password);
      return assistantApi.deleteMyData().then(
        () => true,
        () => false,
      );
    },
    onSuccess: (assistantCleared) => {
      setPassword('');
      onDeleted(
        assistantCleared
          ? 'Your account and your conversations with the assistant have been deleted.'
          : 'Your account has been deleted. Conversations and notes in the assistant could not be deleted now; they are removed automatically within 90 days.',
      );
    },
  });
  const wrong = remove.error instanceof ApiError && remove.error.status === 403;
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (!o) {
          remove.reset();
          setPassword('');
        }
      }}
      title="Delete your account?"
      description="This cannot be undone."
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" form="delete-account" variant="danger" loading={remove.isPending} disabled={!password}>
            <Trash2 aria-hidden /> Delete my account
          </Button>
        </>
      }
    >
      <ul className="list-disc space-y-1 pl-5 text-sm">
        <li>
          Your name, e-mail address and password are erased at once, and you are signed out here. Another device that is
          signed in keeps access for up to an hour.
        </li>
        <li>After that, nobody can open your private results.</li>
        <li>Results that you shared stay in the registry, without your name, and may become public.</li>
      </ul>
      <form
        id="delete-account"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (password && !remove.isPending) remove.mutate();
        }}
      >
        <Field label="Your password" error={wrong ? 'The password is not correct.' : undefined}>
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              type="password"
              autoComplete="current-password"
              value={password}
              aria-describedby={describedBy}
              aria-invalid={invalid}
              onChange={(e) => setPassword(e.target.value)}
            />
          )}
        </Field>
      </form>
      {remove.isError && !wrong && (
        <Alert tone="danger" title="The account was not deleted" live>
          {remove.error.message}
        </Alert>
      )}
    </Dialog>
  );
}

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import type { User } from '@/api/types';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { decodeToken, useAuth } from '@/stores/auth';
import { homeOf } from './home';
import { SignInForm } from './sign-in-form';

/**
 * Session expired (UX spec S1-E2, component library "Dialog: Session expired"): a sign-in dialog over the page.
 * The page keeps its state; after signing in as the same user the work continues at the same step.
 */
export function SessionDialog() {
  const { expired, session, signIn, signOut } = useAuth();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const me = useQuery<User>({ queryKey: ['me'], enabled: false });
  return (
    <Dialog
      open={expired}
      onOpenChange={() => undefined}
      dismissible={false}
      title="Your session has expired"
      description="Sign in again to continue where you stopped. What you entered on this page is kept."
      footer={
        <Button
          variant="secondary"
          onClick={() => {
            navigate('/sign-in', { replace: true });
            signOut();
          }}
        >
          Sign out
        </Button>
      }
    >
      <SignInForm
        defaultEmail={me.data?.email}
        onSignedIn={(t) => {
          const same = decodeToken(t.accessToken)?.userId === session?.userId;
          signIn(t.accessToken);
          if (same) void qc.invalidateQueries();
          else navigate(homeOf(decodeToken(t.accessToken)?.roles ?? []), { replace: true });
        }}
      />
    </Dialog>
  );
}

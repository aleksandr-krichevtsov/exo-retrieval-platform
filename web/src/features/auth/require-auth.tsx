import { ShieldAlert } from 'lucide-react';
import { Link, Navigate, Outlet, useLocation } from 'react-router-dom';
import type { Role } from '@/api/types';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { PageHeader } from '@/components/layout/page-header';
import { useAuth } from '@/stores/auth';
import { ROLE_LABEL, homeOf } from './home';

const list = (roles: Role[]) => roles.map((r) => ROLE_LABEL[r].toLowerCase()).join(' or ');

/**
 * Route guard. No session → sign-in page and back afterwards. A section the role cannot use is not in the
 * sidebar; a direct link to it opens a page that says which role is needed (UX spec, Section 4).
 */
export function RequireAuth({ roles }: { roles?: Role[] }) {
  const session = useAuth((s) => s.session);
  const signedOut = useAuth((s) => s.signedOut);
  const location = useLocation();
  if (!session)
    return <Navigate to="/sign-in" replace state={signedOut ? null : { from: location.pathname + location.search }} />;
  if (roles && !session.roles.some((r) => roles.includes(r))) {
    return (
      <>
        <PageHeader title="Not available for your role" />
        <EmptyState
          icon={<ShieldAlert />}
          title={`This section needs the role ${list(roles)}`}
          action={
            <Button asChild variant="secondary">
              <Link to={homeOf(session.roles)}>Go to your start page</Link>
            </Button>
          }
        >
          Your role: {list(session.roles)}. Ask an administrator if you need access.
        </EmptyState>
      </>
    );
  }
  return <Outlet />;
}

import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { AuthLayout } from '@/components/layout/auth-layout';
import { Alert } from '@/components/ui/alert';
import { homeOf } from '@/features/auth/home';
import { SignInForm } from '@/features/auth/sign-in-form';
import { decodeToken, useAuth } from '@/stores/auth';
import { useEffect } from 'react';

/** Sign in (UX spec S3 step 1, Figure 5). */
export function SignInPage() {
  const { session, notice, signIn } = useAuth();
  const navigate = useNavigate();
  const from = (useLocation().state as { from?: string } | null)?.from;
  useEffect(() => {
    document.title = 'Sign in · Exo Retrieval';
  }, []);

  if (session) return <Navigate to={homeOf(session.roles)} replace />;

  return (
    <AuthLayout title="Sign in" subtitle="Retrieve atmospheric parameters and keep every result traceable.">
      {notice && <Alert tone="info" title={notice} live />}
      <SignInForm
        onSignedIn={(t) => {
          signIn(t.accessToken);
          navigate(from ?? homeOf(decodeToken(t.accessToken)?.roles ?? []), { replace: true });
        }}
      />
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <Link to="/reset-password" className="inline-flex min-h-touch items-center">
          Forgot password?
        </Link>
        <span className="text-muted">
          No account? <Link to="/register">Create one</Link>
        </span>
      </div>
      <p className="text-[0.8125rem] text-muted">Public result pages can be read without an account.</p>
    </AuthLayout>
  );
}

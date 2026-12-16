import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import { lazy, Suspense, useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { configureClient } from '@/api/client';
import { AppShell } from '@/components/layout/app-shell';
import { ErrorBoundary } from '@/components/layout/error-boundary';
import { PageSkeleton } from '@/components/ui/skeleton';
import { Toaster } from '@/components/ui/toaster';
import { homeOf } from '@/features/auth/home';
import { RequireAuth } from '@/features/auth/require-auth';
import { useSessionTimer } from '@/features/auth/session-timer';
import { createQueryClient } from '@/lib/query-client';
import { useAuth } from '@/stores/auth';
import { useDeviceAttributes, useKeyboardAware } from '@/lib/use-device';

/**
 * Every page is a separate chunk, loaded when its route is opened (code splitting by route, Direction 3).
 * The sign-in page is the entry for most visits, so it is loaded the same way and stays small.
 */
const page = <K extends string>(load: () => Promise<Record<K, React.ComponentType>>, name: K) =>
  lazy(async () => ({ default: (await load())[name] }));

const SignInPage = page(() => import('@/pages/sign-in'), 'SignInPage');
const RegisterPage = page(() => import('@/pages/register'), 'RegisterPage');
const ResetPasswordPage = page(() => import('@/pages/reset-password'), 'ResetPasswordPage');
const PublicResultPage = page(() => import('@/pages/public-result'), 'PublicResultPage');
const DesignSystemPage = page(() => import('@/pages/design-system'), 'DesignSystemPage');
const RetrievePage = page(() => import('@/pages/retrieve'), 'RetrievePage');
const ResultsPage = page(() => import('@/pages/results'), 'ResultsPage');
const ResultDetailPage = page(() => import('@/pages/result-detail'), 'ResultDetailPage');
const BatchesPage = page(() => import('@/pages/batches'), 'BatchesPage');
const NewBatchPage = page(() => import('@/pages/batch-new'), 'NewBatchPage');
const BatchDetailPage = page(() => import('@/pages/batch-detail'), 'BatchDetailPage');
const AssistantPage = page(() => import('@/pages/assistant'), 'AssistantPage');
const AnalyticsPage = page(() => import('@/pages/analytics'), 'AnalyticsPage');
const RegistryPage = page(() => import('@/pages/registry'), 'RegistryPage');
const ReportsPage = page(() => import('@/pages/reports'), 'ReportsPage');
const ModelsAndDataPage = page(() => import('@/pages/models-and-data'), 'ModelsAndDataPage');
const NotFoundPage = page(() => import('@/pages/not-found'), 'NotFoundPage');

// The API client reads the token from the store. A rejected token while the user works opens the sign-in dialog
// over the page (UX spec S1-E2); the page and its form stay as they are.
configureClient(
  () => useAuth.getState().session?.token ?? null,
  () => useAuth.getState().expire(),
);

/**
 * Cached server data belong to one user. When the user changes (sign-out, or another account signs in) the cache
 * is cleared, so nothing of the previous user can be shown to the next one. Signing in again as the same user after
 * an expired session keeps the cache, so the page can continue.
 */
function useClearCacheOnUserChange(client: QueryClient) {
  useEffect(() => {
    let user = useAuth.getState().session?.userId ?? null;
    return useAuth.subscribe((s) => {
      const next = s.session?.userId ?? null;
      if (next !== user) {
        if (user !== null) client.clear();
        user = next;
      }
    });
  }, [client]);
}

function Home() {
  const session = useAuth((s) => s.session);
  return <Navigate to={session ? homeOf(session.roles) : '/sign-in'} replace />;
}

/**
 * Routes (UX spec, Section 4 "What each role sees"). Role checks here only shape the interface; every service
 * checks the token and the role again.
 */
export function AppRoutes() {
  useSessionTimer();
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/sign-in" element={<SignInPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route path="/public/:publicId" element={<PublicResultPage />} />
        <Route path="/design-system" element={<DesignSystemPage />} />
        <Route element={<RequireAuth />}>
          <Route element={<AppShell />}>
            <Route element={<RequireAuth roles={['researcher']} />}>
              <Route path="/retrieve" element={<RetrievePage />} />
              <Route path="/results" element={<ResultsPage />} />
              <Route path="/batches" element={<BatchesPage />} />
              <Route path="/batches/new" element={<NewBatchPage />} />
              <Route path="/batches/:id" element={<BatchDetailPage />} />
            </Route>
            <Route path="/results/:id" element={<ResultDetailPage />} />
            <Route element={<RequireAuth roles={['curator', 'admin']} />}>
              <Route path="/registry" element={<RegistryPage />} />
            </Route>
            <Route path="/reports" element={<ReportsPage />} />
            <Route path="/analytics" element={<AnalyticsPage />} />
            <Route path="/assistant" element={<AssistantPage />} />
            <Route element={<RequireAuth roles={['admin']} />}>
              <Route path="/admin/models" element={<ModelsAndDataPage />} />
            </Route>
          </Route>
        </Route>
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </Suspense>
  );
}

/**
 * Device detection and the on-screen keyboard fallback on every page, signed in or not (Adaptive UI). A component of its
 * own, so a resize re-renders only this one and not the whole application.
 */
function DeviceWatcher() {
  useDeviceAttributes();
  useKeyboardAware();
  return null;
}

export function App() {
  const [client] = useState(createQueryClient);
  useClearCacheOnUserChange(client);
  return (
    <ErrorBoundary>
      <DeviceWatcher />
      <QueryClientProvider client={client}>
        <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
          <AppRoutes />
        </BrowserRouter>
        <Toaster />
      </QueryClientProvider>
    </ErrorBoundary>
  );
}

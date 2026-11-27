import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query';
import { ApiError } from '@/api/client';
import { toast } from '@/stores/toast';

declare module '@tanstack/react-query' {
  interface Register {
    /** silent: the component shows the error itself (forms, dialogs), so no toast. */
    mutationMeta: { silent?: boolean };
    queryMeta: { silent?: boolean };
  }
}

/** Retry only what can succeed on a second try: network errors, 429 and 5xx; never 4xx. */
export function shouldRetry(failureCount: number, error: unknown): boolean {
  if (error instanceof ApiError && error.status !== 0 && error.status !== 429 && error.status < 500) return false;
  return failureCount < 2;
}

/**
 * Global error handling: pages show a load error in place (with the message); a background refetch
 * that fails after data were shown, and any mutation error not handled by the form, becomes a toast.
 */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    queryCache: new QueryCache({
      onError: (error, query) => {
        if (query.meta?.silent || query.state.data === undefined) return;
        toast.error('Could not refresh the data', error.message);
      },
    }),
    mutationCache: new MutationCache({
      onError: (error, _v, _c, mutation) => {
        if (mutation.meta?.silent || (error instanceof ApiError && error.status === 401)) return;
        toast.error('The action failed', error.message);
      },
    }),
    defaultOptions: {
      queries: { retry: shouldRetry, staleTime: 30_000, refetchOnWindowFocus: false },
      mutations: { retry: false },
    },
  });
}

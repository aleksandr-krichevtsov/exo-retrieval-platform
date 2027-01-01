import { render, screen } from '@testing-library/react';
import { Suspense } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ErrorBoundary } from '@/components/layout/error-boundary';
import { useAuth } from '@/stores/auth';
import { forgetFailedPages, lazyPage, loadWithRetry } from './lazy-page';

const lost = () => Promise.reject(new TypeError('Failed to fetch dynamically imported module'));

describe('Page files loaded on demand (usability test, UP-02)', () => {
  it('tries again after a lost request and gives up after the last wait', async () => {
    const once = vi.fn().mockImplementationOnce(lost).mockResolvedValue('page');
    await expect(loadWithRetry(once, [1, 1])).resolves.toBe('page');
    expect(once).toHaveBeenCalledTimes(2);

    const never = vi.fn(lost);
    await expect(loadWithRetry(never, [1, 1])).rejects.toThrow('Failed to fetch');
    expect(never).toHaveBeenCalledTimes(3);
  });

  it('shows the page although the first request for its file failed', async () => {
    const load = vi
      .fn()
      .mockImplementationOnce(lost)
      .mockResolvedValue({ Page: () => <h1>Result</h1> });
    const Page = lazyPage<'Page'>(load, 'Page');
    render(
      <ErrorBoundary page resetKey="/a">
        <Suspense fallback="…">
          <Page />
        </Suspense>
      </ErrorBoundary>,
    );
    expect(await screen.findByRole('heading', { name: 'Result' })).toBeInTheDocument();
  });

  it('keeps the error inside the page, tells a researcher where the result is, and clears it on another address', () => {
    const roles = vi.spyOn(useAuth.getState(), 'hasRole').mockReturnValue(true);
    const Broken = () => {
      throw new Error('broken');
    };
    const tree = (key: string, child: React.ReactNode) => (
      <>
        <nav>Sidebar</nav>
        <ErrorBoundary page resetKey={key}>
          {child}
        </ErrorBoundary>
      </>
    );
    const { rerender } = render(tree('/results/1', <Broken />));
    expect(screen.getByRole('heading', { name: 'This page could not be opened' })).toBeInTheDocument();
    expect(screen.getByText(/A finished retrieval is in My results\. Reload the page/)).toBeInTheDocument();
    expect(screen.getByText('Sidebar')).toBeInTheDocument();
    rerender(tree('/results', <p>My results</p>));
    expect(screen.getByText('My results')).toBeInTheDocument();
    roles.mockRestore();
  });

  it('asks for a lost page again after the user went to another address', async () => {
    let online = false;
    const load = vi.fn(() => (online ? Promise.resolve({ Page: () => <h1>Result</h1> }) : lost()));
    const Page = lazyPage<'Page'>(load, 'Page', []);
    const tree = (key: string, child: React.ReactNode) => (
      <ErrorBoundary page resetKey={key}>
        <Suspense fallback="…">{child}</Suspense>
      </ErrorBoundary>
    );
    const { rerender } = render(tree('/results/1', <Page />));
    expect(await screen.findByText('This page could not be opened')).toBeInTheDocument();
    online = true;
    rerender(tree('/results', <h1>My results</h1>));
    expect(screen.getByText('My results')).toBeInTheDocument();
    rerender(tree('/results/1', <Page />));
    expect(await screen.findByRole('heading', { name: 'Result' })).toBeInTheDocument();
    expect(load).toHaveBeenCalledTimes(2);
    forgetFailedPages(); // nothing left to forget
  });
});

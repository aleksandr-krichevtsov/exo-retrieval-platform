import { RotateCcw } from 'lucide-react';
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { forgetFailedPages } from '@/lib/lazy-page';
import { logger } from '@/lib/logger';
import { focusPageHeading } from '@/lib/use-route-focus';
import { useAuth } from '@/stores/auth';
import { Alert } from '../ui/alert';
import { Button } from '../ui/button';
import { PageHeader } from './page-header';

interface Props {
  children: ReactNode;
  /** Inside the layout: the sidebar stays, and the error goes away when `resetKey` (the address) changes. */
  page?: boolean;
  resetKey?: string;
}

/** Catches rendering errors so one broken part does not leave a blank page. */
export class ErrorBoundary extends Component<Props, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    logger.error('render error', { message: error.message, stack: info.componentStack });
  }

  componentDidUpdate(prev: Props, before: { error: Error | null }) {
    if (!this.props.page) return;
    // The router shows a new address and the error of its page in one step: that error is new and stays.
    if (this.state.error && !before.error) return focusPageHeading();
    if (prev.resetKey === this.props.resetKey) return;
    forgetFailedPages();
    if (this.state.error) this.setState({ error: null }, focusPageHeading);
  }

  render() {
    if (!this.state.error) return this.props.children;
    if (this.props.page)
      return (
        <>
          <PageHeader title="This page could not be opened" />
          <Alert tone="danger" title="Nothing that was stored is lost" live>
            <p>
              {useAuth.getState().hasRole('researcher') && 'A finished retrieval is in My results. '}
              Reload the page to try again; you stay signed in.
            </p>
            <Button className="mt-2.5" size="sm" variant="secondary" onClick={() => window.location.reload()}>
              <RotateCcw aria-hidden /> Reload the page
            </Button>
          </Alert>
        </>
      );
    return (
      <div className="mx-auto flex max-w-xl flex-col gap-4 p-6">
        <Alert tone="danger" title="This page could not be shown">
          Something went wrong in the interface. Reload the page; if it happens again, the error has been logged in the
          browser console.
        </Alert>
        <Button className="self-start" onClick={() => window.location.reload()}>
          Reload the page
        </Button>
      </div>
    );
  }
}

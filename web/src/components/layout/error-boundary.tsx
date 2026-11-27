import { Component, type ErrorInfo, type ReactNode } from 'react';
import { logger } from '@/lib/logger';
import { Alert } from '../ui/alert';
import { Button } from '../ui/button';

/** Catches rendering errors so one broken part does not leave a blank page. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    logger.error('render error', { message: error.message, stack: info.componentStack });
  }

  render() {
    if (!this.state.error) return this.props.children;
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

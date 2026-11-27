import { Compass } from 'lucide-react';
import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';

export function NotFoundPage() {
  useEffect(() => {
    document.title = 'Page not found · Exo Retrieval';
  }, []);
  return (
    <main id="main" className="grid min-h-dvh place-items-center px-4">
      <EmptyState
        icon={<Compass />}
        level={1}
        title="Page not found"
        action={
          <Button asChild>
            <Link to="/">Go to the start page</Link>
          </Button>
        }
      >
        The address may be mistyped, or the page has moved.
      </EmptyState>
    </main>
  );
}

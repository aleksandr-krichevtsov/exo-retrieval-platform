import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { pageList } from '@/lib/page-list';
import { Pagination } from './pagination';

describe('Pagination', () => {
  it('lists all pages when there are few', () => expect(pageList(2, 5)).toEqual([1, 2, 3, 4, 5]));
  it('shortens long lists with ellipses (UX spec: 1 2 3 … 8)', () =>
    expect(pageList(2, 8)).toEqual([1, 2, 3, '…', 7, 8]));
  it('marks the current page and moves to another one', async () => {
    const onPage = vi.fn();
    render(<Pagination page={1} pages={3} onPage={onPage} />);
    expect(screen.getByRole('button', { name: 'Page 1' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('button', { name: 'Previous page' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(onPage).toHaveBeenCalledWith(2);
  });
  it('is hidden when there is one page', () => {
    const { container } = render(<Pagination page={1} pages={1} onPage={() => undefined} />);
    expect(container).toBeEmptyDOMElement();
  });
});

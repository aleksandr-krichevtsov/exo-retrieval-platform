import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureClient } from '@/api/client';
import { jsonResponse, renderWithProviders } from '@/test/render';
import { DeleteAccountDialog } from './delete-account-dialog';

describe('DeleteAccountDialog (BA 2.8)', () => {
  const fetchMock = vi.fn();
  const onDeleted = vi.fn();
  const open = () =>
    renderWithProviders(<DeleteAccountDialog open onOpenChange={() => undefined} onDeleted={onDeleted} />);
  const confirm = async (password: string) => {
    await userEvent.clear(screen.getByLabelText('Your password'));
    await userEvent.type(screen.getByLabelText('Your password'), password);
    await userEvent.click(screen.getByRole('button', { name: 'Delete my account' }));
  };
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    configureClient(
      () => 'tok',
      () => undefined,
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    fetchMock.mockReset();
    onDeleted.mockReset();
  });

  it('needs the password; a wrong one deletes nothing, also not the conversations', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ statusCode: 403, message: 'The password is not correct' }, 403));
    open();
    expect(screen.getByRole('button', { name: 'Delete my account' })).toBeDisabled();
    await confirm('wrong');
    expect(await screen.findByText('The password is not correct.')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(onDeleted).not.toHaveBeenCalled();
  });

  it('deletes the account, then the conversations with the assistant', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ message: 'ok' }))
      .mockResolvedValueOnce(jsonResponse({ sessionsDeleted: 2 }));
    open();
    await confirm('right');
    await waitFor(() => expect(onDeleted).toHaveBeenCalledWith(expect.stringContaining('your conversations')));
    expect(fetchMock.mock.calls.map(([url, init]) => `${init.method} ${url}`)).toEqual([
      'POST /api/identity/users/me/delete',
      'DELETE /api/assistant/v1/profile',
    ]);
  });

  it('says when the conversations disappear if the assistant does not answer, and shows a failed deletion', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ statusCode: 503, message: 'Down' }, 503));
    open();
    await confirm('right');
    expect(await screen.findByText('The account was not deleted')).toBeInTheDocument();
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ message: 'ok' }))
      .mockResolvedValueOnce(jsonResponse({ statusCode: 503, message: 'Down' }, 503));
    await confirm('right');
    await waitFor(() => expect(onDeleted).toHaveBeenCalledWith(expect.stringContaining('within 90 days')));
  });
});

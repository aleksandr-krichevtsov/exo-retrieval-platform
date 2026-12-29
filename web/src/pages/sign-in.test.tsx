import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureClient } from '@/api/client';
import { useAuth } from '@/stores/auth';
import { jsonResponse, renderWithProviders } from '@/test/render';
import { SignInPage } from './sign-in';

const b64 = (o: object) => btoa(JSON.stringify(o)).replace(/=+$/, '');
const token = `${b64({ alg: 'HS256' })}.${b64({ sub: 'u1', roles: ['researcher'], exp: Math.floor(Date.now() / 1000) + 3600 })}.sig`;

function renderPage() {
  return renderWithProviders(
    <Routes>
      <Route path="/sign-in" element={<SignInPage />} />
      <Route path="/results" element={<p>My results page</p>} />
    </Routes>,
    { route: '/sign-in' },
  );
}

describe('Sign-in form', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    configureClient(
      () => null,
      () => undefined,
    );
    useAuth.setState({ session: null, notice: null });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    fetchMock.mockReset();
    sessionStorage.clear();
  });

  it('shows field errors and sends nothing when the form is empty', async () => {
    renderPage();
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Enter your e-mail address.')).toBeInTheDocument();
    expect(screen.getByText('Enter your password.')).toBeInTheDocument();
    expect(screen.getByLabelText('E-mail')).toHaveAttribute('aria-invalid', 'true');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('checks the e-mail when the field is left (UX spec, Section 8: "Add the part after @.")', async () => {
    renderPage();
    await userEvent.type(screen.getByLabelText('E-mail'), 'tom.novak@');
    await userEvent.tab();
    expect(await screen.findByText('Add the part after @.')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('after wrong credentials keeps the e-mail, clears and marks the password, offers a reset (S3-A1)', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ statusCode: 401, message: 'E-mail or password is not correct' }, 401));
    renderPage();
    await userEvent.type(screen.getByLabelText('E-mail'), 'tom.novak@example.org');
    await userEvent.type(screen.getByLabelText('Password'), 'wrong-password-1');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('E-mail or password is not correct')).toBeInTheDocument();
    expect(screen.getByLabelText('E-mail')).toHaveValue('tom.novak@example.org');
    expect(screen.getByLabelText('Password')).toHaveValue('');
    expect(screen.getByLabelText('Password')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('Enter your password again.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'reset your password' })).toHaveAttribute('href', '/reset-password');
    expect(useAuth.getState().session).toBeNull();
  });

  it('stores the session and opens the start page of the role (S3 step 1: My results)', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ accessToken: token, expiresIn: 3600 }));
    renderPage();
    await userEvent.type(screen.getByLabelText('E-mail'), 'tom.novak@example.org');
    await userEvent.type(screen.getByLabelText('Password'), 'Test-password-1');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('My results page')).toBeInTheDocument();
    await waitFor(() => expect(useAuth.getState().session?.roles).toEqual(['researcher']));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      email: 'tom.novak@example.org',
      password: 'Test-password-1',
    });
  });

  it('constrains the decorative artwork inside a clipped relative container so desktop auth screens do not overflow (DEF-036)', () => {
    const { container } = renderPage();
    const art = container.querySelector('svg[viewBox="0 0 900 900"]');
    expect(art).not.toBeNull();
    expect(art?.getAttribute('class')).toContain('absolute');
    expect(art?.parentElement?.className).toContain('relative');
    expect(art?.parentElement?.className).toContain('overflow-hidden');
  });
});

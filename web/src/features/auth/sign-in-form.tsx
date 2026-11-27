import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link } from 'react-router-dom';
import { ApiError } from '@/api/client';
import { identityApi } from '@/api/endpoints';
import type { Token } from '@/api/types';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import { signInSchema, type SignInValues } from './schemas';

/**
 * Sign-in form (UX spec S3, Figure 5). After a failed attempt the e-mail is kept, the password is cleared and
 * marked, and the message offers a password reset. Fields are checked when they are left.
 */
export function SignInForm({
  defaultEmail = '',
  onSignedIn,
}: {
  defaultEmail?: string;
  onSignedIn: (t: Token) => void;
}) {
  const [show, setShow] = useState(false);
  const form = useForm<SignInValues>({
    resolver: zodResolver(signInSchema),
    mode: 'onTouched',
    defaultValues: { email: defaultEmail, password: '' },
  });
  const { errors } = form.formState;
  const login = useMutation({
    meta: { silent: true },
    mutationFn: (v: SignInValues) => identityApi.login(v.email.trim(), v.password),
    onSuccess: onSignedIn,
    onError: (e) => {
      if (e instanceof ApiError && e.status === 401) {
        form.resetField('password');
        form.setError('password', { message: 'Enter your password again.' });
        form.setFocus('password');
      }
    },
  });
  const wrong = login.error instanceof ApiError && login.error.status === 401;

  return (
    <form noValidate className="flex flex-col gap-4" onSubmit={form.handleSubmit((v) => login.mutate(v))}>
      {wrong && (
        <Alert tone="danger" title="E-mail or password is not correct" live>
          Check both and try again, or <Link to="/reset-password">reset your password</Link>.
        </Alert>
      )}
      {login.isError && !wrong && (
        <Alert tone="danger" title="You were not signed in" live>
          {login.error.message}
        </Alert>
      )}
      <Field label="E-mail" error={errors.email?.message}>
        {({ id, describedBy, invalid }) => (
          <Input
            id={id}
            type="email"
            autoComplete="username"
            aria-describedby={describedBy}
            aria-invalid={invalid}
            {...form.register('email')}
          />
        )}
      </Field>
      <Field label="Password" error={errors.password?.message}>
        {({ id, describedBy, invalid }) => (
          <div className="relative">
            <Input
              id={id}
              type={show ? 'text' : 'password'}
              autoComplete="current-password"
              className="pr-20"
              aria-describedby={describedBy}
              aria-invalid={invalid}
              {...form.register('password')}
            />
            <button
              type="button"
              className="absolute inset-y-0 right-0 min-w-touch px-3 text-[0.8125rem] font-medium text-primary"
              aria-pressed={show}
              aria-label={show ? 'Hide password' : 'Show password'}
              onClick={() => setShow((v) => !v)}
            >
              {show ? 'Hide' : 'Show'}
            </button>
          </div>
        )}
      </Field>
      <Button type="submit" loading={login.isPending} className="w-full">
        Sign in
      </Button>
    </form>
  );
}

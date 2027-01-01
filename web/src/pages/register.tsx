import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useNavigate } from 'react-router-dom';
import { ApiError } from '@/api/client';
import { identityApi } from '@/api/endpoints';
import { AuthLayout } from '@/components/layout/auth-layout';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import { PrivacyNotice } from '@/features/account/privacy-notice';
import { registerSchema, type RegisterValues } from '@/features/auth/schemas';
import { useAuth } from '@/stores/auth';

/** Create account (UX spec navigation: guest). New accounts get the researcher role (BA US-5.4). */
export function RegisterPage() {
  const navigate = useNavigate();
  useEffect(() => {
    document.title = 'Create account · Exo Retrieval';
  }, []);
  const form = useForm<RegisterValues>({
    resolver: zodResolver(registerSchema),
    mode: 'onTouched',
    defaultValues: { fullName: '', email: '', password: '', confirm: '' },
  });
  const { errors } = form.formState;
  const register = useMutation({
    meta: { silent: true },
    mutationFn: (v: RegisterValues) => identityApi.register(v.fullName.trim(), v.email.trim(), v.password),
    onSuccess: () => {
      useAuth.setState({ notice: 'Your account was created. Sign in with your e-mail and password.' });
      navigate('/sign-in');
    },
    onError: (e) => {
      if (e instanceof ApiError && e.status === 409)
        form.setError('email', { message: 'An account with this e-mail already exists.' });
    },
  });
  const conflict = register.error instanceof ApiError && register.error.status === 409;

  return (
    <AuthLayout title="Create an account" subtitle="New accounts get the researcher role.">
      {register.isError && !conflict && (
        <Alert tone="danger" title="The account was not created" live>
          {register.error.message}
        </Alert>
      )}
      <form noValidate className="flex flex-col gap-3" onSubmit={form.handleSubmit((v) => register.mutate(v))}>
        <Field label="Full name" error={errors.fullName?.message}>
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              autoComplete="name"
              aria-describedby={describedBy}
              aria-invalid={invalid}
              {...form.register('fullName')}
            />
          )}
        </Field>
        <Field label="E-mail" error={errors.email?.message}>
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              type="email"
              autoComplete="email"
              aria-describedby={describedBy}
              aria-invalid={invalid}
              {...form.register('email')}
            />
          )}
        </Field>
        <Field
          label="Password"
          error={errors.password?.message}
          help="At least 10 characters with a letter and a digit."
        >
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              type="password"
              autoComplete="new-password"
              aria-describedby={describedBy}
              aria-invalid={invalid}
              {...form.register('password')}
            />
          )}
        </Field>
        <Field label="Repeat the password" error={errors.confirm?.message}>
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              type="password"
              autoComplete="new-password"
              aria-describedby={describedBy}
              aria-invalid={invalid}
              {...form.register('confirm')}
            />
          )}
        </Field>
        <PrivacyNotice />
        <Button type="submit" loading={register.isPending} className="w-full">
          Create account
        </Button>
      </form>
      <p className="text-sm text-muted">
        Already registered? <Link to="/sign-in">Sign in</Link>
      </p>
    </AuthLayout>
  );
}

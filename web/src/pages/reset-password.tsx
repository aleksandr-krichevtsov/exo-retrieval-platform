import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { identityApi } from '@/api/endpoints';
import { AuthLayout } from '@/components/layout/auth-layout';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import {
  resetConfirmSchema,
  resetRequestSchema,
  type ResetConfirmValues,
  type ResetRequestValues,
} from '@/features/auth/schemas';
import { useAuth } from '@/stores/auth';

/** Step 1: ask for a reset link. The answer does not reveal whether an account exists. */
function RequestForm() {
  const form = useForm<ResetRequestValues>({
    resolver: zodResolver(resetRequestSchema),
    mode: 'onTouched',
    defaultValues: { email: '' },
  });
  const send = useMutation({
    meta: { silent: true },
    mutationFn: (v: ResetRequestValues) => identityApi.requestPasswordReset(v.email.trim()),
  });
  if (send.isSuccess)
    return (
      <Alert tone="success" title="Check your e-mail" live>
        {send.data.message}
      </Alert>
    );
  return (
    <form noValidate className="flex flex-col gap-4" onSubmit={form.handleSubmit((v) => send.mutate(v))}>
      {send.isError && (
        <Alert tone="danger" title="The link was not sent" live>
          {send.error.message}
        </Alert>
      )}
      <Field label="E-mail" error={form.formState.errors.email?.message}>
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
      <Button type="submit" loading={send.isPending} className="w-full">
        Send reset link
      </Button>
    </form>
  );
}

/** Step 2: the link from the e-mail opens this form with its token. */
function NewPasswordForm({ token }: { token: string }) {
  const navigate = useNavigate();
  const form = useForm<ResetConfirmValues>({
    resolver: zodResolver(resetConfirmSchema),
    mode: 'onTouched',
    defaultValues: { password: '', confirm: '' },
  });
  const { errors } = form.formState;
  const save = useMutation({
    meta: { silent: true },
    mutationFn: (v: ResetConfirmValues) => identityApi.confirmPasswordReset(token, v.password),
    onSuccess: (m) => {
      useAuth.setState({ notice: m.message });
      navigate('/sign-in', { replace: true });
    },
  });
  return (
    <form noValidate className="flex flex-col gap-4" onSubmit={form.handleSubmit((v) => save.mutate(v))}>
      {save.isError && (
        <Alert tone="danger" title="The password was not changed" live>
          {save.error.message}{' '}
          {/expired|not valid/.test(save.error.message) && <Link to="/reset-password">Ask for a new link</Link>}
        </Alert>
      )}
      <Field
        label="New password"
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
      <Field label="Repeat the new password" error={errors.confirm?.message}>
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
      <Button type="submit" loading={save.isPending} className="w-full">
        Set new password
      </Button>
    </form>
  );
}

/** Reset password (UX spec navigation: guest; message "…or reset your password"). */
export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const token = params.get('token');
  useEffect(() => {
    document.title = 'Reset password · Exo Retrieval';
  }, []);
  return (
    <AuthLayout
      title={token ? 'Choose a new password' : 'Reset your password'}
      subtitle={
        token
          ? 'The link from the e-mail works once, for 30 minutes.'
          : 'We will send a link to the e-mail address of your account.'
      }
    >
      {token ? <NewPasswordForm token={token} /> : <RequestForm />}
      <p className="text-sm text-muted">
        Remembered it? <Link to="/sign-in">Sign in</Link>
      </p>
    </AuthLayout>
  );
}

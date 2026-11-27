import { z } from 'zod';

/** E-mail messages of the UX specification (Section 8): a missing domain is named precisely. */
const email = z
  .string()
  .trim()
  .min(1, 'Enter your e-mail address.')
  .max(254, 'Use at most 254 characters.')
  .superRefine((v, ctx) => {
    if (v === '') return;
    if (!v.includes('@'))
      ctx.addIssue({ code: 'custom', message: 'Add the @ and the part after it, for example name@institute.org.' });
    else if (/@\s*$/.test(v)) ctx.addIssue({ code: 'custom', message: 'Add the part after @.' });
    else if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v))
      ctx.addIssue({ code: 'custom', message: 'Enter a valid e-mail address, for example name@institute.org.' });
  });

/** Same rules as the identity service (services/identity/src/dto.ts), so the user sees the error before sending. */
const newPassword = z
  .string()
  .min(10, 'Use at least 10 characters.')
  .max(128, 'Use at most 128 characters.')
  .regex(/(?=.*[A-Za-z])(?=.*\d)/, 'Use at least one letter and one digit.');

export const signInSchema = z.object({
  email,
  password: z.string().min(1, 'Enter your password.'),
});
export type SignInValues = z.infer<typeof signInSchema>;

export const registerSchema = z
  .object({
    fullName: z.string().trim().min(1, 'Enter your name.').max(200, 'Use at most 200 characters.'),
    email,
    password: newPassword,
    confirm: z.string().min(1, 'Repeat the password.'),
  })
  .refine((v) => v.password === v.confirm, { path: ['confirm'], message: 'The passwords do not match.' });
export type RegisterValues = z.infer<typeof registerSchema>;

export const resetRequestSchema = z.object({ email });
export type ResetRequestValues = z.infer<typeof resetRequestSchema>;

export const resetConfirmSchema = z
  .object({ password: newPassword, confirm: z.string().min(1, 'Repeat the password.') })
  .refine((v) => v.password === v.confirm, { path: ['confirm'], message: 'The passwords do not match.' });
export type ResetConfirmValues = z.infer<typeof resetConfirmSchema>;

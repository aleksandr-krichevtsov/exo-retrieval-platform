import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { Loader2 } from 'lucide-react';
import { forwardRef, type ButtonHTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap max-[21.99em]:whitespace-normal max-[21.99em]:text-center rounded-control border font-medium no-underline transition-[filter] ' +
    'px-4 text-sm disabled:cursor-not-allowed disabled:opacity-45 [&_svg]:size-4 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        primary: 'border-transparent bg-primary-solid text-on-primary hover:brightness-110',
        secondary: 'border-control-border bg-transparent text-text hover:bg-surface2',
        ghost: 'border-transparent bg-transparent text-primary hover:bg-surface2',
        danger: 'border-danger bg-transparent text-danger hover:bg-danger-bg',
      },
      // min-h-touch is set per size, not in the base classes: tailwind-merge does not know the custom `touch` value and
      // would keep both heights. Small buttons are 36 px with a mouse and 44 px on touch screens.
      size: {
        md: 'min-h-touch',
        sm: 'min-h-9 px-3 text-[0.8125rem] pointer-coarse:min-h-touch',
        icon: 'min-h-touch min-w-touch px-0',
      },
    },
    defaultVariants: { variant: 'primary', size: 'md' },
  },
);

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  asChild?: boolean;
  /** Shows a spinner, keeps the width and blocks repeated clicks while a request runs. */
  loading?: boolean;
}

/** Button (shadcn/ui pattern, themed with the platform tokens). States: default, hover, focus, disabled, loading. */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild, loading, disabled, children, ...props }, ref) => {
    const Comp = asChild ? Slot : 'button';
    return (
      <Comp
        ref={ref}
        className={cn(buttonVariants({ variant, size }), className)}
        disabled={disabled || loading}
        aria-busy={loading || undefined}
        {...props}
      >
        {loading ? (
          <>
            <Loader2 className="animate-spin" aria-hidden />
            {children}
          </>
        ) : (
          children
        )}
      </Comp>
    );
  },
);
Button.displayName = 'Button';

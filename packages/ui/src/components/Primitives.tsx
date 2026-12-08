import React from 'react';
import { cn } from '../utils';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'outline';
  size?: 'xs' | 'sm' | 'md';
  loading?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = 'secondary', size = 'md', loading, disabled, children, ...props }, ref) => {
    const variants: Record<NonNullable<ButtonProps['variant']>, string> = {
      primary:
        'bg-[#FFFFFF] text-[#09090B] hover:bg-[#E4E4E7] border border-transparent font-medium',
      secondary:
        'bg-[#19191D] text-[#F4F4F5] hover:bg-[#222226] border border-[#29292E]',
      outline:
        'bg-transparent text-[#F4F4F5] hover:bg-[#19191D] border border-[#29292E]',
      ghost:
        'bg-transparent text-[#A1A1AA] hover:text-[#F4F4F5] hover:bg-[#19191D] border border-transparent',
      danger:
        'bg-[#EF4444]/10 text-[#EF4444] hover:bg-[#EF4444]/20 border border-[#EF4444]/30',
    };

    const sizes: Record<NonNullable<ButtonProps['size']>, string> = {
      xs: 'h-7 px-2.5 text-xs rounded',
      sm: 'h-8 px-3 text-xs rounded-md',
      md: 'h-9 px-3.5 text-sm rounded-md',
    };

    return (
      <button
        ref={ref}
        disabled={disabled || loading}
        className={cn(
          'inline-flex items-center justify-center gap-2 whitespace-nowrap transition-colors duration-150',
          'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#FFFFFF]/70',
          'disabled:opacity-50 disabled:pointer-events-none cursor-pointer',
          variants[variant],
          sizes[size],
          className,
        )}
        {...props}
      >
        {loading && (
          <span
            className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent"
            aria-hidden="true"
          />
        )}
        {children}
      </button>
    );
  },
);
Button.displayName = 'Button';

export function Card({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        'rounded-lg border border-[#29292E] bg-[#141417] text-[#F4F4F5]',
        className,
      )}
    >
      {children}
    </div>
  );
}

export function Badge({
  variant = 'neutral',
  className,
  children,
}: {
  variant?: 'neutral' | 'success' | 'warning' | 'error' | 'info' | 'accent';
  className?: string;
  children: React.ReactNode;
}) {
  const styles: Record<string, string> = {
    neutral: 'bg-[#19191D] text-[#A1A1AA] border-[#29292E]',
    accent: 'bg-[#FFFFFF]/10 text-[#FFFFFF] border-[#FFFFFF]/25',
    success: 'bg-[#22C55E]/10 text-[#22C55E] border-[#22C55E]/25',
    warning: 'bg-[#F59E0B]/10 text-[#F59E0B] border-[#F59E0B]/25',
    error: 'bg-[#EF4444]/10 text-[#EF4444] border-[#EF4444]/25',
    info: 'bg-[#60A5FA]/10 text-[#60A5FA] border-[#60A5FA]/25',
  };

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium border tracking-wide',
        styles[variant],
        className,
      )}
    >
      {children}
    </span>
  );
}

export const Input = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement>
>(({ className, ...props }, ref) => (
  <input
    ref={ref}
    className={cn(
      'h-9 w-full rounded-md border border-[#29292E] bg-[#0F0F12] px-3 text-sm text-[#F4F4F5]',
      'placeholder:text-[#71717A] focus-visible:outline-none focus-visible:border-[#A1A1AA]',
      'disabled:opacity-50 transition-colors',
      className,
    )}
    {...props}
  />
));
Input.displayName = 'Input';

export const Select = React.forwardRef<
  HTMLSelectElement,
  React.SelectHTMLAttributes<HTMLSelectElement>
>(({ className, children, ...props }, ref) => (
  <select
    ref={ref}
    className={cn(
      'h-9 w-full rounded-md border border-[#29292E] bg-[#0F0F12] px-3 text-sm text-[#F4F4F5]',
      'focus-visible:outline-none focus-visible:border-[#A1A1AA] disabled:opacity-50',
      className,
    )}
    {...props}
  >
    {children}
  </select>
));
Select.displayName = 'Select';

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn('animate-pulse rounded-md bg-[#19191D]', className)} />;
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-[#29292E] bg-[#0F0F12]/60 px-6 py-12 text-center">
      {icon && <div className="mb-3 text-[#71717A]">{icon}</div>}
      <h3 className="text-sm font-medium text-[#F4F4F5]">{title}</h3>
      <p className="mt-1 max-w-md text-xs text-[#71717A]">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

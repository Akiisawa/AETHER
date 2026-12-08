import React from 'react';
import { cn } from '../utils';

/**
 * Institutional AETHER product mark. Isolated in packages/ui/src/brand
 * for seamless swap with final DOT SVG brand assets when provided.
 */
export function AetherLogo({
  compact = false,
  className,
}: {
  compact?: boolean;
  className?: string;
}) {
  return (
    <div className={cn('inline-flex items-center gap-2.5 select-none', className)}>
      <svg
        width="26"
        height="26"
        viewBox="0 0 28 28"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect x="1" y="1" width="26" height="26" rx="5" fill="#141417" stroke="#29292E" strokeWidth="1.2" />
        <path d="M14 6.5L21 20.5H17.8L14 12.6L10.2 20.5H7L14 6.5Z" fill="#FFFFFF" />
        <rect x="11.2" y="17.2" width="5.6" height="1.8" fill="#A1A1AA" />
      </svg>
      {!compact && (
        <div className="flex flex-col leading-none">
          <span className="font-institutional text-[15px] font-semibold tracking-[0.18em] text-[#FFFFFF]">
            AETHER
          </span>
          <span className="mt-0.5 text-[10px] tracking-[0.06em] text-[#71717A]">
            ENTERPRISE ERP
          </span>
        </div>
      )}
    </div>
  );
}

/**
 * Discrete institutional signature for DOT — Design, Operação e Tecnologia.
 */
export function DotSignature({
  subtitle = false,
  className,
}: {
  subtitle?: boolean;
  className?: string;
}) {
  return (
    <div className={cn('inline-flex items-center gap-2 text-[#71717A] select-none', className)}>
      <span className="inline-flex h-4 w-4 items-center justify-center rounded-sm border border-[#29292E] bg-[#0F0F12]">
        <span className="h-1.5 w-1.5 rounded-full bg-[#F4F4F5]" />
      </span>
      <div className="flex flex-col leading-tight">
        <span className="font-institutional text-[11px] font-medium tracking-[0.1em] text-[#A1A1AA]">
          Developed by <strong className="text-[#F4F4F5]">DOT</strong>
        </span>
        {subtitle && (
          <span className="text-[10px] text-[#71717A]">Design, Operação e Tecnologia</span>
        )}
      </div>
    </div>
  );
}

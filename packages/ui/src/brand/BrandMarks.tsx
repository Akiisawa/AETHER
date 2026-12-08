import React from 'react';
import { cn } from '../utils';

/**
 * Official DOT interlocking hexagonal emblem (Design, Operação e Tecnologia).
 * Vectorized from the official DOT brand asset with exact rotational symmetry.
 */
export function DotEmblem({
  size = 24,
  className,
}: {
  size?: number;
  className?: string;
}) {
  const height = Math.round(size * 1.1);
  return (
    <svg
      width={size}
      height={height}
      viewBox="0 0 200 220"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-label="Emblema DOT"
      className={cn('shrink-0 text-[#FFFFFF]', className)}
    >
      <path
        d="M 99.8 20.0 L 177.3 65.2 L 177.3 129.4 L 154.9 92.6 L 154.9 77.2 L 104.2 46.9 L 66.4 104.5 L 55.0 85.6 L 96.3 22.0 Z"
        fill="currentColor"
      />
      <path
        d="M 100.2 200.0 L 22.7 154.8 L 22.7 90.6 L 45.1 127.4 L 45.1 142.8 L 95.8 173.1 L 133.6 115.5 L 145.0 134.4 L 103.7 198.0 Z"
        fill="currentColor"
      />
      <path
        d="M 86.8 27.5 L 61.5 66.7 L 44.1 77.7 L 96.8 163.7 L 95.3 166.2 L 62.5 147.3 L 22.7 80.2 L 22.7 64.8 Z"
        fill="currentColor"
      />
      <path
        d="M 113.2 192.5 L 138.5 153.3 L 155.9 142.3 L 103.2 56.3 L 104.7 53.8 L 137.5 72.7 L 177.3 139.8 L 177.3 155.2 Z"
        fill="currentColor"
      />
    </svg>
  );
}

/**
 * Official DOT brand lockup (vertical or horizontal) for DOT Console and institutional headers.
 */
export function DotLogoLockup({
  orientation = 'vertical',
  showSubtitle = true,
  emblemSize,
  className,
}: {
  orientation?: 'vertical' | 'horizontal';
  showSubtitle?: boolean;
  emblemSize?: number;
  className?: string;
}) {
  if (orientation === 'horizontal') {
    return (
      <div className={cn('inline-flex items-center gap-3 select-none', className)}>
        <DotEmblem size={emblemSize ?? 28} />
        <div className="flex flex-col leading-none">
          <span className="font-institutional text-lg font-bold tracking-[0.24em] text-[#FFFFFF]">
            DOT
          </span>
          {showSubtitle && (
            <span className="mt-1 text-[9.5px] font-medium uppercase tracking-[0.14em] text-[#A1A1AA]">
              Design, Operação e Tecnologia
            </span>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className={cn('inline-flex flex-col items-center text-center select-none', className)}>
      <DotEmblem size={emblemSize ?? 64} />
      <span className="mt-2 font-institutional text-2xl font-bold tracking-[0.26em] text-[#FFFFFF] pl-[0.26em]">
        DOT
      </span>
      {showSubtitle && (
        <span className="mt-1 text-[10px] font-medium uppercase tracking-[0.16em] text-[#A1A1AA]">
          Design, Operação e Tecnologia
        </span>
      )}
    </div>
  );
}

/**
 * AETHER ERP product header mark featuring the official DOT hexagonal emblem
 * paired with the AETHER — ENTERPRISE ERP wordmark.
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
      <DotEmblem size={26} />
      {!compact && (
        <div className="flex flex-col leading-none">
          <span className="font-institutional text-[15px] font-semibold tracking-[0.18em] text-[#FFFFFF]">
            AETHER
          </span>
          <span className="mt-0.5 text-[10px] tracking-[0.08em] text-[#71717A]">
            GESTÃO EMPRESARIAL
          </span>
        </div>
      )}
    </div>
  );
}

/**
 * Discrete institutional signature for DOT — Design, Operação e Tecnologia,
 * featuring the official DOT hexagonal emblem.
 */
export function DotSignature({
  subtitle = false,
  className,
}: {
  subtitle?: boolean;
  className?: string;
}) {
  return (
    <div className={cn('inline-flex items-center gap-2.5 text-[#71717A] select-none', className)}>
      <DotEmblem size={18} className="text-[#F4F4F5]" />
      <div className="flex flex-col leading-tight">
        <span className="font-institutional text-[11px] font-medium tracking-[0.08em] text-[#A1A1AA]">
          Desenvolvido por <strong className="tracking-[0.16em] text-[#FFFFFF]">DOT</strong>
        </span>
        {subtitle && (
          <span className="text-[9.5px] uppercase tracking-[0.1em] text-[#71717A]">
            Design, Operação e Tecnologia
          </span>
        )}
      </div>
    </div>
  );
}

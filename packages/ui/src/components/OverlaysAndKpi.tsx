import React from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import * as Tooltip from '@radix-ui/react-tooltip';
import { ArrowDownRight, ArrowUpRight, Info, Minus, X } from 'lucide-react';
import { cn, formatDateTimeBr } from '../utils';
import { Button } from './Primitives';

export function Modal({
  open,
  onOpenChange,
  title,
  description,
  children,
  maxWidthClass = 'max-w-lg',
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  maxWidthClass?: string;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/75 backdrop-blur-[2px]" />
        <Dialog.Content
          className={cn(
            'fixed left-1/2 top-1/2 z-50 w-[94vw] -translate-x-1/2 -translate-y-1/2',
            'rounded-lg border border-[#29292E] bg-[#141417] p-5 shadow-2xl',
            'max-h-[90vh] overflow-y-auto focus:outline-none',
            maxWidthClass,
          )}
        >
          <div className="flex items-start justify-between gap-4 border-b border-[#29292E] pb-3">
            <div>
              <Dialog.Title className="text-base font-semibold text-[#F4F4F5]">
                {title}
              </Dialog.Title>
              {description && (
                <Dialog.Description className="mt-0.5 text-xs text-[#A1A1AA]">
                  {description}
                </Dialog.Description>
              )}
            </div>
            <Dialog.Close asChild>
              <button
                aria-label="Fechar janela"
                className="rounded p-1 text-[#71717A] hover:bg-[#222226] hover:text-[#F4F4F5] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </Dialog.Close>
          </div>
          <div className="mt-4">{children}</div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel = 'Confirmar',
  danger = false,
  loading = false,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  confirmLabel?: string;
  danger?: boolean;
  loading?: boolean;
  onConfirm: () => void | Promise<void>;
}) {
  return (
    <Modal open={open} onOpenChange={onOpenChange} title={title} description={description} maxWidthClass="max-w-md">
      <div className="flex items-center justify-end gap-2 pt-2">
        <Button variant="ghost" onClick={() => onOpenChange(false)}>
          Cancelar
        </Button>
        <Button variant={danger ? 'danger' : 'primary'} loading={loading} onClick={onConfirm}>
          {confirmLabel}
        </Button>
      </div>
    </Modal>
  );
}

export interface KpiCardProps {
  title: string;
  formattedValue: string;
  changePercent?: number | null;
  trend?: 'up' | 'down' | 'neutral';
  semanticIntent?: 'positive' | 'negative' | 'warning' | 'neutral';
  sourceModule: string;
  definition: string;
  referencePeriod: string;
  updatedAt: string;
  onClick?: () => void;
}

export function KpiCard({
  title,
  formattedValue,
  changePercent,
  trend = 'neutral',
  semanticIntent = 'neutral',
  sourceModule,
  definition,
  referencePeriod,
  updatedAt,
  onClick,
}: KpiCardProps) {
  const intentColors: Record<string, string> = {
    positive: 'text-[#22C55E]',
    negative: 'text-[#EF4444]',
    warning: 'text-[#F59E0B]',
    neutral: 'text-[#A1A1AA]',
  };

  return (
    <Tooltip.Provider delayDuration={180}>
      <div
        onClick={onClick}
        role={onClick ? 'button' : undefined}
        tabIndex={onClick ? 0 : undefined}
        onKeyDown={(e) => {
          if (onClick && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            onClick();
          }
        }}
        className={cn(
          'group rounded-lg border border-[#29292E] bg-[#141417] p-4 transition-colors',
          onClick && 'cursor-pointer hover:border-[#3F3F46] hover:bg-[#19191D]',
        )}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-[#A1A1AA] truncate">{title}</span>
          <Tooltip.Root>
            <Tooltip.Trigger asChild>
              <button
                type="button"
                aria-label={`Linhagem do indicador ${title}`}
                onClick={(e) => e.stopPropagation()}
                className="rounded p-0.5 text-[#71717A] hover:text-[#F4F4F5] cursor-pointer"
              >
                <Info className="h-3.5 w-3.5" />
              </button>
            </Tooltip.Trigger>
            <Tooltip.Portal>
              <Tooltip.Content
                sideOffset={6}
                className="z-50 max-w-xs rounded-md border border-[#29292E] bg-[#19191D] p-3 text-xs text-[#F4F4F5] shadow-xl"
              >
                <div className="font-medium text-[#FFFFFF]">{title}</div>
                <p className="mt-1 text-[#A1A1AA]">{definition}</p>
                <div className="mt-2 space-y-0.5 border-t border-[#29292E] pt-2 text-[11px] text-[#71717A]">
                  <div>Origem: <span className="text-[#F4F4F5]">{sourceModule}</span></div>
                  <div>Período: <span className="text-[#F4F4F5]">{referencePeriod}</span></div>
                  <div>Atualizado: <span className="text-[#F4F4F5]">{formatDateTimeBr(updatedAt)}</span></div>
                </div>
              </Tooltip.Content>
            </Tooltip.Portal>
          </Tooltip.Root>
        </div>

        <div className="mt-2.5 flex items-baseline justify-between gap-2">
          <span className="tabular-nums text-2xl font-semibold tracking-tight text-[#FFFFFF]">
            {formattedValue}
          </span>
          {changePercent !== null && changePercent !== undefined && (
            <span className={cn('inline-flex items-center gap-0.5 tabular-nums text-xs font-medium', intentColors[semanticIntent])}>
              {trend === 'up' && <ArrowUpRight className="h-3.5 w-3.5" />}
              {trend === 'down' && <ArrowDownRight className="h-3.5 w-3.5" />}
              {trend === 'neutral' && <Minus className="h-3.5 w-3.5" />}
              {changePercent > 0 ? `+${changePercent}%` : `${changePercent}%`}
            </span>
          )}
        </div>

        <div className="mt-2.5 flex items-center justify-between text-[11px] text-[#71717A]">
          <span className="truncate">{referencePeriod}</span>
          <span className="uppercase tracking-wider text-[10px]">{sourceModule}</span>
        </div>
      </div>
    </Tooltip.Provider>
  );
}

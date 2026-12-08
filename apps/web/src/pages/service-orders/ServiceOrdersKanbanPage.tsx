import React from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, ExternalLink } from 'lucide-react';
import { Badge, Button, Card, formatDateBr } from '@aether/ui';
import { apiFetch } from '../../lib/api';
import { useSessionStore } from '../../store/session.store';
import {
  OS_NEXT_TRANSITIONS,
  OS_PRIORITY_LABELS,
  OS_PRIORITY_VARIANTS,
  OS_STATUS_LABELS,
} from './os-labels';

interface OrderCard {
  id: string;
  orderNumber: string;
  title: string;
  clientName: string;
  status: string;
  priority: string;
  dueDate: string | null;
  progressPct: number;
  openNcCount: number;
  version: number;
}

const COLUMNS = [
  { key: 'plan', title: 'Planejamento & Aprovação', statuses: ['DRAFT', 'REQUESTED', 'IN_ANALYSIS', 'PLANNING', 'PENDING_APPROVAL'] },
  { key: 'ready', title: 'Aprovada & Liberada', statuses: ['APPROVED', 'AWAITING_RESOURCES', 'RELEASED'] },
  { key: 'exec', title: 'Em Execução / Pausada', statuses: ['IN_EXECUTION', 'PAUSED'] },
  { key: 'qa', title: 'Inspeção & Retrabalho', statuses: ['IN_INSPECTION', 'REWORK', 'AWAITING_ACCEPTANCE'] },
  { key: 'done', title: 'Concluída & Encerrada', statuses: ['TECHNICALLY_COMPLETED', 'CLOSED'] },
];

export function ServiceOrdersKanbanPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { activeCompanyId, notify } = useSessionStore();

  const ordersQuery = useQuery({
    queryKey: ['service-orders-list', activeCompanyId, ''],
    queryFn: () => apiFetch<OrderCard[]>(`/api/v1/service-orders?companyId=${activeCompanyId}`),
    enabled: Boolean(activeCompanyId),
  });

  const transitionMut = useMutation({
    mutationFn: (p: { id: string; toStatus: string; version: number }) =>
      apiFetch(`/api/v1/service-orders/${p.id}/transition`, {
        method: 'POST',
        body: { toStatus: p.toStatus, expectedVersion: p.version, reason: `Movimentação no quadro Kanban para ${OS_STATUS_LABELS[p.toStatus] ?? p.toStatus}` },
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['service-orders-list'] });
      void queryClient.invalidateQueries({ queryKey: ['os-dashboard'] });
      notify({ tone: 'success', title: 'Estado da OS atualizado com sucesso' });
    },
    onError: (e) => notify({ tone: 'error', title: 'Transição bloqueada pelo servidor', description: e instanceof Error ? e.message : '' }),
  });

  const orders = ordersQuery.data ?? [];

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-[#FFFFFF]">Quadro Kanban Operacional</h1>
        <p className="mt-1 text-xs text-[#A1A1AA]">
          Cada avanço de cartão executa a transição oficial validada pela máquina de estados e gates técnicos do servidor.
        </p>
      </div>

      <div className="grid gap-4 lg:grid-cols-5">
        {COLUMNS.map((col) => {
          const items = orders.filter((o) => col.statuses.includes(o.status));
          return (
            <div key={col.key} className="flex flex-col rounded-lg border border-[#29292E] bg-[#0F0F12] p-3">
              <div className="mb-3 flex items-center justify-between border-b border-[#29292E] pb-2">
                <span className="text-xs font-semibold text-[#F4F4F5]">{col.title}</span>
                <Badge variant="neutral">{items.length}</Badge>
              </div>
              <div className="space-y-2.5 flex-1">
                {items.length === 0 ? (
                  <p className="py-6 text-center text-[11px] text-[#71717A]">Nenhuma OS nesta coluna</p>
                ) : (
                  items.map((o) => {
                    const nextOptions = (OS_NEXT_TRANSITIONS[o.status] ?? []).filter((s) => s !== 'CANCELLED');
                    const primaryNext = nextOptions[0];
                    return (
                      <Card key={o.id} className="p-3 space-y-2">
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-mono text-xs font-semibold text-[#FFFFFF]">{o.orderNumber}</span>
                          <Badge variant={OS_PRIORITY_VARIANTS[o.priority] ?? 'neutral'} className="text-[9px]">
                            {OS_PRIORITY_LABELS[o.priority] ?? o.priority}
                          </Badge>
                        </div>
                        <div className="text-xs font-medium text-[#F4F4F5] line-clamp-2">{o.title}</div>
                        <div className="text-[11px] text-[#A1A1AA]">{o.clientName}</div>
                        <div className="flex flex-wrap items-center justify-between gap-1 text-[10px] text-[#71717A]">
                          <span>{OS_STATUS_LABELS[o.status] ?? o.status}</span>
                          {o.dueDate && <span>{formatDateBr(o.dueDate)}</span>}
                        </div>
                        {o.openNcCount > 0 && <Badge variant="error">{o.openNcCount} NC aberta</Badge>}
                        <div className="flex items-center justify-between gap-1.5 border-t border-[#29292E] pt-2">
                          <Button variant="ghost" size="xs" onClick={() => navigate(`/service-orders/${o.id}`)}>
                            Detalhes <ExternalLink className="h-3 w-3" />
                          </Button>
                          {primaryNext && o.status !== 'CLOSED' && (
                            <Button
                              variant="secondary"
                              size="xs"
                              loading={transitionMut.isPending}
                              onClick={() => transitionMut.mutate({ id: o.id, toStatus: primaryNext, version: o.version })}
                              title={`Avançar para ${OS_STATUS_LABELS[primaryNext]}`}
                            >
                              Avançar <ArrowRight className="h-3 w-3" />
                            </Button>
                          )}
                        </div>
                      </Card>
                    );
                  })
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

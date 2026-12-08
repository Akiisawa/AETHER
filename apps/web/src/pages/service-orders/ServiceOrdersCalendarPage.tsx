import React from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, Calendar, ExternalLink } from 'lucide-react';
import { Badge, Button, Card, formatDateBr } from '@aether/ui';
import { apiFetch } from '../../lib/api';
import { useSessionStore } from '../../store/session.store';
import {
  OS_PRIORITY_LABELS,
  OS_PRIORITY_VARIANTS,
  OS_STATUS_LABELS,
  OS_STATUS_VARIANTS,
} from './os-labels';

interface OrderItem {
  id: string;
  orderNumber: string;
  title: string;
  clientName: string;
  siteLocation: string | null;
  status: string;
  priority: string;
  dueDate: string | null;
  progressPct: number;
  isOverdue: boolean;
}

export function ServiceOrdersCalendarPage() {
  const navigate = useNavigate();
  const { activeCompanyId } = useSessionStore();

  const ordersQuery = useQuery({
    queryKey: ['service-orders-list', activeCompanyId, ''],
    queryFn: () => apiFetch<OrderItem[]>(`/api/v1/service-orders?companyId=${activeCompanyId}`),
    enabled: Boolean(activeCompanyId),
  });

  const sorted = [...(ordersQuery.data ?? [])].sort((a, b) => (a.dueDate ?? '9999-12-31').localeCompare(b.dueDate ?? '9999-12-31'));

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-[#FFFFFF]">Calendário e Prazos Operacionais</h1>
        <p className="mt-1 text-xs text-[#A1A1AA]">
          Cronograma ordenado por data de entrega, destacando ordens em atraso e frentes de trabalho ativas.
        </p>
      </div>

      <div className="space-y-3">
        {sorted.map((o) => (
          <Card
            key={o.id}
            className={`p-4 flex flex-wrap items-center justify-between gap-4 ${o.isOverdue ? 'border-[#EF4444]/40' : ''}`}
          >
            <div className="flex items-start gap-3">
              <div className="rounded-md border border-[#29292E] bg-[#0F0F12] px-3 py-2 text-center min-w-[92px]">
                <Calendar className={`mx-auto h-3.5 w-3.5 ${o.isOverdue ? 'text-[#EF4444]' : 'text-[#A1A1AA]'}`} />
                <div className={`mt-1 text-xs font-semibold tabular-nums ${o.isOverdue ? 'text-[#EF4444]' : 'text-[#FFFFFF]'}`}>
                  {o.dueDate ? formatDateBr(o.dueDate) : 'S/ prazo'}
                </div>
              </div>
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-sm font-semibold text-[#FFFFFF]">{o.orderNumber}</span>
                  <Badge variant={OS_STATUS_VARIANTS[o.status] ?? 'neutral'}>{OS_STATUS_LABELS[o.status] ?? o.status}</Badge>
                  <Badge variant={OS_PRIORITY_VARIANTS[o.priority] ?? 'neutral'}>{OS_PRIORITY_LABELS[o.priority] ?? o.priority}</Badge>
                  {o.isOverdue && (
                    <Badge variant="error"><AlertTriangle className="h-3 w-3" /> Em Atraso</Badge>
                  )}
                </div>
                <div className="text-xs font-medium text-[#F4F4F5]">{o.title}</div>
                <div className="text-[11px] text-[#71717A]">
                  Cliente: {o.clientName} {o.siteLocation ? `· Local: ${o.siteLocation}` : ''} · Avanço: {o.progressPct}%
                </div>
              </div>
            </div>
            <Button variant="primary" size="xs" onClick={() => navigate(`/service-orders/${o.id}`)}>
              Abrir Central da OS <ExternalLink className="h-3 w-3" />
            </Button>
          </Card>
        ))}
      </div>
    </div>
  );
}

import React, { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  DollarSign,
  FileText,
  GitBranch,
  Package,
  Plus,
  ShieldCheck,
  Users,
  Wrench,
} from 'lucide-react';
import { Badge, Button, Card, formatDateBr, formatDateTimeBr, Input, Modal, Select, Skeleton } from '@aether/ui';
import { apiFetch } from '../../lib/api';
import { useSessionStore } from '../../store/session.store';
import {
  COST_SOURCE_LABELS,
  ENTRY_CLASS_LABELS,
  formatBrlOrRestricted,
  OS_NEXT_TRANSITIONS,
  OS_PRIORITY_LABELS,
  OS_PRIORITY_VARIANTS,
  OS_STATUS_LABELS,
  OS_STATUS_VARIANTS,
} from './os-labels';

interface OrderDetailPayload {
  order: {
    id: string;
    orderNumber: string;
    title: string;
    typeName: string;
    orderTypeVersion: number;
    clientName: string;
    clientUnit: string | null;
    contractRef: string | null;
    siteLocation: string | null;
    equipmentTag: string | null;
    scopeDescription: string;
    priority: string;
    criticality: string;
    costCenterCode: string | null;
    technicalLeadName: string | null;
    managerName: string | null;
    supervisorName: string | null;
    dueDate: string | null;
    budgetAmount: string | null;
    contractedAmount: string | null;
    status: string;
    technicalStatus: string;
    commercialStatus: string;
    baselineFrozenAt: string | null;
    version: number;
  };
  subOrders: Array<{ id: string; orderNumber: string; title: string; status: string; priority: string; dueDate: string | null }>;
  transitions: Array<{ id: string; fromStatus: string; toStatus: string; reason: string; actorEmail: string; orderVersion: number; effectiveAt: string }>;
  activities: Array<{ id: string; stageName: string; code: string; title: string; unitCode: string; plannedQty: string; executedQty: string; plannedHours: string; status: string; isBaselineLocked: boolean; deliverable: string | null }>;
  scopeChanges: Array<{ id: string; changeNumber: string; changeType: string; description: string; deltaAmount: string | null; deltaDays: number; status: string }>;
  allocations: Array<{ id: string; resourceName: string; specialty: string | null; plannedStartAt: string; plannedEndAt: string; hourlyRate: string | null; rateSource: string; eligibilityStatus: string }>;
  timeEntries: Array<{ id: string; resourceName: string; startedAt: string; endedAt: string; netMinutes: number; entryClass: string; hourlyRate: string | null; totalCost: string | null; status: string; notes: string | null }>;
  plannedMaterials: Array<{ id: string; materialId: string | null; materialCode: string; materialDescription: string; unitCode: string; plannedQty: string; deliveredQty: string; consumedQty: string; returnedQty: string; requisitionNumber: string | null; fulfillmentSource: string; actualCost: string | null }>;
  openToolCustodies: Array<{ termId: string; documentNumber: string; serialNumber: string | null; materialCode: string }>;
  dailyReports: Array<{ id: string; reportNumber: string; workFront: string; reportDate: string; summary: string; occurrences: string | null; docRevisionRefs: Array<{ code: string; revision: string }>; status: string; authorName: string; clientAcceptedBy: string | null }>;
  documents: Array<{ id: string; code: string; title: string; docClass: string; revision: string; fileRef: string | null; status: string }>;
  checklists: Array<{ id: string; title: string; category: string; items: Array<{ item: string; checked: boolean; mandatory?: boolean }>; status: string }>;
  inspections: Array<{ id: string; criteria: string; tolerance: string | null; observedValue: string | null; unitCode: string | null; result: string; inspectorName: string; notes: string | null; inspectedAt: string }>;
  nonConformities: Array<{ id: string; ncNumber: string; description: string; rootCause: string | null; correctiveAction: string | null; severity: string; status: string }>;
  safetyPermits: Array<{ id: string; permitNumber: string; riskLevel: string; aprRef: string; requiredPpe: string | null; controls: string; validUntil: string; issuerName: string; status: string }>;
  contractItems: Array<{ id: string; itemCode: string; description: string; billingMode: string; unitCode: string; contractedQty: string; measuredQty: string; remainingQty: string; unitPrice: string | null }>;
  measurements: Array<{ id: string; measurementNumber: string; periodStart: string; periodEnd: string; status: string; totalAmount: string | null; notes: string | null }>;
  costEntries: Array<{ id: string; sourceType: string; description: string; isRework: boolean; totalCost: string; isReversal: boolean; incurredAt: string }>;
  costStatement: {
    budgetAmount: string;
    contractedAmount: string;
    measuredRevenue: string;
    committedOpenCost: string;
    realizedCost: string;
    reworkCost: string;
    projectedFinalCost: string;
    operationalResult: string;
    projectedResult: string;
    marginPercent: number | null;
    marginLabel: string;
    breakdown: Record<string, string>;
    costingNotice: string;
  } | null;
  closingRecords: Array<{ id: string; version: number; closedAt: string; reopenedReason: string | null }>;
  closurePendencies: Array<{ code: string; severity: 'BLOCKING' | 'WARNING'; message: string }>;
}

type DetailTab = 'overview' | 'planning' | 'team' | 'materials' | 'rdo' | 'quality' | 'costs' | 'closure';

export function ServiceOrderDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { activeCompanyId, notify } = useSessionStore();
  const [tab, setTab] = useState<DetailTab>('overview');

  const [transTarget, setTransTarget] = useState<string | null>(null);
  const [transReason, setTransReason] = useState('');

  const [actOpen, setActOpen] = useState(false);
  const [actForm, setActForm] = useState({ stageName: 'Execução Principal', code: '', title: '', plannedQty: '1', unitCode: 'UN', plannedHours: '8', responsibleName: '' });

  const [timeOpen, setTimeOpen] = useState(false);
  const [timeForm, setTimeForm] = useState({
    resourceName: '',
    startedAt: `${new Date().toISOString().slice(0, 10)}T08:00:00Z`,
    endedAt: `${new Date().toISOString().slice(0, 10)}T12:00:00Z`,
    breakMinutes: '0',
    entryClass: 'REGULAR',
    hourlyRate: '95',
    notes: '',
  });

  const [matOpen, setMatOpen] = useState(false);
  const [matForm, setMatForm] = useState({ materialId: '', materialCode: '', materialDescription: '', unitCode: 'UN', plannedQty: '1', plannedUnitCost: '0' });

  const [rdoOpen, setRdoOpen] = useState(false);
  const [rdoForm, setRdoForm] = useState({ workFront: 'Frente Principal', reportDate: new Date().toISOString().slice(0, 10), teamPresentCount: '3', summary: '', occurrences: '', authorName: '', issueImmediately: true });

  const [inspOpen, setInspOpen] = useState(false);
  const [inspForm, setInspForm] = useState({ criteria: '', tolerance: '', observedValue: '', unitCode: '', result: 'APPROVED', inspectorName: '', notes: '' });

  const [aprOpen, setAprOpen] = useState(false);
  const [aprForm, setAprForm] = useState({ aprRef: '', riskLevel: 'HIGH', controls: '', requiredPpe: '', issuerName: '', validFrom: new Date().toISOString(), validUntil: new Date(Date.now() + 7 * 86400_000).toISOString() });

  const [ncVerifyTarget, setNcVerifyTarget] = useState<string | null>(null);
  const [ncVerifyForm, setNcVerifyForm] = useState({ rootCause: '', correctiveAction: '' });

  const [measOpen, setMeasOpen] = useState(false);
  const [measForm, setMeasForm] = useState({ contractItemId: '', periodQty: '1', periodStart: new Date().toISOString().slice(0, 10), periodEnd: new Date().toISOString().slice(0, 10), evidenceRef: '', notes: '' });

  const detailQuery = useQuery({
    queryKey: ['service-order-detail', id],
    queryFn: () => apiFetch<OrderDetailPayload>(`/api/v1/service-orders/${id}`),
    enabled: Boolean(id),
  });

  const invMaterialsQuery = useQuery({
    queryKey: ['inventory-materials-for-os', activeCompanyId],
    queryFn: () =>
      apiFetch<Array<{ id: string; code: string; description: string; baseUnitCode: string; standardCost: string | null }>>(
        `/api/v1/inventory/materials?companyId=${activeCompanyId}`,
      ).catch(() => []),
    enabled: Boolean(activeCompanyId) && matOpen,
  });

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['service-order-detail', id] });
    void queryClient.invalidateQueries({ queryKey: ['service-orders-list'] });
    void queryClient.invalidateQueries({ queryKey: ['os-dashboard'] });
  };

  const transitionMut = useMutation({
    mutationFn: () =>
      apiFetch(`/api/v1/service-orders/${id}/transition`, {
        method: 'POST',
        body: { toStatus: transTarget, reason: transReason, expectedVersion: detailQuery.data?.order.version },
      }),
    onSuccess: () => {
      setTransTarget(null);
      setTransReason('');
      refresh();
      notify({ tone: 'success', title: 'Transição da OS registrada' });
    },
    onError: (e) => notify({ tone: 'error', title: 'Transição bloqueada', description: e instanceof Error ? e.message : '' }),
  });

  const actMut = useMutation({
    mutationFn: () => apiFetch(`/api/v1/service-orders/${id}/activities`, { method: 'POST', body: actForm }),
    onSuccess: () => {
      setActOpen(false);
      setActForm({ ...actForm, code: '', title: '' });
      refresh();
      notify({ tone: 'success', title: 'Atividade incluída no plano' });
    },
    onError: (e) => notify({ tone: 'error', title: 'Erro', description: e instanceof Error ? e.message : '' }),
  });

  const actStatusMut = useMutation({
    mutationFn: (p: { activityId: string; status: string }) =>
      apiFetch(`/api/v1/service-orders/activities/${p.activityId}`, { method: 'PATCH', body: { status: p.status } }),
    onSuccess: () => {
      refresh();
      notify({ tone: 'success', title: 'Status da atividade atualizado' });
    },
  });

  const timeMut = useMutation({
    mutationFn: () =>
      apiFetch(`/api/v1/service-orders/${id}/time-entries`, {
        method: 'POST',
        body: { ...timeForm, breakMinutes: Number(timeForm.breakMinutes || 0) },
      }),
    onSuccess: () => {
      setTimeOpen(false);
      refresh();
      notify({ tone: 'success', title: 'Apontamento registrado' });
    },
    onError: (e) => notify({ tone: 'error', title: 'Conflito ou erro no apontamento', description: e instanceof Error ? e.message : '' }),
  });

  const approveTimeMut = useMutation({
    mutationFn: (entryId: string) => apiFetch(`/api/v1/service-orders/time-entries/${entryId}/approve`, { method: 'POST' }),
    onSuccess: () => {
      refresh();
      notify({ tone: 'success', title: 'Horas aprovadas e custo apropriado na OS' });
    },
  });

  const matMut = useMutation({
    mutationFn: () =>
      apiFetch(`/api/v1/service-orders/${id}/materials`, {
        method: 'POST',
        body: { ...matForm, materialId: matForm.materialId || null },
      }),
    onSuccess: () => {
      setMatOpen(false);
      refresh();
      notify({ tone: 'success', title: 'Material planejado na OS' });
    },
    onError: (e) => notify({ tone: 'error', title: 'Erro', description: e instanceof Error ? e.message : '' }),
  });

  const reqInvMut = useMutation({
    mutationFn: (pmId: string) =>
      apiFetch<{ requisitionNumber: string }>(`/api/v1/service-orders/materials/${pmId}/requisition`, {
        method: 'POST',
        body: { requesterName: detailQuery.data?.order.supervisorName ?? 'Supervisor OS' },
      }),
    onSuccess: (res) => {
      refresh();
      notify({ tone: 'success', title: `Requisição ${res.requisitionNumber} aberta no Almoxarifado` });
    },
    onError: (e) => notify({ tone: 'error', title: 'Falha ao requisitar', description: e instanceof Error ? e.message : '' }),
  });

  const rdoMut = useMutation({
    mutationFn: () =>
      apiFetch(`/api/v1/service-orders/${id}/daily-reports`, {
        method: 'POST',
        body: { ...rdoForm, teamPresentCount: Number(rdoForm.teamPresentCount || 0) },
      }),
    onSuccess: () => {
      setRdoOpen(false);
      refresh();
      notify({ tone: 'success', title: 'RDO emitido com vínculo às revisões técnicas ativas' });
    },
    onError: (e) => notify({ tone: 'error', title: 'Erro no RDO', description: e instanceof Error ? e.message : '' }),
  });

  const inspMut = useMutation({
    mutationFn: () => apiFetch(`/api/v1/service-orders/${id}/inspections`, { method: 'POST', body: inspForm }),
    onSuccess: () => {
      setInspOpen(false);
      refresh();
      notify({ tone: 'success', title: 'Inspeção técnica registrada' });
    },
    onError: (e) => notify({ tone: 'error', title: 'Erro', description: e instanceof Error ? e.message : '' }),
  });

  const ncVerifyMut = useMutation({
    mutationFn: () => apiFetch(`/api/v1/service-orders/non-conformities/${ncVerifyTarget}/verify`, { method: 'POST', body: ncVerifyForm }),
    onSuccess: () => {
      setNcVerifyTarget(null);
      setNcVerifyForm({ rootCause: '', correctiveAction: '' });
      refresh();
      notify({ tone: 'success', title: 'Não conformidade verificada e encerrada' });
    },
  });

  const aprMut = useMutation({
    mutationFn: () => apiFetch(`/api/v1/service-orders/${id}/safety-permits`, { method: 'POST', body: aprForm }),
    onSuccess: () => {
      setAprOpen(false);
      refresh();
      notify({ tone: 'success', title: 'Permissão de Trabalho / APR emitida' });
    },
    onError: (e) => notify({ tone: 'error', title: 'Erro', description: e instanceof Error ? e.message : '' }),
  });

  const measMut = useMutation({
    mutationFn: () =>
      apiFetch(`/api/v1/service-orders/${id}/measurements`, {
        method: 'POST',
        body: {
          periodStart: measForm.periodStart,
          periodEnd: measForm.periodEnd,
          notes: measForm.notes || null,
          lines: [{ contractItemId: measForm.contractItemId, periodQty: measForm.periodQty, evidenceRef: measForm.evidenceRef || null }],
        },
      }),
    onSuccess: () => {
      setMeasOpen(false);
      refresh();
      notify({ tone: 'success', title: 'Boletim de Medição aprovado' });
    },
    onError: (e) => notify({ tone: 'error', title: 'Medição recusada', description: e instanceof Error ? e.message : '' }),
  });

  if (detailQuery.isLoading || !detailQuery.data) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-14 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  const d = detailQuery.data;
  const o = d.order;
  const nextStatuses = OS_NEXT_TRANSITIONS[o.status] ?? [];
  const blockingPendencies = d.closurePendencies.filter((p) => p.severity === 'BLOCKING');

  return (
    <div className="space-y-5">
      {/* Header Operational Bar */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#29292E] pb-4">
        <div className="space-y-1.5">
          <button
            type="button"
            onClick={() => navigate('/service-orders/list')}
            className="inline-flex items-center gap-1 text-xs text-[#71717A] hover:text-[#F4F4F5] cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Voltar para Lista de OS
          </button>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-lg font-bold text-[#FFFFFF]">{o.orderNumber}</span>
            <Badge variant={OS_STATUS_VARIANTS[o.status] ?? 'neutral'}>{OS_STATUS_LABELS[o.status] ?? o.status}</Badge>
            <Badge variant={OS_PRIORITY_VARIANTS[o.priority] ?? 'neutral'}>{OS_PRIORITY_LABELS[o.priority] ?? o.priority}</Badge>
            <Badge variant="neutral">{o.typeName} v{o.orderTypeVersion}</Badge>
            {o.baselineFrozenAt && <Badge variant="info">Baseline Congelada</Badge>}
          </div>
          <h1 className="text-base font-semibold text-[#F4F4F5]">{o.title}</h1>
          <p className="text-xs text-[#A1A1AA]">
            Cliente: <span className="text-[#F4F4F5]">{o.clientName}</span>
            {o.contractRef ? ` · Contrato ${o.contractRef}` : ''}
            {o.equipmentTag ? ` · TAG ${o.equipmentTag}` : ''}
            {o.dueDate ? ` · Prazo ${formatDateBr(o.dueDate)}` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {nextStatuses.map((st) => (
            <Button
              key={st}
              variant={st === 'CANCELLED' ? 'danger' : st === 'CLOSED' || st === 'IN_EXECUTION' || st === 'APPROVED' ? 'primary' : 'secondary'}
              size="xs"
              onClick={() => {
                setTransTarget(st);
                setTransReason('');
              }}
            >
              {st === 'CLOSED' ? 'Encerrar OS' : `→ ${OS_STATUS_LABELS[st] ?? st}`}
            </Button>
          ))}
        </div>
      </div>

      {/* Live Closure / Quality Alert Bar */}
      {blockingPendencies.length > 0 && o.status !== 'CLOSED' && (
        <div className="flex items-start gap-2.5 rounded-lg border border-[#F59E0B]/30 bg-[#F59E0B]/5 px-4 py-2.5 text-xs">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#F59E0B]" />
          <div>
            <span className="font-semibold text-[#F59E0B]">{blockingPendencies.length} pendência(s) bloqueante(s) para encerramento:</span>{' '}
            <span className="text-[#A1A1AA]">{blockingPendencies.map((p) => p.message).join(' · ')}</span>
          </div>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-1.5 border-b border-[#29292E] pb-2">
        {[
          { id: 'overview', label: 'Visão Geral', icon: Wrench },
          { id: 'planning', label: `Planejamento (${d.activities.length})`, icon: GitBranch },
          { id: 'team', label: `Equipe & Horas (${d.timeEntries.length})`, icon: Users },
          { id: 'materials', label: `Materiais & Cautelas (${d.plannedMaterials.length})`, icon: Package },
          { id: 'rdo', label: `RDO & Docs (${d.dailyReports.length})`, icon: FileText },
          { id: 'quality', label: `Qualidade & APR (${d.nonConformities.length} NC)`, icon: ShieldCheck },
          { id: 'costs', label: 'Medições & Custos', icon: DollarSign },
          { id: 'closure', label: `Encerramento (${blockingPendencies.length})`, icon: ClipboardCheck },
        ].map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id as DetailTab)}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium cursor-pointer transition-colors ${
                tab === t.id ? 'bg-[#FFFFFF] text-[#09090B]' : 'text-[#A1A1AA] hover:bg-[#19191D] hover:text-[#F4F4F5]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: OVERVIEW */}
      {tab === 'overview' && (
        <div className="grid gap-4 lg:grid-cols-3">
          <Card className="p-4 lg:col-span-2 space-y-3 text-xs">
            <h2 className="text-sm font-semibold text-[#FFFFFF]">Escopo Técnico e Dados Contratuais</h2>
            <p className="text-[#D4D4D8] leading-relaxed">{o.scopeDescription}</p>
            <div className="grid gap-3 sm:grid-cols-3 border-t border-[#29292E] pt-3">
              <div><div className="text-[#71717A]">Local / Frente</div><div className="text-[#F4F4F5]">{o.siteLocation ?? '—'}</div></div>
              <div><div className="text-[#71717A]">Responsável Técnico</div><div className="text-[#F4F4F5]">{o.technicalLeadName ?? '—'}</div></div>
              <div><div className="text-[#71717A]">Supervisor</div><div className="text-[#F4F4F5]">{o.supervisorName ?? '—'}</div></div>
              <div><div className="text-[#71717A]">Centro de Custo</div><div className="text-[#F4F4F5]">{o.costCenterCode ?? '—'}</div></div>
              <div><div className="text-[#71717A]">Orçamento Previsto</div><div className="tabular-nums text-[#F4F4F5]">{formatBrlOrRestricted(o.budgetAmount)}</div></div>
              <div><div className="text-[#71717A]">Valor Contratado</div><div className="tabular-nums text-[#F4F4F5]">{formatBrlOrRestricted(o.contractedAmount)}</div></div>
            </div>

            {d.subOrders.length > 0 && (
              <div className="border-t border-[#29292E] pt-3 space-y-2">
                <h3 className="font-semibold text-[#FFFFFF]">Sub-Ordens Vinculadas ({d.subOrders.length})</h3>
                {d.subOrders.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => navigate(`/service-orders/${s.id}`)}
                    className="flex w-full items-center justify-between rounded-md border border-[#29292E] bg-[#0F0F12] px-3 py-2 text-left hover:bg-[#19191D] cursor-pointer"
                  >
                    <div>
                      <span className="font-mono font-semibold text-[#FFFFFF] mr-2">{s.orderNumber}</span>
                      <span className="text-[#F4F4F5]">{s.title}</span>
                    </div>
                    <Badge variant={OS_STATUS_VARIANTS[s.status] ?? 'neutral'}>{OS_STATUS_LABELS[s.status] ?? s.status}</Badge>
                  </button>
                ))}
              </div>
            )}
          </Card>

          <Card className="p-4 space-y-2.5 text-xs">
            <h2 className="text-sm font-semibold text-[#FFFFFF]">Linha do Tempo (Auditável)</h2>
            <div className="space-y-2 max-h-96 overflow-y-auto">
              {d.transitions.map((t) => (
                <div key={t.id} className="rounded-md border border-[#29292E] bg-[#0F0F12] p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-[#FFFFFF]">
                      {OS_STATUS_LABELS[t.fromStatus] ?? t.fromStatus} → {OS_STATUS_LABELS[t.toStatus] ?? t.toStatus}
                    </span>
                    <span className="text-[10px] text-[#71717A]">v{t.orderVersion}</span>
                  </div>
                  <p className="mt-1 text-[11px] text-[#A1A1AA]">{t.reason}</p>
                  <div className="mt-1 text-[10px] text-[#71717A]">{t.actorEmail} · {formatDateTimeBr(t.effectiveAt)}</div>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}

      {/* TAB 2: PLANNING */}
      {tab === 'planning' && (
        <div className="space-y-4">
          <div className="flex justify-end">
            <Button variant="primary" size="xs" onClick={() => setActOpen(true)}>
              <Plus className="h-3.5 w-3.5" /> Nova Atividade
            </Button>
          </div>
          <div className="space-y-2">
            {d.activities.map((a) => (
              <Card key={a.id} className="p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-semibold text-[#FFFFFF]">{a.code}</span>
                    <span className="font-medium text-[#F4F4F5]">{a.title}</span>
                    <Badge variant="neutral">{a.stageName}</Badge>
                    {a.isBaselineLocked && <Badge variant="info">Baseline</Badge>}
                  </div>
                  <div className="text-[11px] text-[#71717A]">
                    Planejado: {Number(a.plannedQty)} {a.unitCode} · Executado: {Number(a.executedQty)} {a.unitCode} · {Number(a.plannedHours)}h prev.
                    {a.deliverable ? ` · Entregável: ${a.deliverable}` : ''}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant={a.status === 'COMPLETED' ? 'success' : a.status === 'IN_PROGRESS' ? 'accent' : 'neutral'}>
                    {a.status}
                  </Badge>
                  {a.status !== 'COMPLETED' && (
                    <Button variant="secondary" size="xs" onClick={() => actStatusMut.mutate({ activityId: a.id, status: 'COMPLETED' })}>
                      <Check className="h-3 w-3" /> Concluir
                    </Button>
                  )}
                </div>
              </Card>
            ))}
          </div>
        </div>
      )}

      {/* TAB 3: TEAM & TIME ENTRIES */}
      {tab === 'team' && (
        <div className="space-y-4">
          <div className="flex justify-end">
            <Button variant="primary" size="xs" onClick={() => setTimeOpen(true)}>
              <Clock className="h-3.5 w-3.5" /> Registrar Apontamento de Horas
            </Button>
          </div>

          <Card className="p-4 space-y-2.5 text-xs">
            <h2 className="text-sm font-semibold text-[#FFFFFF]">Alocações de Equipe ({d.allocations.length})</h2>
            {d.allocations.map((al) => (
              <div key={al.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#29292E] bg-[#0F0F12] px-3 py-2">
                <div>
                  <span className="font-medium text-[#F4F4F5]">{al.resourceName}</span>
                  {al.specialty && <span className="ml-2 text-[#A1A1AA]">({al.specialty})</span>}
                  <div className="text-[11px] text-[#71717A]">
                    {formatDateTimeBr(al.plannedStartAt)} → {formatDateTimeBr(al.plannedEndAt)} · Elegibilidade: {al.eligibilityStatus}
                  </div>
                </div>
                <span className="tabular-nums text-[#A1A1AA]">Taxa: {formatBrlOrRestricted(al.hourlyRate)}/h</span>
              </div>
            ))}
          </Card>

          <Card className="p-4 space-y-2.5 text-xs">
            <h2 className="text-sm font-semibold text-[#FFFFFF]">Apontamentos de Horas ({d.timeEntries.length})</h2>
            {d.timeEntries.map((te) => (
              <div key={te.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#29292E] bg-[#0F0F12] px-3 py-2">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-[#F4F4F5]">{te.resourceName}</span>
                    <Badge variant={te.entryClass === 'REWORK' ? 'error' : te.entryClass === 'OVERTIME' ? 'warning' : 'neutral'}>
                      {ENTRY_CLASS_LABELS[te.entryClass] ?? te.entryClass}
                    </Badge>
                    <Badge variant={te.status === 'APPROVED' ? 'success' : 'warning'}>{te.status}</Badge>
                  </div>
                  <div className="text-[11px] text-[#71717A]">
                    {formatDateTimeBr(te.startedAt)} → {formatDateTimeBr(te.endedAt)} ({(te.netMinutes / 60).toFixed(2)}h líq.) · Custo: {formatBrlOrRestricted(te.totalCost)}
                  </div>
                </div>
                {te.status === 'RECORDED' && (
                  <Button variant="primary" size="xs" onClick={() => approveTimeMut.mutate(te.id)}>
                    <CheckCircle2 className="h-3.5 w-3.5" /> Aprovar & Apropriar
                  </Button>
                )}
              </div>
            ))}
          </Card>
        </div>
      )}

      {/* TAB 4: MATERIALS & TOOL CUSTODY */}
      {tab === 'materials' && (
        <div className="space-y-4">
          <div className="flex justify-end">
            <Button variant="primary" size="xs" onClick={() => setMatOpen(true)}>
              <Plus className="h-3.5 w-3.5" /> Planejar Material
            </Button>
          </div>
          <Card className="p-4 space-y-2.5 text-xs">
            <h2 className="text-sm font-semibold text-[#FFFFFF]">Materiais Planejados e Integrados ao Almoxarifado</h2>
            {d.plannedMaterials.map((m) => (
              <div key={m.id} className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#29292E] bg-[#0F0F12] px-3 py-2.5">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[#FFFFFF]">{m.materialCode}</span>
                    <span className="font-medium text-[#F4F4F5]">{m.materialDescription}</span>
                    {m.requisitionNumber && <Badge variant="info">{m.requisitionNumber}</Badge>}
                  </div>
                  <div className="mt-0.5 text-[11px] text-[#71717A] tabular-nums">
                    Previsto: {Number(m.plannedQty)} {m.unitCode} · Entregue: {Number(m.deliveredQty)} · Consumido: {Number(m.consumedQty)} · Devolvido: {Number(m.returnedQty)} · Custo Real: {formatBrlOrRestricted(m.actualCost)}
                  </div>
                </div>
                {m.materialId && !m.requisitionNumber && (
                  <Button variant="primary" size="xs" loading={reqInvMut.isPending} onClick={() => reqInvMut.mutate(m.id)}>
                    Requisitar ao Almoxarifado
                  </Button>
                )}
              </div>
            ))}
          </Card>

          <Card className="p-4 space-y-2 text-xs">
            <h2 className="text-sm font-semibold text-[#FFFFFF]">Ferramentas em Cautela Aberta nesta OS ({d.openToolCustodies.length})</h2>
            {d.openToolCustodies.length === 0 ? (
              <p className="text-[#71717A]">Nenhuma ferramenta em cautela aberta vinculada a esta OS.</p>
            ) : (
              d.openToolCustodies.map((c, idx) => (
                <div key={idx} className="rounded-md border border-[#F59E0B]/30 bg-[#F59E0B]/5 px-3 py-2 text-[#F4F4F5]">
                  {c.documentNumber} — {c.materialCode} {c.serialNumber ? `(Série ${c.serialNumber})` : ''}
                </div>
              ))
            )}
          </Card>
        </div>
      )}

      {/* TAB 5: RDO & DOCUMENTS */}
      {tab === 'rdo' && (
        <div className="space-y-4">
          <div className="flex justify-end">
            <Button variant="primary" size="xs" onClick={() => setRdoOpen(true)}>
              <Plus className="h-3.5 w-3.5" /> Emitir RDO
            </Button>
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card className="p-4 space-y-2.5 text-xs">
              <h2 className="text-sm font-semibold text-[#FFFFFF]">Relatórios Diários de Obra / Serviço (RDO)</h2>
              {d.dailyReports.map((r) => (
                <div key={r.id} className="rounded-md border border-[#29292E] bg-[#0F0F12] p-3 space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-mono font-semibold text-[#FFFFFF]">{r.reportNumber} · {formatDateBr(r.reportDate)}</span>
                    <Badge variant={r.status === 'CLIENT_ACCEPTED' ? 'success' : 'info'}>{r.status}</Badge>
                  </div>
                  <p className="text-[#F4F4F5]">{r.summary}</p>
                  <div className="text-[11px] text-[#71717A]">Frente: {r.workFront} · Autor: {r.authorName}</div>
                  {r.docRevisionRefs.length > 0 && (
                    <div className="flex flex-wrap gap-1 pt-1">
                      {r.docRevisionRefs.map((dr, i) => (
                        <Badge key={i} variant="neutral">{dr.code} {dr.revision}</Badge>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </Card>
            <Card className="p-4 space-y-2.5 text-xs">
              <h2 className="text-sm font-semibold text-[#FFFFFF]">Documentação Técnica e Revisões ({d.documents.length})</h2>
              {d.documents.map((doc) => (
                <div key={doc.id} className="flex items-center justify-between rounded-md border border-[#29292E] bg-[#0F0F12] px-3 py-2">
                  <div>
                    <div className="font-mono font-semibold text-[#F4F4F5]">{doc.code} · {doc.revision}</div>
                    <div className="text-[11px] text-[#A1A1AA]">{doc.title}</div>
                  </div>
                  <Badge variant={doc.status === 'ACTIVE' ? 'success' : 'neutral'}>{doc.status}</Badge>
                </div>
              ))}
            </Card>
          </div>
        </div>
      )}

      {/* TAB 6: QUALITY, NCs & APR */}
      {tab === 'quality' && (
        <div className="space-y-4">
          <div className="flex justify-end gap-2">
            <Button variant="secondary" size="xs" onClick={() => setAprOpen(true)}>
              <ShieldCheck className="h-3.5 w-3.5" /> Emitir APR / PT
            </Button>
            <Button variant="primary" size="xs" onClick={() => setInspOpen(true)}>
              <Plus className="h-3.5 w-3.5" /> Registrar Inspeção
            </Button>
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card className="p-4 space-y-2.5 text-xs">
              <h2 className="text-sm font-semibold text-[#FFFFFF]">Inspeções Técnicas ({d.inspections.length})</h2>
              {d.inspections.map((i) => (
                <div key={i.id} className="rounded-md border border-[#29292E] bg-[#0F0F12] p-3">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-[#F4F4F5]">{i.criteria}</span>
                    <Badge variant={i.result === 'APPROVED' ? 'success' : 'error'}>{i.result}</Badge>
                  </div>
                  <div className="mt-1 text-[11px] text-[#A1A1AA]">
                    Tolerância: {i.tolerance ?? '—'} · Observado: {i.observedValue ?? '—'} {i.unitCode ?? ''} · Inspetor: {i.inspectorName}
                  </div>
                  {i.notes && <p className="mt-1 text-[11px] text-[#71717A]">{i.notes}</p>}
                </div>
              ))}

              <h2 className="pt-2 text-sm font-semibold text-[#FFFFFF]">Não Conformidades ({d.nonConformities.length})</h2>
              {d.nonConformities.map((nc) => (
                <div key={nc.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#EF4444]/30 bg-[#EF4444]/5 p-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-semibold text-[#FFFFFF]">{nc.ncNumber}</span>
                      <Badge variant={nc.status === 'VERIFIED_CLOSED' ? 'success' : 'error'}>{nc.status}</Badge>
                    </div>
                    <p className="mt-1 text-[#F4F4F5]">{nc.description}</p>
                  </div>
                  {nc.status !== 'VERIFIED_CLOSED' && (
                    <Button variant="primary" size="xs" onClick={() => setNcVerifyTarget(nc.id)}>
                      Verificar & Encerrar NC
                    </Button>
                  )}
                </div>
              ))}
            </Card>

            <Card className="p-4 space-y-2.5 text-xs">
              <h2 className="text-sm font-semibold text-[#FFFFFF]">Permissões de Trabalho / APR ({d.safetyPermits.length})</h2>
              {d.safetyPermits.map((p) => (
                <div key={p.id} className="rounded-md border border-[#29292E] bg-[#0F0F12] p-3 space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-mono font-semibold text-[#FFFFFF]">{p.permitNumber} · {p.aprRef}</span>
                    <Badge variant={p.status === 'ACTIVE' ? 'success' : 'error'}>{p.status}</Badge>
                  </div>
                  <div className="text-[#A1A1AA]">{p.controls}</div>
                  <div className="text-[11px] text-[#71717A]">Emissor: {p.issuerName} · Válida até {formatDateTimeBr(p.validUntil)}</div>
                </div>
              ))}
            </Card>
          </div>
        </div>
      )}

      {/* TAB 7: MEASUREMENTS & OPERATIONAL COSTS */}
      {tab === 'costs' && (
        <div className="space-y-4">
          {d.costStatement && (
            <div className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                <Card className="p-3.5"><div className="text-[11px] text-[#71717A]">Contratado Vigente</div><div className="mt-1 tabular-nums text-lg font-semibold text-[#FFFFFF]">{formatBrlOrRestricted(d.costStatement.contractedAmount)}</div></Card>
                <Card className="p-3.5"><div className="text-[11px] text-[#71717A]">Receita Medida Aprovada</div><div className="mt-1 tabular-nums text-lg font-semibold text-[#22C55E]">{formatBrlOrRestricted(d.costStatement.measuredRevenue)}</div></Card>
                <Card className="p-3.5"><div className="text-[11px] text-[#71717A]">Custo Realizado Total</div><div className="mt-1 tabular-nums text-lg font-semibold text-[#FFFFFF]">{formatBrlOrRestricted(d.costStatement.realizedCost)}</div><div className="text-[10px] text-[#EF4444]">Retrabalho: {formatBrlOrRestricted(d.costStatement.reworkCost)}</div></Card>
                <Card className="p-3.5"><div className="text-[11px] text-[#71717A]">Resultado Operacional</div><div className="mt-1 tabular-nums text-lg font-semibold text-[#FFFFFF]">{formatBrlOrRestricted(d.costStatement.operationalResult)}</div></Card>
                <Card className="p-3.5"><div className="text-[11px] text-[#71717A]">Margem Operacional</div><div className="mt-1 tabular-nums text-lg font-semibold text-[#FFFFFF]">{d.costStatement.marginLabel}</div></Card>
              </div>
              <div className="rounded-md border border-[#29292E] bg-[#0F0F12] px-3 py-2 text-[11px] text-[#A1A1AA]">
                {d.costStatement.costingNotice}
              </div>
            </div>
          )}

          <div className="grid gap-4 lg:grid-cols-2">
            <Card className="p-4 space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-[#FFFFFF]">Itens Contratuais e Medições ({d.measurements.length})</h2>
                {d.contractItems.length > 0 && (
                  <Button variant="primary" size="xs" onClick={() => { setMeasForm({ ...measForm, contractItemId: d.contractItems[0]!.id }); setMeasOpen(true); }}>
                    <Plus className="h-3.5 w-3.5" /> Aprovar Medição
                  </Button>
                )}
              </div>
              {d.contractItems.map((ci) => (
                <div key={ci.id} className="rounded-md border border-[#29292E] bg-[#0F0F12] p-2.5">
                  <div className="flex justify-between font-medium text-[#F4F4F5]">
                    <span>{ci.itemCode} — {ci.description}</span>
                    <span className="tabular-nums">{formatBrlOrRestricted(ci.unitPrice)}/{ci.unitCode}</span>
                  </div>
                  <div className="mt-1 text-[11px] text-[#71717A] tabular-nums">
                    Contratado: {Number(ci.contractedQty)} · Medido: {Number(ci.measuredQty)} · Saldo: {Number(ci.remainingQty)} {ci.unitCode}
                  </div>
                </div>
              ))}
              {d.measurements.map((m) => (
                <div key={m.id} className="flex items-center justify-between rounded-md border border-[#22C55E]/25 bg-[#22C55E]/5 px-3 py-2">
                  <div>
                    <span className="font-mono font-semibold text-[#FFFFFF]">{m.measurementNumber}</span>
                    <span className="ml-2 text-[#A1A1AA]">{formatDateBr(m.periodStart)} a {formatDateBr(m.periodEnd)}</span>
                  </div>
                  <span className="tabular-nums font-semibold text-[#22C55E]">{formatBrlOrRestricted(m.totalAmount)}</span>
                </div>
              ))}
            </Card>

            <Card className="p-4 space-y-2.5 text-xs">
              <h2 className="text-sm font-semibold text-[#FFFFFF]">Apropriações Únicas de Custo ({d.costEntries.length})</h2>
              {d.costEntries.map((ce) => (
                <div key={ce.id} className="flex items-center justify-between rounded-md border border-[#29292E] bg-[#0F0F12] px-3 py-2">
                  <div>
                    <div className="flex items-center gap-1.5">
                      <Badge variant={ce.isRework ? 'error' : 'neutral'}>{COST_SOURCE_LABELS[ce.sourceType] ?? ce.sourceType}</Badge>
                      <span className="text-[#F4F4F5]">{ce.description}</span>
                    </div>
                    <div className="text-[10px] text-[#71717A]">{formatDateTimeBr(ce.incurredAt)}</div>
                  </div>
                  <span className="tabular-nums font-medium text-[#FFFFFF]">{formatBrlOrRestricted(ce.totalCost)}</span>
                </div>
              ))}
            </Card>
          </div>
        </div>
      )}

      {/* TAB 8: CLOSURE & VERSIONED RECORDS */}
      {tab === 'closure' && (
        <div className="grid gap-4 lg:grid-cols-2 text-xs">
          <Card className="p-4 space-y-2.5">
            <h2 className="text-sm font-semibold text-[#FFFFFF]">Checklist de Gates para Encerramento</h2>
            {d.closurePendencies.length === 0 ? (
              <div className="rounded-md border border-[#22C55E]/30 bg-[#22C55E]/5 p-3 text-[#22C55E]">
                Nenhuma pendência operacional identificada — OS apta para encerramento após conclusão técnica.
              </div>
            ) : (
              d.closurePendencies.map((p, idx) => (
                <div key={idx} className="rounded-md border border-[#29292E] bg-[#0F0F12] p-3 flex items-center justify-between gap-2">
                  <span className="text-[#F4F4F5]">{p.message}</span>
                  <Badge variant={p.severity === 'BLOCKING' ? 'error' : 'warning'}>{p.severity === 'BLOCKING' ? 'Bloqueante' : 'Alerta'}</Badge>
                </div>
              ))
            )}
          </Card>

          <Card className="p-4 space-y-2.5">
            <h2 className="text-sm font-semibold text-[#FFFFFF]">Histórico de Fechamentos e Reaberturas ({d.closingRecords.length})</h2>
            {d.closingRecords.length === 0 ? (
              <p className="text-[#71717A]">Esta OS ainda não foi encerrada.</p>
            ) : (
              d.closingRecords.map((cr) => (
                <div key={cr.id} className="rounded-md border border-[#29292E] bg-[#0F0F12] p-3">
                  <div className="font-semibold text-[#FFFFFF]">Relatório de Encerramento v{cr.version}</div>
                  <div className="text-[#A1A1AA]">Encerrada em {formatDateTimeBr(cr.closedAt)}</div>
                  {cr.reopenedReason && <div className="mt-1 text-[#F59E0B]">Reaberta: {cr.reopenedReason}</div>}
                </div>
              ))
            )}
          </Card>
        </div>
      )}

      {/* MODALS */}
      <Modal
        open={Boolean(transTarget)}
        onOpenChange={(open) => !open && setTransTarget(null)}
        title={`Transicionar OS para ${transTarget ? OS_STATUS_LABELS[transTarget] ?? transTarget : ''}`}
      >
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); transitionMut.mutate(); }}>
          <div>
            <label className="text-xs text-[#A1A1AA]">Justificativa / Parecer da Transição *</label>
            <Input required minLength={3} value={transReason} onChange={(e) => setTransReason(e.target.value)} placeholder="Informe o motivo auditável..." />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setTransTarget(null)}>Cancelar</Button>
            <Button type="submit" variant="primary" loading={transitionMut.isPending}>Confirmar Transição</Button>
          </div>
        </form>
      </Modal>

      <Modal open={actOpen} onOpenChange={setActOpen} title="Adicionar Atividade ao Plano da OS">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); actMut.mutate(); }}>
          <div className="grid gap-3 sm:grid-cols-2">
            <div><label className="text-xs text-[#A1A1AA]">Código *</label><Input required value={actForm.code} onChange={(e) => setActForm({ ...actForm, code: e.target.value })} placeholder="AT-04" /></div>
            <div><label className="text-xs text-[#A1A1AA]">Etapa / Fase</label><Input value={actForm.stageName} onChange={(e) => setActForm({ ...actForm, stageName: e.target.value })} /></div>
          </div>
          <div><label className="text-xs text-[#A1A1AA]">Título *</label><Input required value={actForm.title} onChange={(e) => setActForm({ ...actForm, title: e.target.value })} /></div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div><label className="text-xs text-[#A1A1AA]">Qtd. Prev.</label><Input value={actForm.plannedQty} onChange={(e) => setActForm({ ...actForm, plannedQty: e.target.value })} /></div>
            <div><label className="text-xs text-[#A1A1AA]">Unidade</label><Input value={actForm.unitCode} onChange={(e) => setActForm({ ...actForm, unitCode: e.target.value })} /></div>
            <div><label className="text-xs text-[#A1A1AA]">Horas Prev.</label><Input value={actForm.plannedHours} onChange={(e) => setActForm({ ...actForm, plannedHours: e.target.value })} /></div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setActOpen(false)}>Cancelar</Button>
            <Button type="submit" variant="primary" loading={actMut.isPending}>Salvar Atividade</Button>
          </div>
        </form>
      </Modal>

      <Modal open={timeOpen} onOpenChange={setTimeOpen} title="Registrar Apontamento de Horas">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); timeMut.mutate(); }}>
          <div><label className="text-xs text-[#A1A1AA]">Profissional *</label><Input required value={timeForm.resourceName} onChange={(e) => setTimeForm({ ...timeForm, resourceName: e.target.value })} /></div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div><label className="text-xs text-[#A1A1AA]">Início (ISO) *</label><Input required value={timeForm.startedAt} onChange={(e) => setTimeForm({ ...timeForm, startedAt: e.target.value })} /></div>
            <div><label className="text-xs text-[#A1A1AA]">Fim (ISO) *</label><Input required value={timeForm.endedAt} onChange={(e) => setTimeForm({ ...timeForm, endedAt: e.target.value })} /></div>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="text-xs text-[#A1A1AA]">Classe</label>
              <Select value={timeForm.entryClass} onChange={(e) => setTimeForm({ ...timeForm, entryClass: e.target.value })}>
                {Object.entries(ENTRY_CLASS_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </Select>
            </div>
            <div><label className="text-xs text-[#A1A1AA]">Intervalo (min)</label><Input value={timeForm.breakMinutes} onChange={(e) => setTimeForm({ ...timeForm, breakMinutes: e.target.value })} /></div>
            <div><label className="text-xs text-[#A1A1AA]">Taxa R$/h</label><Input value={timeForm.hourlyRate} onChange={(e) => setTimeForm({ ...timeForm, hourlyRate: e.target.value })} /></div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setTimeOpen(false)}>Cancelar</Button>
            <Button type="submit" variant="primary" loading={timeMut.isPending}>Registrar</Button>
          </div>
        </form>
      </Modal>

      <Modal open={matOpen} onOpenChange={setMatOpen} title="Planejar Material na OS">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); matMut.mutate(); }}>
          <div>
            <label className="text-xs text-[#A1A1AA]">Vincular ao Catálogo do Almoxarifado (opcional)</label>
            <Select
              value={matForm.materialId}
              onChange={(e) => {
                const sel = (invMaterialsQuery.data ?? []).find((m) => m.id === e.target.value);
                if (sel) {
                  setMatForm({ ...matForm, materialId: sel.id, materialCode: sel.code, materialDescription: sel.description, unitCode: sel.baseUnitCode, plannedUnitCost: sel.standardCost ?? '0' });
                } else {
                  setMatForm({ ...matForm, materialId: '' });
                }
              }}
            >
              <option value="">Item manual (sem Almoxarifado)</option>
              {(invMaterialsQuery.data ?? []).map((m) => (
                <option key={m.id} value={m.id}>{m.code} — {m.description} ({m.baseUnitCode})</option>
              ))}
            </Select>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div><label className="text-xs text-[#A1A1AA]">Código *</label><Input required value={matForm.materialCode} onChange={(e) => setMatForm({ ...matForm, materialCode: e.target.value })} /></div>
            <div><label className="text-xs text-[#A1A1AA]">Unidade</label><Input value={matForm.unitCode} onChange={(e) => setMatForm({ ...matForm, unitCode: e.target.value })} /></div>
          </div>
          <div><label className="text-xs text-[#A1A1AA]">Descrição *</label><Input required value={matForm.materialDescription} onChange={(e) => setMatForm({ ...matForm, materialDescription: e.target.value })} /></div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div><label className="text-xs text-[#A1A1AA]">Qtd. Prevista *</label><Input required value={matForm.plannedQty} onChange={(e) => setMatForm({ ...matForm, plannedQty: e.target.value })} /></div>
            <div><label className="text-xs text-[#A1A1AA]">Custo Un. Previsto (R$)</label><Input value={matForm.plannedUnitCost} onChange={(e) => setMatForm({ ...matForm, plannedUnitCost: e.target.value })} /></div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setMatOpen(false)}>Cancelar</Button>
            <Button type="submit" variant="primary" loading={matMut.isPending}>Adicionar Material</Button>
          </div>
        </form>
      </Modal>

      <Modal open={rdoOpen} onOpenChange={setRdoOpen} title="Emitir Relatório Diário de Obra (RDO)">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); rdoMut.mutate(); }}>
          <div className="grid gap-3 sm:grid-cols-2">
            <div><label className="text-xs text-[#A1A1AA]">Data *</label><Input type="date" required value={rdoForm.reportDate} onChange={(e) => setRdoForm({ ...rdoForm, reportDate: e.target.value })} /></div>
            <div><label className="text-xs text-[#A1A1AA]">Responsável / Autor *</label><Input required value={rdoForm.authorName} onChange={(e) => setRdoForm({ ...rdoForm, authorName: e.target.value })} /></div>
          </div>
          <div><label className="text-xs text-[#A1A1AA]">Resumo da Execução Diária *</label><Input required minLength={5} value={rdoForm.summary} onChange={(e) => setRdoForm({ ...rdoForm, summary: e.target.value })} /></div>
          <div><label className="text-xs text-[#A1A1AA]">Ocorrências / Impedimentos</label><Input value={rdoForm.occurrences} onChange={(e) => setRdoForm({ ...rdoForm, occurrences: e.target.value })} /></div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setRdoOpen(false)}>Cancelar</Button>
            <Button type="submit" variant="primary" loading={rdoMut.isPending}>Emitir RDO</Button>
          </div>
        </form>
      </Modal>

      <Modal open={inspOpen} onOpenChange={setInspOpen} title="Registrar Inspeção Técnica">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); inspMut.mutate(); }}>
          <div><label className="text-xs text-[#A1A1AA]">Critério / Ensaio *</label><Input required value={inspForm.criteria} onChange={(e) => setInspForm({ ...inspForm, criteria: e.target.value })} /></div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div><label className="text-xs text-[#A1A1AA]">Tolerância</label><Input value={inspForm.tolerance} onChange={(e) => setInspForm({ ...inspForm, tolerance: e.target.value })} /></div>
            <div><label className="text-xs text-[#A1A1AA]">Valor Observado</label><Input value={inspForm.observedValue} onChange={(e) => setInspForm({ ...inspForm, observedValue: e.target.value })} /></div>
            <div>
              <label className="text-xs text-[#A1A1AA]">Parecer</label>
              <Select value={inspForm.result} onChange={(e) => setInspForm({ ...inspForm, result: e.target.value })}>
                <option value="APPROVED">Aprovado</option>
                <option value="REJECTED">Reprovado (Abre NC)</option>
              </Select>
            </div>
          </div>
          <div><label className="text-xs text-[#A1A1AA]">Inspetor *</label><Input required value={inspForm.inspectorName} onChange={(e) => setInspForm({ ...inspForm, inspectorName: e.target.value })} /></div>
          <div><label className="text-xs text-[#A1A1AA]">Observações</label><Input value={inspForm.notes} onChange={(e) => setInspForm({ ...inspForm, notes: e.target.value })} /></div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setInspOpen(false)}>Cancelar</Button>
            <Button type="submit" variant="primary" loading={inspMut.isPending}>Salvar Inspeção</Button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(ncVerifyTarget)} onOpenChange={(o) => !o && setNcVerifyTarget(null)} title="Verificar e Encerrar Não Conformidade">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); ncVerifyMut.mutate(); }}>
          <div><label className="text-xs text-[#A1A1AA]">Causa Raiz *</label><Input required value={ncVerifyForm.rootCause} onChange={(e) => setNcVerifyForm({ ...ncVerifyForm, rootCause: e.target.value })} /></div>
          <div><label className="text-xs text-[#A1A1AA]">Ação Corretiva e Reinspeção *</label><Input required value={ncVerifyForm.correctiveAction} onChange={(e) => setNcVerifyForm({ ...ncVerifyForm, correctiveAction: e.target.value })} /></div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setNcVerifyTarget(null)}>Cancelar</Button>
            <Button type="submit" variant="primary" loading={ncVerifyMut.isPending}>Confirmar Liberação</Button>
          </div>
        </form>
      </Modal>

      <Modal open={aprOpen} onOpenChange={setAprOpen} title="Emitir APR / Permissão de Trabalho">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); aprMut.mutate(); }}>
          <div className="grid gap-3 sm:grid-cols-2">
            <div><label className="text-xs text-[#A1A1AA]">Código APR *</label><Input required value={aprForm.aprRef} onChange={(e) => setAprForm({ ...aprForm, aprRef: e.target.value })} placeholder="APR-2026-102" /></div>
            <div><label className="text-xs text-[#A1A1AA]">Emissor TST *</label><Input required value={aprForm.issuerName} onChange={(e) => setAprForm({ ...aprForm, issuerName: e.target.value })} /></div>
          </div>
          <div><label className="text-xs text-[#A1A1AA]">Controles e Medidas de Segurança *</label><Input required minLength={5} value={aprForm.controls} onChange={(e) => setAprForm({ ...aprForm, controls: e.target.value })} /></div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setAprOpen(false)}>Cancelar</Button>
            <Button type="submit" variant="primary" loading={aprMut.isPending}>Emitir PT / APR</Button>
          </div>
        </form>
      </Modal>

      <Modal open={measOpen} onOpenChange={setMeasOpen} title="Aprovar Boletim de Medição">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); measMut.mutate(); }}>
          <div>
            <label className="text-xs text-[#A1A1AA]">Item Contratual *</label>
            <Select required value={measForm.contractItemId} onChange={(e) => setMeasForm({ ...measForm, contractItemId: e.target.value })}>
              {d.contractItems.map((ci) => (
                <option key={ci.id} value={ci.id}>{ci.itemCode} — {ci.description} (Saldo: {Number(ci.remainingQty)} {ci.unitCode})</option>
              ))}
            </Select>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div><label className="text-xs text-[#A1A1AA]">Qtd. Medida *</label><Input required value={measForm.periodQty} onChange={(e) => setMeasForm({ ...measForm, periodQty: e.target.value })} /></div>
            <div><label className="text-xs text-[#A1A1AA]">Início Período</label><Input type="date" value={measForm.periodStart} onChange={(e) => setMeasForm({ ...measForm, periodStart: e.target.value })} /></div>
            <div><label className="text-xs text-[#A1A1AA]">Fim Período</label><Input type="date" value={measForm.periodEnd} onChange={(e) => setMeasForm({ ...measForm, periodEnd: e.target.value })} /></div>
          </div>
          <div><label className="text-xs text-[#A1A1AA]">Evidência (RDO / Relatório)</label><Input value={measForm.evidenceRef} onChange={(e) => setMeasForm({ ...measForm, evidenceRef: e.target.value })} /></div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setMeasOpen(false)}>Cancelar</Button>
            <Button type="submit" variant="primary" loading={measMut.isPending}>Aprovar Medição</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

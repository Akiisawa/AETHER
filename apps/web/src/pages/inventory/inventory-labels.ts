export const MATERIAL_TYPE_LABELS: Record<string, string> = {
  CONSUMABLE: 'Consumível',
  RAW_MATERIAL: 'Matéria-Prima',
  COMPONENT: 'Componente',
  TOOL: 'Ferramenta / Equipamento',
  PPE: 'EPI',
  SPARE_PART: 'Peça de Reposição',
  OFFCUT: 'Retalho Reaproveitável',
};

export const CRITICALITY_LABELS: Record<string, string> = {
  LOW: 'Baixa',
  MEDIUM: 'Média',
  HIGH: 'Alta',
  CRITICAL: 'Crítica',
};

export const CRITICALITY_VARIANTS: Record<string, 'neutral' | 'info' | 'warning' | 'error'> = {
  LOW: 'neutral',
  MEDIUM: 'info',
  HIGH: 'warning',
  CRITICAL: 'error',
};

export const WAREHOUSE_TYPE_LABELS: Record<string, string> = {
  CENTRAL: 'Central',
  BRANCH: 'Filial',
  FIELD: 'Obra / Campo',
  QUARANTINE: 'Quarentena',
  TRANSIT: 'Trânsito',
  THIRD_PARTY: 'Terceiros',
};

export const LOCATION_TYPE_LABELS: Record<string, string> = {
  AREA: 'Área / Pátio',
  AISLE: 'Corredor',
  RACK: 'Estante / Porta-Palete',
  SHELF: 'Prateleira',
  BIN: 'Posição / Bin',
  QUARANTINE: 'Quarentena',
  FIELD: 'Estoque em Campo',
  TRANSIT: 'Doca / Trânsito',
};

export const OWNERSHIP_TYPE_LABELS: Record<string, string> = {
  OWN: 'Próprio',
  CLIENT: 'Material de Cliente',
  CONSIGNED: 'Consignado',
  LOANED: 'Comodato',
  RENTED: 'Locado',
};

export const CONDITION_LABELS: Record<string, string> = {
  AVAILABLE: 'Disponível',
  QUARANTINE: 'Quarentena',
  IN_TRANSIT: 'Em Trânsito',
  DAMAGED: 'Avariado',
  SCRAP: 'Sucata / Rejeitado',
  CUSTODY: 'Em Custódia',
};

export const CONDITION_VARIANTS: Record<string, 'success' | 'warning' | 'info' | 'error' | 'neutral'> = {
  AVAILABLE: 'success',
  QUARANTINE: 'warning',
  IN_TRANSIT: 'info',
  DAMAGED: 'error',
  SCRAP: 'error',
  CUSTODY: 'neutral',
};

export const MOVEMENT_TYPE_LABELS: Record<string, string> = {
  RECEIPT: 'Recebimento',
  QUARANTINE_RELEASE: 'Liberação de Quarentena',
  QUARANTINE_REJECT: 'Rejeição de Quarentena',
  RESERVATION: 'Reserva',
  DELIVERY: 'Entrega em Custódia',
  CONSUMPTION: 'Consumo / Aplicação',
  RETURN: 'Devolução ao Estoque',
  CUT_CONSUME: 'Corte — Entrada',
  CUT_OFFCUT_IN: 'Corte — Retalho Gerado',
  CUT_SCRAP: 'Corte — Perda/Sucata',
  TRANSFER_OUT: 'Transferência (Expedição)',
  TRANSFER_IN: 'Transferência (Recebimento)',
  ADJUSTMENT_IN: 'Ajuste Positivo',
  ADJUSTMENT_OUT: 'Ajuste Negativo',
  LOSS: 'Perda',
  SCRAP: 'Sucata',
  ISSUE: 'Saída Direta',
  PPE_ISSUE: 'Entrega de EPI',
  REVERSAL: 'Estorno Compensatório',
  COUNT_ADJUSTMENT: 'Conciliação de Inventário',
};

export const REQUISITION_STATUS_LABELS: Record<string, string> = {
  DRAFT: 'Rascunho',
  SUBMITTED: 'Aguardando Aprovação',
  APPROVED: 'Aprovada',
  PARTIALLY_FULFILLED: 'Atendida Parcialmente',
  FULFILLED: 'Atendida Integralmente',
  CANCELLED: 'Cancelada',
};

export const DELIVERY_STATUS_LABELS: Record<string, string> = {
  IN_CUSTODY: 'Em Custódia',
  PARTIALLY_SETTLED: 'Parcialmente Baixada',
  SETTLED: 'Baixada / Conciliada',
};

export const SERIAL_CONDITION_LABELS: Record<string, string> = {
  AVAILABLE: 'Disponível na Ferramentaria',
  IN_CUSTODY: 'Em Cautela',
  IN_MAINTENANCE: 'Em Manutenção',
  DAMAGED: 'Avariada',
  LOST: 'Extraviada',
  RETIRED: 'Baixada',
};

export const CUSTODY_STATUS_LABELS: Record<string, string> = {
  OPEN: 'Em Aberto',
  PARTIALLY_RETURNED: 'Devolução Parcial',
  RETURNED: 'Devolvido',
  TRANSFERRED: 'Transferido',
  CLOSED: 'Encerrado',
};

export const COUNT_STATUS_LABELS: Record<string, string> = {
  OPEN: 'Aberto (Local Bloqueado)',
  COUNTING: 'Em Contagem',
  PENDING_APPROVAL: 'Aguardando Aprovação',
  APPROVED: 'Aprovado e Conciliado',
  CANCELLED: 'Cancelado',
};

export function formatQty(val: string | number | null | undefined, unit?: string): string {
  if (val === null || val === undefined || val === '') return '—';
  const n = Number(val);
  if (!Number.isFinite(n)) return String(val);
  const formatted = n.toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 3 });
  return unit ? `${formatted} ${unit}` : formatted;
}

export function formatCostOrRestricted(val: string | null | undefined): string {
  if (val === null || val === undefined) return 'Restrito';
  const n = Number(val);
  if (!Number.isFinite(n)) return String(val);
  return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

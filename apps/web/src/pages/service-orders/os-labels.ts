export const OS_STATUS_LABELS: Record<string, string> = {
  DRAFT: 'Rascunho',
  REQUESTED: 'Solicitada',
  IN_ANALYSIS: 'Em Análise',
  PLANNING: 'Em Planejamento',
  PENDING_APPROVAL: 'Aguardando Aprovação',
  APPROVED: 'Aprovada',
  AWAITING_RESOURCES: 'Aguardando Recursos',
  RELEASED: 'Liberada',
  IN_EXECUTION: 'Em Execução',
  PAUSED: 'Pausada',
  IN_INSPECTION: 'Em Inspeção',
  REWORK: 'Em Retrabalho',
  AWAITING_ACCEPTANCE: 'Aguardando Aceite',
  TECHNICALLY_COMPLETED: 'Concluída Tecnicamente',
  CLOSED: 'Encerrada',
  CANCELLED: 'Cancelada',
};

export const OS_STATUS_VARIANTS: Record<string, 'neutral' | 'info' | 'warning' | 'success' | 'error' | 'accent'> = {
  DRAFT: 'neutral',
  REQUESTED: 'neutral',
  IN_ANALYSIS: 'info',
  PLANNING: 'info',
  PENDING_APPROVAL: 'warning',
  APPROVED: 'accent',
  AWAITING_RESOURCES: 'warning',
  RELEASED: 'info',
  IN_EXECUTION: 'accent',
  PAUSED: 'warning',
  IN_INSPECTION: 'info',
  REWORK: 'error',
  AWAITING_ACCEPTANCE: 'warning',
  TECHNICALLY_COMPLETED: 'success',
  CLOSED: 'success',
  CANCELLED: 'error',
};

export const OS_PRIORITY_LABELS: Record<string, string> = {
  LOW: 'Baixa',
  MEDIUM: 'Média',
  HIGH: 'Alta',
  URGENT: 'Urgente',
  EMERGENCY: 'Emergencial',
};

export const OS_PRIORITY_VARIANTS: Record<string, 'neutral' | 'info' | 'warning' | 'error'> = {
  LOW: 'neutral',
  MEDIUM: 'info',
  HIGH: 'warning',
  URGENT: 'error',
  EMERGENCY: 'error',
};

export const OS_CATEGORY_LABELS: Record<string, string> = {
  FABRICATION: 'Fabricação',
  ASSEMBLY: 'Montagem',
  MAINTENANCE: 'Manutenção',
  INSTALLATION: 'Instalação',
  BOILERMAKING: 'Caldeiraria',
  WELDING: 'Soldagem',
  MACHINING: 'Usinagem',
  ELECTRICAL: 'Elétrica',
  MECHANICAL: 'Mecânica',
  AUTOMATION: 'Automação',
  ENGINEERING: 'Engenharia',
  INSPECTION: 'Inspeção',
  FIELD: 'Campo',
  INTERNAL: 'Interno',
  WARRANTY: 'Garantia',
  REWORK: 'Retrabalho',
  EMERGENCY: 'Emergência',
};

export const OS_NEXT_TRANSITIONS: Record<string, string[]> = {
  DRAFT: ['REQUESTED', 'PLANNING', 'CANCELLED'],
  REQUESTED: ['IN_ANALYSIS', 'PLANNING', 'CANCELLED'],
  IN_ANALYSIS: ['PLANNING', 'CANCELLED'],
  PLANNING: ['PENDING_APPROVAL', 'APPROVED', 'CANCELLED'],
  PENDING_APPROVAL: ['APPROVED', 'PLANNING', 'CANCELLED'],
  APPROVED: ['AWAITING_RESOURCES', 'RELEASED', 'CANCELLED'],
  AWAITING_RESOURCES: ['RELEASED', 'PLANNING', 'CANCELLED'],
  RELEASED: ['IN_EXECUTION', 'AWAITING_RESOURCES', 'CANCELLED'],
  IN_EXECUTION: ['PAUSED', 'IN_INSPECTION', 'REWORK', 'CANCELLED'],
  PAUSED: ['IN_EXECUTION', 'AWAITING_RESOURCES', 'CANCELLED'],
  IN_INSPECTION: ['REWORK', 'AWAITING_ACCEPTANCE', 'TECHNICALLY_COMPLETED'],
  REWORK: ['IN_EXECUTION', 'IN_INSPECTION', 'CANCELLED'],
  AWAITING_ACCEPTANCE: ['TECHNICALLY_COMPLETED', 'REWORK'],
  TECHNICALLY_COMPLETED: ['CLOSED', 'REWORK'],
  CLOSED: ['PLANNING', 'REWORK'],
  CANCELLED: [],
};

export const ENTRY_CLASS_LABELS: Record<string, string> = {
  REGULAR: 'Normal',
  OVERTIME: 'Hora Extra (Pendente RH)',
  TRAVEL: 'Deslocamento',
  STOPPAGE: 'Paralisação',
  REWORK: 'Retrabalho',
};

export const COST_SOURCE_LABELS: Record<string, string> = {
  LABOR: 'Mão de Obra',
  MATERIAL: 'Materiais',
  EQUIPMENT: 'Equipamentos',
  SUBCONTRACT: 'Terceiros',
  EXPENSE: 'Despesas de Campo',
  INDIRECT: 'Indiretos / Rateio',
};

export function formatBrlOrRestricted(val: string | null | undefined): string {
  if (val === null || val === undefined) return 'Restrito';
  const n = Number(val);
  if (!Number.isFinite(n)) return String(val);
  return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

export const MODULE_LABELS: Record<string, string> = {
  core: 'Núcleo AETHER',
  identity: 'Identidade e Acesso',
  dashboard: 'Dashboard Executivo',
  'human-resources': 'Recursos Humanos',
  finance: 'Financeiro',
  inventory: 'Almoxarifado',
  'service-orders': 'Ordens de Serviço',
  'quality-management': 'Gestão da Qualidade',
};

export function labelModule(id: string | null | undefined): string {
  if (!id) return 'Sistema';
  return MODULE_LABELS[id] ?? id;
}

export const DEPLOYMENT_LABELS: Record<string, string> = {
  CLOUD: 'Nuvem',
  ON_PREMISE: 'Servidor Local',
  PRIVATE_CLOUD: 'Nuvem Privada',
};

export function labelDeployment(mode: string | null | undefined): string {
  if (!mode) return 'Nuvem';
  return DEPLOYMENT_LABELS[mode] ?? mode;
}

export const LICENSE_STATUS_LABELS: Record<string, string> = {
  ACTIVE: 'Ativa',
  GRACE_PERIOD: 'Em Tolerância',
  EXPIRED: 'Expirada',
  NOT_YET_VALID: 'Aguardando Vigência',
  INVALID_SIGNATURE: 'Assinatura Inválida',
  MALFORMED: 'Formato Inválido',
  REVOKED: 'Revogada',
};

export function labelLicenseStatus(status: string | null | undefined): string {
  if (!status) return 'Indisponível';
  return LICENSE_STATUS_LABELS[status] ?? status;
}

export const PAYABLE_STATUS_LABELS: Record<string, string> = {
  OPEN: 'Em Aberto',
  PENDING_APPROVAL: 'Aguardando Aprovação',
  APPROVED: 'Aprovado',
  PAID: 'Pago',
  CANCELLED: 'Cancelado',
  REVERSED: 'Estornado',
};

export const RECEIVABLE_STATUS_LABELS: Record<string, string> = {
  OPEN: 'Em Aberto',
  PARTIALLY_PAID: 'Recebido Parcialmente',
  PAID: 'Recebido',
  OVERDUE: 'Em Atraso',
  CANCELLED: 'Cancelado',
};

export const LEAVE_TYPE_LABELS: Record<string, string> = {
  VACATION: 'Férias',
  MEDICAL: 'Licença Médica',
  PARENTAL: 'Licença Parental',
  UNPAID: 'Licença Não Remunerada',
  OTHER: 'Outro Afastamento',
};

export const LEAVE_STATUS_LABELS: Record<string, string> = {
  PENDING: 'Pendente',
  APPROVED: 'Aprovada',
  REJECTED: 'Recusada',
  CANCELLED: 'Cancelada',
};

export const CONTRACT_TYPE_LABELS: Record<string, string> = {
  CLT: 'CLT',
  PJ: 'PJ',
  EXECUTIVE: 'Diretoria',
  INTERN: 'Estágio',
  TEMPORARY: 'Temporário',
};

export const ENTITY_TYPE_LABELS: Record<string, string> = {
  TenantModule: 'Módulo do Sistema',
  Company: 'Empresa',
  Branch: 'Filial',
  Department: 'Departamento',
  CostCenter: 'Centro de Custo',
  User: 'Usuário',
  Role: 'Perfil de Acesso',
  Session: 'Sessão',
  License: 'Licença',
  Setting: 'Configuração',
  FeatureFlag: 'Recurso',
  CustomFieldDefinition: 'Campo Personalizado',
  ImportJob: 'Importação de Dados',
  DashboardLayout: 'Painel Executivo',
  Position: 'Cargo',
  Employee: 'Colaborador',
  LeaveRequest: 'Férias / Afastamento',
  PayrollRun: 'Folha de Pagamento',
  BankAccount: 'Conta Bancária',
  Payable: 'Conta a Pagar',
  Receivable: 'Conta a Receber',
  BankTransfer: 'Transferência Bancária',
  HistoricalReconciliation: 'Integração Histórica',
  InventoryMaterial: 'Material',
  InventoryWarehouse: 'Almoxarifado',
  InventoryReceipt: 'Recebimento de Material',
  InventoryRequisition: 'Requisição de Material',
  InventoryMovement: 'Movimentação de Estoque',
  InventoryCustodyTerm: 'Termo de Cautela',
  InventoryPpeIssue: 'Entrega de EPI',
  InventoryCountSession: 'Inventário / Contagem',
  ServiceOrder: 'Ordem de Serviço',
};

export const AUDIT_ACTION_LABELS: Record<string, string> = {
  'module.enabled': 'Módulo habilitado',
  'module.disabled': 'Módulo desabilitado',
  'company.created': 'Empresa cadastrada',
  'branch.created': 'Filial cadastrada',
  'department.created': 'Departamento cadastrado',
  'cost_center.created': 'Centro de custo cadastrado',
  'user.created': 'Usuário criado',
  'user.mfa_enabled': 'Autenticação em duas etapas ativada',
  'role.created': 'Perfil de acesso criado',
  'session.revoked': 'Sessão encerrada remotamente',
  'license.activated': 'Licença ativada',
  'setting.updated': 'Configuração atualizada',
  'feature_flag.updated': 'Recurso atualizado',
  'custom_field.created': 'Campo personalizado criado',
  'import.committed': 'Importação de dados concluída',
  'dashboard.layout.saved': 'Personalização do painel salva',
  'hr.position.created': 'Cargo cadastrado',
  'hr.employee.created': 'Colaborador admitido',
  'hr.employee.terminated': 'Desligamento registrado',
  'hr.leave.requested': 'Férias / afastamento solicitado',
  'hr.leave.approved': 'Férias / afastamento aprovado',
  'hr.leave.rejected': 'Férias / afastamento recusado',
  'hr.payroll.created': 'Folha de pagamento aberta',
  'hr.payroll.calculated': 'Folha de pagamento calculada',
  'hr.payroll.approved': 'Folha de pagamento aprovada',
  'finance.bank_account.created': 'Conta bancária cadastrada',
  'finance.payable.created': 'Conta a pagar lançada',
  'finance.payable.approved': 'Conta a pagar aprovada',
  'finance.payable.paid': 'Pagamento liquidado',
  'finance.payable.reversed': 'Pagamento estornado formalmente',
  'finance.receivable.created': 'Conta a receber lançada',
  'finance.receivable.received': 'Recebimento confirmado',
  'finance.transfer.executed': 'Transferência bancária realizada',
  'finance.historical_reconciliation.committed': 'Integração histórica RH → Financeiro concluída',
  'inventory.material.created': 'Material cadastrado',
  'inventory.receipt.created': 'Recebimento registrado no almoxarifado',
  'inventory.receipt.inspected': 'Inspeção de quarentena executada',
  'inventory.requisition.created': 'Requisição de material criada',
  'inventory.requisition.approved': 'Requisição de material aprovada',
  'inventory.reservation.created': 'Reserva de estoque confirmada',
  'inventory.delivery.created': 'Entrega em custódia registrada',
  'inventory.consumption.recorded': 'Consumo de material apropriado',
  'inventory.return.recorded': 'Devolução de material registrada',
  'inventory.cut.executed': 'Corte e geração de retalho registrados',
  'inventory.transfer.shipped': 'Transferência expedida em trânsito',
  'inventory.transfer.received': 'Transferência recebida no destino',
  'inventory.adjustment.posted': 'Ajuste/baixa de estoque registrado',
  'inventory.movement.reversed': 'Movimentação estornada formalmente',
  'inventory.custody.issued': 'Cautela de ferramenta emitida',
  'inventory.custody.transferred': 'Cautela de ferramenta transferida',
  'inventory.custody.returned': 'Devolução de ferramenta registrada',
  'inventory.ppe.issued': 'Entrega de EPI registrada',
  'inventory.count.approved': 'Inventário aprovado e conciliado',
};

export function labelAuditAction(action: string): string {
  return AUDIT_ACTION_LABELS[action] ?? action;
}

export function labelEntityType(entity: string): string {
  return ENTITY_TYPE_LABELS[entity] ?? entity;
}

export const MODULE_STATUS_LABELS: Record<string, string> = {
  ENABLED: 'Ativo',
  DISABLED: 'Desativado',
  SUSPENDED: 'Suspenso',
};

export const RECONCILIATION_STATUS_LABELS: Record<string, string> = {
  COMMITTED: 'Concluído',
  PARTIAL: 'Concluído com Ressalvas',
  FAILED: 'Falha na Execução',
};

export const CSV_ROW_STATUS_LABELS: Record<string, string> = {
  VALID: 'Válido',
  DUPLICATE: 'Duplicado',
  ERROR: 'Erro',
};

export const WIDGET_KIND_LABELS: Record<string, string> = {
  kpi: 'Indicador',
  chart: 'Gráfico',
  list: 'Lista',
  alert: 'Alerta',
};

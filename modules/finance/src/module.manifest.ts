import { CAPABILITIES, EVENT_TYPES } from '@aether/contracts';
import { validateModuleManifest, type ModuleManifest } from '@aether/module-sdk';
import { FinancePermissions } from './permissions/permissions.js';

export const FinanceManifest: ModuleManifest = validateModuleManifest({
  id: 'finance',
  name: 'Financeiro',
  description: 'Tesouraria, contas a pagar e receber, aprovações, estornos auditados, rateios, fluxo de caixa, DRE gerencial e reconciliação controlada.',
  category: 'finance',
  version: '1.0.0',
  coreCompatibility: '^1.0.0',
  dependencies: {
    required: ['core'],
    optional: ['human-resources', 'dashboard', 'commercial', 'procurement', 'billing'],
  },
  provides: [CAPABILITIES.ACCOUNTS_PAYABLE, CAPABILITIES.ACCOUNTS_RECEIVABLE],
  consumes: [CAPABILITIES.HR_HISTORICAL_EXPORT, CAPABILITIES.FINANCIAL_COST_CENTERS],
  events: {
    publishes: [EVENT_TYPES.FINANCE_PAYABLE_APPROVED_V1, EVENT_TYPES.FINANCE_PAYMENT_COMPLETED_V1],
    subscribes: [EVENT_TYPES.HR_PAYROLL_APPROVED_V1],
  },
  permissions: [...FinancePermissions],
  navigation: [
    {
      id: 'finance-root',
      label: 'Financeiro',
      path: '/finance/payables',
      icon: 'Landmark',
      requiredPermission: 'finance.payables.read',
      order: 30,
      children: [
        { id: 'fin-payables', label: 'Contas a Pagar', path: '/finance/payables', requiredPermission: 'finance.payables.read' },
        { id: 'fin-receivables', label: 'Contas a Receber', path: '/finance/receivables', requiredPermission: 'finance.receivables.read' },
        { id: 'fin-cashflow', label: 'Fluxo de Caixa & DRE', path: '/finance/cash-flow', requiredPermission: 'finance.reports.read' },
        { id: 'fin-accounts', label: 'Contas Bancárias', path: '/finance/accounts', requiredPermission: 'finance.accounts.manage' },
        { id: 'fin-hr-reconcile', label: 'Integração Histórica RH', path: '/finance/integrations/hr', requiredPermission: 'finance.integrations.manage' },
      ],
    },
  ],
  widgets: [
    {
      id: 'fin-revenue-month',
      title: 'Receita Realizada',
      description: 'Total de recebimentos efetivados no período selecionado.',
      kind: 'kpi',
      defaultSize: 'sm',
      requiredPermission: 'finance.reports.read',
      definition: 'Soma de finance.receivables liquidados ou recebidos parcialmente no período.',
    },
    {
      id: 'fin-expenses-month',
      title: 'Despesas Realizadas',
      description: 'Total de contas a pagar liquidadas (excluindo estornos).',
      kind: 'kpi',
      defaultSize: 'sm',
      requiredPermission: 'finance.reports.read',
      definition: 'Soma de finance.payables com status PAID no período.',
    },
    {
      id: 'fin-operating-result',
      title: 'Resultado Operacional',
      description: 'Receitas realizadas menos despesas liquidadas no período.',
      kind: 'kpi',
      defaultSize: 'sm',
      requiredPermission: 'finance.reports.read',
      definition: 'Receita Realizada − Despesas Realizadas no período de referência.',
    },
    {
      id: 'fin-cash-balance',
      title: 'Saldo em Caixa',
      description: 'Disponibilidade consolidada em contas bancárias ativas.',
      kind: 'kpi',
      defaultSize: 'sm',
      requiredPermission: 'finance.reports.read',
      definition: 'Soma de current_balance das contas bancárias ativas em finance.bank_accounts.',
    },
    {
      id: 'fin-cashflow-chart',
      title: 'Fluxo de Caixa Mensal',
      description: 'Comparativo histórico de entradas, saídas e saldo líquido.',
      kind: 'chart',
      defaultSize: 'lg',
      requiredPermission: 'finance.reports.read',
      definition: 'Agrupamento mensal de recebimentos e pagamentos efetivos/projetados.',
    },
  ],
  migrations: [],
});

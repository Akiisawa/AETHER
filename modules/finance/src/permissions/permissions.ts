export const FinancePermissions = [
  { code: 'finance.payables.read', description: 'Consultar contas a pagar e rateios' },
  { code: 'finance.payables.create', description: 'Lançar contas a pagar' },
  { code: 'finance.payables.approve', description: 'Aprovar contas a pagar conforme alçada' },
  { code: 'finance.payables.pay', description: 'Liquidar pagamentos e debitar contas bancárias' },
  { code: 'finance.payables.reverse', description: 'Estornar pagamentos com lançamento compensatório auditado' },
  { code: 'finance.receivables.read', description: 'Consultar contas a receber e inadimplência' },
  { code: 'finance.receivables.create', description: 'Lançar contas a receber' },
  { code: 'finance.receivables.receive', description: 'Registrar recebimentos parciais ou totais' },
  { code: 'finance.accounts.manage', description: 'Gerenciar contas bancárias, categorias e transferências' },
  { code: 'finance.reports.read', description: 'Consultar Fluxo de Caixa, DRE Gerencial e projeções' },
  { code: 'finance.integrations.manage', description: 'Executar integrações históricas controladas entre módulos' },
] as const;

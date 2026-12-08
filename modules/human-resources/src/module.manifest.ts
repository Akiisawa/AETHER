import { validateModuleManifest, type ModuleManifest } from '@aether/module-sdk';
import { CAPABILITIES, EVENT_TYPES } from '@aether/contracts';
import { HumanResourcesPermissions } from './permissions/permissions.js';

export const HumanResourcesManifest: ModuleManifest = validateModuleManifest({
  id: 'human-resources',
  name: 'Recursos Humanos',
  description: 'Gestão completa de colaboradores, cargos, contratos, jornadas, férias, afastamentos e folha de pagamento com precisão decimal.',
  category: 'people',
  version: '1.0.0',
  coreCompatibility: '^1.0.0',
  dependencies: {
    required: ['core'],
    optional: ['finance', 'dashboard', 'documents'],
  },
  provides: [
    CAPABILITIES.EMPLOYEE_DIRECTORY,
    CAPABILITIES.PAYROLL_MANAGEMENT,
    CAPABILITIES.HR_HISTORICAL_EXPORT,
    CAPABILITIES.HR_RESOURCE_ELIGIBILITY_V1,
    CAPABILITIES.HR_LABOR_RATES_V1,
  ],
  consumes: [CAPABILITIES.FINANCIAL_COST_CENTERS, CAPABILITIES.INVENTORY_CUSTODY_V1],
  events: {
    publishes: [EVENT_TYPES.HR_EMPLOYEE_CREATED_V1, EVENT_TYPES.HR_PAYROLL_APPROVED_V1],
    subscribes: [
      EVENT_TYPES.FINANCE_PAYMENT_COMPLETED_V1,
      EVENT_TYPES.FINANCE_PAYMENT_REVERSED_V1,
    ],
  },
  permissions: [...HumanResourcesPermissions],
  navigation: [
    {
      id: 'hr-root',
      label: 'Recursos Humanos',
      path: '/hr/employees',
      icon: 'Users',
      requiredPermission: 'hr.employees.read',
      order: 20,
      children: [
        { id: 'hr-employees', label: 'Colaboradores', path: '/hr/employees', requiredPermission: 'hr.employees.read' },
        { id: 'hr-teams', label: 'Equipes & Organograma', path: '/hr/teams', requiredPermission: 'hr.employees.read' },
        { id: 'hr-schedules', label: 'Escalas & Banco de Horas', path: '/hr/schedules', requiredPermission: 'hr.attendance.read' },
        { id: 'hr-qualifications', label: 'Qualificações & NRs', path: '/hr/qualifications', requiredPermission: 'hr.employees.read' },
        { id: 'hr-benefits', label: 'Benefícios & Taxas M.O.', path: '/hr/benefits', requiredPermission: 'hr.employees.read' },
        { id: 'hr-leaves', label: 'Férias e Afastamentos', path: '/hr/leaves', requiredPermission: 'hr.leaves.read' },
        { id: 'hr-payroll', label: 'Folha de Pagamento', path: '/hr/payroll', requiredPermission: 'hr.payroll.read' },
        { id: 'hr-portal', label: 'Portal do Colaborador', path: '/hr/portal', requiredPermission: 'hr.employees.read' },
      ],
    },
  ],
  widgets: [
    {
      id: 'hr-active-headcount',
      title: 'Colaboradores Ativos',
      description: 'Total de colaboradores ativos e em férias na empresa selecionada.',
      kind: 'kpi',
      defaultSize: 'sm',
      requiredPermission: 'hr.analytics.read',
      definition: 'Contagem de vínculos com status ACTIVE ou ON_LEAVE em hr.employees.',
    },
    {
      id: 'hr-monthly-payroll',
      title: 'Folha Mensal Consolidada',
      description: 'Custo líquido e encargos patronais da última folha calculada/aprovada.',
      kind: 'kpi',
      defaultSize: 'sm',
      requiredPermission: 'hr.payroll.read',
      definition: 'Soma de total_net + total_employer_charges da competência mais recente.',
    },
    {
      id: 'hr-department-distribution',
      title: 'Distribuição por Departamento',
      description: 'Headcount e massa salarial agrupados por departamento.',
      kind: 'chart',
      defaultSize: 'md',
      requiredPermission: 'hr.analytics.read',
      definition: 'Agrupamento de colaboradores ativos e salários base por departamento.',
    },
  ],
  migrations: [],
});

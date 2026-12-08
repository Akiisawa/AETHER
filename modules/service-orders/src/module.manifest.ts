import { CAPABILITIES, EVENT_TYPES } from '@aether/contracts';
import { validateModuleManifest, type ModuleManifest } from '@aether/module-sdk';
import { ServiceOrderPermissions } from './permissions/permissions.js';

export const ServiceOrdersManifest: ModuleManifest = validateModuleManifest({
  id: 'service-orders',
  name: 'Ordens de Serviço',
  description:
    'Gestão industrial de ordens de serviço: fabricação, montagem, manutenção, caldeiraria, planejamento com baseline, equipe e apontamentos, materiais e cautelas, RDO, qualidade/APR, medições contratuais e rentabilidade operacional.',
  category: 'operations',
  version: '1.0.0',
  coreCompatibility: '^1.0.0',
  dependencies: {
    required: ['core'],
    optional: ['human-resources', 'inventory', 'finance', 'dashboard'],
  },
  provides: [CAPABILITIES.SERVICE_ORDERS_SUMMARY_V1],
  consumes: [
    CAPABILITIES.EMPLOYEE_DIRECTORY,
    CAPABILITIES.HR_RESOURCE_ELIGIBILITY_V1,
    CAPABILITIES.HR_LABOR_RATES_V1,
    CAPABILITIES.INVENTORY_CATALOG_V1,
    CAPABILITIES.INVENTORY_AVAILABILITY_V1,
    CAPABILITIES.INVENTORY_REQUISITIONS_V1,
    CAPABILITIES.INVENTORY_CUSTODY_V1,
    CAPABILITIES.INVENTORY_COSTS_V1,
    CAPABILITIES.FINANCIAL_COST_CENTERS,
  ],
  events: {
    publishes: [
      EVENT_TYPES.OS_ORDER_TRANSITIONED_V1,
      EVENT_TYPES.OS_MEASUREMENT_APPROVED_V1,
      EVENT_TYPES.OS_TIME_APPROVED_V1,
    ],
    subscribes: [
      EVENT_TYPES.INVENTORY_MATERIAL_DELIVERED_V1,
      EVENT_TYPES.INVENTORY_MATERIAL_CONSUMED_V1,
      EVENT_TYPES.INVENTORY_MATERIAL_RETURNED_V1,
    ],
  },
  permissions: [...ServiceOrderPermissions],
  navigation: [
    {
      id: 'service-orders-root',
      label: 'Ordens de Serviço',
      path: '/service-orders/dashboard',
      icon: 'Wrench',
      requiredPermission: 'os.orders.read',
      order: 20,
      children: [
        { id: 'os-dashboard', label: 'Painel Operacional', path: '/service-orders/dashboard', requiredPermission: 'os.orders.read' },
        { id: 'os-list', label: 'Lista de OS', path: '/service-orders/list', requiredPermission: 'os.orders.read' },
        { id: 'os-kanban', label: 'Quadro Kanban', path: '/service-orders/kanban', requiredPermission: 'os.orders.read' },
        { id: 'os-calendar', label: 'Calendário & Prazos', path: '/service-orders/calendar', requiredPermission: 'os.orders.read' },
      ],
    },
  ],
  widgets: [
    {
      id: 'os-active-orders',
      title: 'OS em Execução / Abertas',
      description: 'Ordens de serviço em andamento operacional na empresa.',
      kind: 'kpi',
      defaultSize: 'sm',
      requiredPermission: 'os.orders.read',
      definition: 'Contagem de OS com status ativo (excluindo CLOSED e CANCELLED).',
    },
    {
      id: 'os-overdue-orders',
      title: 'OS em Atraso',
      description: 'Ordens de serviço ativas com prazo de entrega vencido.',
      kind: 'kpi',
      defaultSize: 'sm',
      requiredPermission: 'os.orders.read',
      definition: 'Contagem de OS não concluídas com due_date < CURRENT_DATE.',
    },
    {
      id: 'os-operational-margin',
      title: 'Margem Operacional OS',
      description: 'Resultado consolidado (Receita Medida Aprovada − Custo Apropriado) sobre as OS.',
      kind: 'kpi',
      defaultSize: 'sm',
      requiredPermission: 'os.costs.read',
      definition: 'Diferença entre medições aprovadas e apropriações únicas em service_orders.cost_entries.',
    },
    {
      id: 'os-status-distribution',
      title: 'Distribuição de OS por Etapa',
      description: 'Volume de ordens por etapa do fluxo industrial.',
      kind: 'chart',
      defaultSize: 'md',
      requiredPermission: 'os.orders.read',
      definition: 'Agrupamento de service_orders.service_orders por status.',
    },
  ],
  migrations: [],
});

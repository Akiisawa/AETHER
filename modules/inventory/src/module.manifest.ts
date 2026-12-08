import { CAPABILITIES, EVENT_TYPES } from '@aether/contracts';
import { validateModuleManifest, type ModuleManifest } from '@aether/module-sdk';
import { InventoryPermissions } from './permissions/permissions.js';

export const InventoryManifest: ModuleManifest = validateModuleManifest({
  id: 'inventory',
  name: 'Almoxarifado',
  description:
    'Gestão industrial de materiais, múltiplos almoxarifados, livro imutável, custo médio ponderado móvel, requisições, reservas, lotes, séries, retalhos, cautelas de ferramentas, EPIs e inventário cego.',
  category: 'operations',
  version: '1.0.0',
  coreCompatibility: '^1.0.0',
  dependencies: {
    required: ['core'],
    optional: ['human-resources', 'finance', 'dashboard', 'service-orders'],
  },
  provides: [
    CAPABILITIES.INVENTORY_CATALOG_V1,
    CAPABILITIES.INVENTORY_AVAILABILITY_V1,
    CAPABILITIES.INVENTORY_REQUISITIONS_V1,
    CAPABILITIES.INVENTORY_FULFILLMENT_V1,
    CAPABILITIES.INVENTORY_CUSTODY_V1,
    CAPABILITIES.INVENTORY_TRACE_V1,
    CAPABILITIES.INVENTORY_COSTS_V1,
  ],
  consumes: [CAPABILITIES.EMPLOYEE_DIRECTORY, CAPABILITIES.FINANCIAL_COST_CENTERS],
  events: {
    publishes: [
      EVENT_TYPES.INVENTORY_MATERIAL_DELIVERED_V1,
      EVENT_TYPES.INVENTORY_MATERIAL_CONSUMED_V1,
      EVENT_TYPES.INVENTORY_MATERIAL_RETURNED_V1,
      EVENT_TYPES.INVENTORY_CUSTODY_CHANGED_V1,
      EVENT_TYPES.INVENTORY_PPE_ISSUED_V1,
    ],
    subscribes: [],
  },
  permissions: [...InventoryPermissions],
  navigation: [
    {
      id: 'inventory-root',
      label: 'Almoxarifado',
      path: '/inventory/dashboard',
      icon: 'Package',
      requiredPermission: 'inventory.balances.read',
      order: 25,
      children: [
        { id: 'inv-dashboard', label: 'Painel do Almoxarifado', path: '/inventory/dashboard', requiredPermission: 'inventory.reports.read' },
        { id: 'inv-materials', label: 'Materiais & Catálogo', path: '/inventory/materials', requiredPermission: 'inventory.catalog.read' },
        { id: 'inv-warehouses', label: 'Almoxarifados & Locais', path: '/inventory/warehouses', requiredPermission: 'inventory.balances.read' },
        { id: 'inv-balances', label: 'Saldos & Rastreabilidade', path: '/inventory/balances', requiredPermission: 'inventory.balances.read' },
        { id: 'inv-receipts', label: 'Recebimentos & Qualidade', path: '/inventory/receipts', requiredPermission: 'inventory.receipts.manage' },
        { id: 'inv-requisitions', label: 'Requisições & Reservas', path: '/inventory/requisitions', requiredPermission: 'inventory.requisitions.read' },
        { id: 'inv-movements', label: 'Livro & Transferências', path: '/inventory/movements', requiredPermission: 'inventory.balances.read' },
        { id: 'inv-custody', label: 'Ferramentas, Cautelas & EPIs', path: '/inventory/custody', requiredPermission: 'inventory.custody.read' },
        { id: 'inv-counts', label: 'Inventários & Relatórios', path: '/inventory/counts', requiredPermission: 'inventory.reports.read' },
      ],
    },
  ],
  widgets: [
    {
      id: 'inv-stock-value',
      title: 'Valor em Estoque Próprio',
      description: 'Valor patrimonial consolidado em custo médio ponderado móvel.',
      kind: 'kpi',
      defaultSize: 'sm',
      requiredPermission: 'inventory.costs.read',
      definition: 'Soma de total_value em inventory.valuation_pools para titularidade própria.',
    },
    {
      id: 'inv-critical-items',
      title: 'Itens Críticos / Reposição',
      description: 'Materiais abaixo do estoque mínimo ou de segurança.',
      kind: 'kpi',
      defaultSize: 'sm',
      requiredPermission: 'inventory.reports.read',
      definition: 'Contagem de materiais ativos com saldo disponível inferior ao estoque mínimo/segurança.',
    },
    {
      id: 'inv-open-custodies',
      title: 'Ferramentas em Cautela',
      description: 'Ferramentas retornáveis atualmente sob responsabilidade em campo.',
      kind: 'kpi',
      defaultSize: 'sm',
      requiredPermission: 'inventory.custody.read',
      definition: 'Contagem de itens de cautela com status OPEN em inventory.custody_items.',
    },
    {
      id: 'inv-warehouse-distribution',
      title: 'Saldo por Almoxarifado',
      description: 'Distribuição de posições ativas e valorização por almoxarifado.',
      kind: 'chart',
      defaultSize: 'md',
      requiredPermission: 'inventory.balances.read',
      definition: 'Agrupamento de itens ativos e quantidade física por almoxarifado.',
    },
  ],
  migrations: [],
});

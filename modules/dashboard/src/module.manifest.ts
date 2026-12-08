import { validateModuleManifest, type ModuleManifest } from '@aether/module-sdk';
import { DashboardPermissions } from './permissions/permissions.js';

export const DashboardManifest: ModuleManifest = validateModuleManifest({
  id: 'dashboard',
  name: 'Dashboard Executivo',
  description: 'Visão executiva modular com indicadores personalizáveis, metas, alertas e drill-down por módulo ativo.',
  category: 'core-analytics',
  version: '1.0.0',
  coreCompatibility: '^1.0.0',
  dependencies: {
    required: ['core'],
    optional: ['human-resources', 'finance'],
  },
  provides: ['executive-dashboard', 'widget-host'],
  consumes: [],
  events: {
    publishes: [],
    subscribes: [],
  },
  permissions: [...DashboardPermissions],
  navigation: [
    {
      id: 'dashboard-main',
      label: 'Dashboard',
      path: '/',
      icon: 'LayoutDashboard',
      requiredPermission: 'dashboard.executive.read',
      order: 10,
      children: [],
    },
  ],
  widgets: [
    {
      id: 'core-platform-health',
      title: 'Saúde da Plataforma AETHER',
      description: 'Módulos habilitados, filas Outbox e conformidade de licença.',
      kind: 'kpi',
      defaultSize: 'sm',
      requiredPermission: 'dashboard.executive.read',
      definition: 'Contagem de módulos ativos e status operacional do tenant no AETHER Core.',
    },
  ],
  migrations: [],
});

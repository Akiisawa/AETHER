# Especificação Funcional do Módulo: Dashboard Executivo (`dashboard`)

1. **Objetivos:** Fornecer visão executiva unificada, personalizável e orientada a permissões, agregando indicadores de leitura otimizados registrados dinamicamente pelos módulos ativos da empresa.
2. **Personas:** CEO / Diretoria Executiva, CFO, Gestor de RH, Gerente Operacional, Administrador do Tenant.
3. **Entidades:** `DashboardLayout` (`core.dashboard_layouts`), `WidgetDefinition` (registro em memória via Module Engine), `ExecutiveIndicatorProjection` (modelo de leitura).
4. **Relacionamentos:** Um usuário possui layouts por empresa; cada widget é vinculado a `sourceModule` e `requiredPermission`.
5. **Regras de Negócio:**
   - Jamais exibir widgets ou indicadores de módulos desabilitados no tenant ou sem permissão RBAC do usuário.
   - Iniciar e operar normalmente mesmo com zero outros módulos comerciais habilitados (exibindo saúde operacional do Core e atividade recente).
   - Todo indicador exibe obrigatoriamente: origem (`sourceModule`), fórmula de cálculo (`definition`), período de referência (`period`) e timestamp de atualização (`updatedAt`).
6. **Estados Possíveis:** Layout `DEFAULT` | `CUSTOMIZED`; Widget `VISIBLE` | `HIDDEN`.
7. **Transições Permitidas:** `DEFAULT → CUSTOMIZED` (ao reorganizar/ocultar/salvar), `CUSTOMIZED → DEFAULT` (reset).
8. **Casos de Uso:** Consultar projeção executiva por período (`1m`, `3m`, `6m`, `12m`), listar catálogo de widgets autorizados, salvar ordem/visibilidade de widgets, exportar resumo CSV.
9. **Permissões:** `dashboard.executive.read`, `dashboard.layout.manage`, `dashboard.export.execute`.
10. **Validações:** Zod para período válido, IDs de widgets existentes no registro do tenant, limite de 24 widgets por painel.
11. **Eventos:** Consome opcionalmente atualizações de indicadores; não bloqueia nenhum produtor.
12. **Contratos:** Fornece `executive-dashboard` e `widget-host`; consome `WidgetProviderContract` dos módulos habilitados.
13. **APIs:** `GET /api/v1/dashboard/widgets`, `GET /api/v1/dashboard/executive`, `GET /api/v1/dashboard/layout`, `PUT /api/v1/dashboard/layout`.
14. **Interfaces:** Visão Executiva Obsidian com KPIs tabulares + tooltips de linhagem, seletor de período, gráficos ECharts (Receita x Despesa, Fluxo de Caixa, Evolução de Headcount, Distribuição de Custos), alertas operacionais, atividades recentes e drawer de personalização de widgets.
15. **Indicadores:** Composição dinâmica conforme módulos habilitados (Receita, Despesas, Resultado Operacional, Fluxo de Caixa, Contas a Pagar/Receber, Colaboradores Ativos, Custo de Folha, Turnover, Férias Pendentes, Saúde dos Módulos).
16. **Relatórios:** Exportação de resumo executivo (CSV/JSON) respeitando escopo de empresa e permissões.
17. **Integrações Opcionais:** `human-resources`, `finance` e qualquer módulo futuro via registro declarativo no `module.manifest.ts`.
18. **Dependências Obrigatórias:** `core`.
19. **Tratamento de Erros:** Falha isolada na consulta de um provedor de widget degrada apenas aquele card (exibindo erro isolado) sem derrubar o Dashboard.
20. **Testes Automatizados:** Visibilidade por módulo ativo, filtragem por permissão RBAC, persistência de layout, operação isolada sem RH/Financeiro.
21. **Auditoria:** Registra alterações de layout compartilhado e exportações executivas.
22. **Critérios de Aceitação:** Dashboard opera vazio/Core-only, exibe somente widgets do RH no Cenário A, incorpora automaticamente widgets financeiros no Cenário B e remove-os imediatamente no Cenário C.

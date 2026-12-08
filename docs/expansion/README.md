# Expansão operacional do AETHER

**Posição em 8 de dezembro de 2026.** Auditoria e especificação para RH, Almoxarifado e Ordens de Serviço em engenharia industrial. Baseline `b6d6da5`. Os documentos antigos de arquitetura e os ADRs continuam como referência da versão existente. Neste conjunto, a auditoria descreve o observado, as especificações descrevem requisitos futuros e a tabela de decisões identifica as escolhas em aberto.

## Índice e leitura por tarefa

| Para trabalhar em | Ler primeiro | Consultar conforme a alteração |
|---|---|---|
| Avaliar estado e priorizar | [Auditoria](CURRENT_STATE_AUDIT.md), [matriz de lacunas](GAP_ANALYSIS.md) | [Mapa de domínios e combinações](DOMAIN_MAP.md), [roadmap incremental](IMPLEMENTATION_ROADMAP.md) |
| Integrar ou habilitar módulos | [Propriedade dos dados](DATA_OWNERSHIP.md), [contratos públicos e corte histórico](INTEGRATION_CONTRACTS.md) | [Catálogo de eventos](EVENT_CATALOG.md), [segurança](SECURITY_MATRIX.md) |
| Projetar banco ou migração | [Convenções e evolução do banco](DATABASE_EVOLUTION.md) | Dicionário do módulo abaixo, migrações SQL existentes e [testes](TEST_PLAN.md) |
| Implementar interface, painel ou relatório | [UX, terminal e personas](UX_SPECIFICATION.md), [indicadores](INDICATORS.md) | [Matriz de permissões](SECURITY_MATRIX.md), manifesto e provedor do módulo |
| Homologar uma entrega | [Plano e matriz de testes](TEST_PLAN.md), critérios do módulo | [Roadmap e dependências](IMPLEMENTATION_ROADMAP.md) |
| Começar nova sessão de desenvolvimento | [Prompt mestre de implementação](MASTER_IMPLEMENTATION_PROMPT.md) | Apenas a tarefa autorizada, fontes correspondentes e decisão aplicável |

| Módulo | Estado existente | Requisitos e dados | Operação e aceite |
|---|---|---|---|
| Recursos Humanos | [Diagnóstico do RH e da folha](../modules/human-resources/CURRENT_STATE.md) | [Especificação](../modules/human-resources/FUNCTIONAL_SPECIFICATION.md) · [Modelo](../modules/human-resources/DATA_MODEL.md) | [Fluxos](../modules/human-resources/WORKFLOWS.md) · [Aceite](../modules/human-resources/ACCEPTANCE_CRITERIA.md) |
| Almoxarifado | Previsto no mapa anterior como inventory | [Especificação](../modules/warehouse/FUNCTIONAL_SPECIFICATION.md) · [Modelo](../modules/warehouse/DATA_MODEL.md) | [Fluxos](../modules/warehouse/WORKFLOWS.md) · [Aceite](../modules/warehouse/ACCEPTANCE_CRITERIA.md) |
| Ordens de Serviço | Sem módulo industrial registrado | [Especificação](../modules/service-orders/FUNCTIONAL_SPECIFICATION.md) · [Modelo](../modules/service-orders/DATA_MODEL.md) | [Fluxos e máquina de estados](../modules/service-orders/WORKFLOWS.md) · [Aceite](../modules/service-orders/ACCEPTANCE_CRITERIA.md) |

Referenciais existentes: [arquitetura](../02-architecture-and-c4.md), [DER](../03-data-model-erd.md), [mapa anterior](../04-domain-map-and-dependencies.md), [contratos anteriores](../05-event-contracts-and-integration.md), [ADR de identidade](../adr/ADR-006-person-user-employee-decoupling.md), [ADR de integração histórica](../adr/ADR-007-controlled-historical-integration.md) e [ADR de drivers](../adr/ADR-008-dual-postgres-driver-pglite.md).

## Decisões para aprovação

| Decisão pendente | Proposta a avaliar | Responsável sugerido e momento |
|---|---|---|
| D01 Identidade comercial/técnica | Almoxarifado com ID `inventory` retomando o roadmap anterior, OS com ID `service-orders`. Confirmar SKU/licenças, nomenclatura, versão mínima e política de expiração, carência e usuários | DOT/produto antes de publicar manifestos ou contratos |
| D02 Segregação e retenção | Modelo de concessões por empresa/filial/objeto, alçadas e separação de funções, incluindo saúde, custos, download, exportação, suporte e registros de acesso | Segurança, RH, SST e encarregado de dados antes do piloto |
| D03 Jornada e folha | Primeira versão importa ponto. Aprovar convenções, rubricas por vigência, base de extras/tributos, arredondamentos, composição de obrigações e correção do legado | DP e contabilidade antes de cálculo produtivo. Avaliação especializada separada para projeto de REP |
| D04 Valoração | Média móvel própria por empresa/material/titularidade, precisão de quantidades/taxas, método de rateio, restos e fechamento, tratamento fiscal e do material de cliente | Controladoria e almoxarife responsável antes da valorização |
| D05 Fluxos industriais | Origem da medição técnica na OS, critérios de aceite, assinatura do cliente, dispensas possíveis, reserva parcial, corte de inventário, autoridade para estorno e custódia | Engenharia, operação, Qualidade, SST e comercial antes dos respectivos fluxos |
| D06 Apropriação/resultado | Taxa padrão ou apurada por componente, bases de indiretos, resultado operacional por medição, habilitação de reembolso/título e política de fechamento com custo pendente | Controladoria/Financeiro antes de integração financeira |
| D07 Transição histórica | Corte por empresa, identificação de materiais/pessoas, tratamento de OS abertas, termos iniciais e reconciliação de registros encerrados | Donos de dados e cliente piloto antes da ativação |
| D08 Homologação e piloto | Ambiente PG alvo, volume esperado, metas de latência e recuperação, período do piloto, responsáveis por assinatura e evidência | Infraestrutura e operação antes de liberação ao cliente |

## Registro de progresso

| Data e base | Entrega / verificação | Estado da próxima etapa |
|---|---|---|
| 08/12/2026 · b6d6da5 | Auditoria do repositório, especificações, contratos, critérios e roadmap documentados. 21 testes existentes passaram e typecheck sem emissão passou nos 18 workspaces | Implementação aguarda aprovação. Primeiro incremento proposto é 1.1, com homologação em servidor PostgreSQL separado |
| 08/12/2026 · pós-b6d6da5 (working tree) | Endurecimento P0 completo das frentes autorizadas (tarefas 1.2, 1.4, 1.5, 1.6, 1.7 + licença em uso/quotas de 1.3 + advisory lock de 1.1) com migração aditiva `0004_p0_hardening.sql`, build e typecheck limpos nos 18 workspaces, `pnpm db:migrate` e `pnpm db:seed` verificados sobre base PGlite existente e **29/29 testes passando** (6 suítes: 21 baseline + 8 novos testes de regressão P0). **Exceção registrada pelo solicitante:** demo mode e credenciais fixas (parte de 1.3) mantidos ativos intencionalmente na fase de testes, com ativação individual opcional (`POST /api/v1/auth/activate`) já preparada. | **Não pronto para produção:** pendente homologação em servidor PostgreSQL 16 real (D08), homologação formal de tabelas de folha pelo DP/Contabilidade (D03), revisão de alçadas/segregação (D02) e desativação de demo mode/credenciais fixas antes de produção. |
| 08/12/2026 · pós-b6d6da5 (Expansão Industrial) | Implementação vertical completa dos módulos industriais autorizados pela DOT: **Almoxarifado (`inventory`, `0005_inventory_module.sql`)**, **Ordens de Serviço (`service-orders`, `0006_service_orders_module.sql`)** e **Expansão Industrial de RH (`human-resources`, `0007_hr_industrial_expansion.sql`)**, com APIs REST, Outbox/Inbox idempotentes, contratos públicos versionados, 19 novas telas Obsidian PT-BR em `@aether/web`, seeds industriais idempotentes (`pnpm db:seed`) e **39/39 testes passando** (10 suítes) + typecheck limpo nos 20 pacotes do monorepo. | **Ainda pendente antes de produção:** homologação em servidor PostgreSQL 16 real com testes de carga/concorrência multi-conexão (D08), homologação formal de regras de folha e taxas de M.O. (D03/D06), homologação contábil do custo médio ponderado móvel (D04) e desativação de demo mode/credenciais fixas. |

Para uma nova entrada registrar data, SHA, tarefa do roadmap, decisão e aprovador, comandos/ambiente, resultados reproduzíveis, desvios e pendências específicas. Uma proposta em documento ou um manifesto instalado não altera o estado de conclusão da funcionalidade.

**AETHER — Desenvolvido por DOT.**

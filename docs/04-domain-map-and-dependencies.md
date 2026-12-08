# 04. Mapa de Domínios e Matriz de Dependências

## Mapa de Domínios (Bounded Contexts)

| Domínio | Tipo | Responsabilidade Exclusiva | Fase |
|---|---|---|---|
| `core` | Kernel Compartilhado | Estrutura organizacional, pessoas, configurações, numeração, flags, arquivos, Module Engine | Fase 1 |
| `identity` | Suporte / Segurança | Autenticação, MFA, sessões, RBAC contextual, histórico de acessos | Fase 1 |
| `audit` | Suporte / Compliance | Trilha imutável de operações com correlação e diffs | Fase 1 |
| `integration` | Suporte / Mensageria | Outbox transacional, inbox idempotente, DLQ, reconciliação histórica | Fase 1 |
| `licensing` | Comercial DOT | Planos, contratos, licenças Ed25519, instalações, acesso de suporte auditado | Fase 7 (Base na Fase 1) |
| `dashboard` | Módulo Funcional | Visão executiva dinâmica alimentada por widgets registrados pelos módulos ativos | Fase 2 |
| `human-resources` | Módulo Funcional | Colaboradores, contratos, jornadas, férias/licenças, folha de pagamento, provisões | Fase 3 |
| `finance` | Módulo Funcional | Contas a pagar/receber, contas bancárias, rateios, fluxo de caixa, DRE gerencial | Fase 3 |
| `commercial` | Módulo Funcional | Orçamentos, propostas, tabelas de preço, pedidos de venda, comissões | Fase 4 |
| `crm` | Módulo Funcional | Leads, pipeline, oportunidades, atividades, funil comercial | Fase 4 |
| `procurement` | Módulo Funcional | Requisições, cotações, mapa comparativo, ordens de compra, recebimento | Fase 4 |
| `inventory` | Módulo Funcional | Produtos, almoxarifados, lotes/séries, reservas, custo médio, curva ABC | Fase 4 |
| `billing` | Módulo Funcional | Faturamento parcial/recorrente, medições contratuais, cronogramas | Fase 4 |
| `engineering` | Módulo Funcional | Projetos técnicos, revisões, BOM técnica, ordens de fabricação | Fase 5 |
| `pcp` | Módulo Funcional | Roteiros, MRP, ordens de produção, apontamentos, OEE | Fase 5 |
| `projects` | Módulo Funcional | Projetos, tarefas, dependências, Gantt/Kanban, horas | Fase 5 |
| `maintenance` | Módulo Funcional | Ativos, manutenção preventiva/corretiva/preditiva, MTBF/MTTR | Fase 5 |
| `logistics` | Módulo Funcional | Expedição, separação, rotas, fretes, rastreamento | Fase 5 |
| `quality` | Módulo Funcional | Inspeções, RNCs, planos de ação, auditorias internas | Fase 5 |
| `fiscal` | Módulo Funcional | Adaptadores NF-e/NFS-e/NFC-e/CT-e, CFOP/NCM/CST, certificados A1/A3 | Fase 6 |
| `accounting` | Módulo Funcional | Plano de contas, partidas dobradas, diário, razão, balancete, DRE contábil | Fase 6 |
| `documents` | Módulo Funcional | GED, versionamento, validades, assinatura eletrônica | Fase 6 |
| `business-intelligence` | Módulo Funcional | Análise multidimensional, séries históricas, projeções sobre modelos de leitura | Fase 6 |
| `workflow` | Módulo Funcional | Motor de aprovações hierárquicas/por valor, SLAs, automação cross-module | Fase 6 |

---

## Matriz de Dependências entre Módulos

> **Regra de Ouro:** Somente declare em `dependencies.required` aquilo sem o qual o módulo é tecnicamente impossível de operar. Todas as colaborações comerciais devem ser `dependencies.optional`.

| Módulo | Dependências Obrigatórias | Dependências Opcionais | Capacidades Fornecidas (`provides`) | Capacidades Consumidas (`consumes`) |
|---|---|---|---|---|
| `dashboard` | `core` | *(descobre dinamicamente todos os ativos)* | `executive-dashboard`, `widget-host` | *(qualquer widget registrado)* |
| `human-resources` | `core` | `finance`, `dashboard`, `documents`, `workflow` | `employee-directory`, `payroll-management`, `leave-management`, `hr-historical-export` | `financial-cost-centers`, `dashboard-widgets` |
| `finance` | `core` | `human-resources`, `commercial`, `procurement`, `billing`, `dashboard`, `accounting` | `accounts-payable`, `accounts-receivable`, `cash-flow`, `managerial-dre`, `financial-cost-centers` | `hr-historical-export`, `dashboard-widgets` |
| `commercial` | `core` | `crm`, `inventory`, `finance`, `billing` | `sales-orders`, `pricing-tables` | `stock-availability`, `financial-receivables` |
| `procurement` | `core` | `inventory`, `finance`, `pcp`, `workflow` | `purchase-orders`, `supplier-quotations` | `budget-check`, `inventory-receipt` |
| `inventory` | `core` | `procurement`, `commercial`, `pcp`, `maintenance` | `stock-availability`, `stock-movements`, `traceability` | — |
| `billing` | `core` | `commercial`, `finance`, `fiscal` | `commercial-invoicing` | `sales-orders`, `fiscal-emission` |
| `fiscal` | `core` | `billing`, `accounting`, `documents` | `fiscal-emission`, `tax-calculation` | `document-storage` |
| `business-intelligence` | `core` | *(todos os módulos de origem autorizados)* | `bi-datasets`, `scheduled-reports` | `read-projections` |

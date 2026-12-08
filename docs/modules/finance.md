# Especificação Funcional do Módulo: Financeiro (`finance`)

1. **Objetivos:** Controlar tesouraria, contas a pagar, contas a receber, rateios por centro de custo, transferências bancárias, fluxo de caixa e DRE gerencial com rigor contábil, precisão decimal exata e rastreabilidade imutável.
2. **Personas:** CFO, Controller, Analista Financeiro, Tesoureiro, Aprovador Orçamentário.
3. **Entidades:** `BankAccount` (`finance.bank_accounts`), `FinancialCategory` (`finance.financial_categories`), `Payable` (`finance.payables`), `PayableAllocation` (`finance.payable_allocations`), `Receivable` (`finance.receivables`), `BankTransfer` (`finance.bank_transfers`), `LedgerEntry` (`finance.ledger_entries`).
4. **Relacionamentos:** Títulos vinculam-se a `FinancialCategory`, `BankAccount` e opcionalmente rateiam valores em `PayableAllocation` por `core.cost_centers`; toda movimentação efetiva gera `LedgerEntry` imutável atualizando saldo em transação.
5. **Regras de Negócio:**
   - Todos os cálculos utilizam `DECIMAL(19,4)` e `Money` BigInt — zero ponto flutuante.
   - A soma dos rateios (`PayableAllocation`) deve igualar exatamente 100% do valor do título.
   - Títulos pagos jamais são apagados: estornos exigem justificativa obrigatória, mudam o status para `REVERSED` e gravam um lançamento compensatório (`REVERSAL`) restaurando o saldo bancário.
   - Pagamento acima de alçada exige aprovação prévia (`PENDING_APPROVAL → APPROVED → PAID`).
   - Ao consumir `hr.payroll.approved.v1`, cria obrigação de pagamento vinculada por `external_reference = hr:payroll:<id>` de forma idempotente; ao liquidar o título, publica `finance.payment.completed.v1`.
   - Jamais cria lançamentos retroativos automáticos ao ser habilitado; utiliza o fluxo explícito de Integração Histórica Controlada.
6. **Estados Possíveis:**
   - Contas a Pagar: `OPEN`, `PENDING_APPROVAL`, `APPROVED`, `PAID`, `CANCELLED`, `REVERSED`
   - Contas a Receber: `OPEN`, `PARTIALLY_PAID`, `PAID`, `OVERDUE`, `CANCELLED`
7. **Transições Permitidas:**
   - Pagar: `OPEN → PENDING_APPROVAL | APPROVED | CANCELLED`, `PENDING_APPROVAL → APPROVED | CANCELLED`, `APPROVED → PAID | CANCELLED`, `PAID → REVERSED`
   - Receber: `OPEN | OVERDUE → PARTIALLY_PAID | PAID | CANCELLED`, `PARTIALLY_PAID → PAID`
8. **Casos de Uso:** Cadastrar conta bancária e categoria, lançar/aprovar/pagar/estornar conta a pagar, lançar/baixar conta a receber, transferir entre contas, consultar fluxo de caixa e DRE gerencial, executar pré-visualização e efetivação da Integração Histórica do RH.
9. **Permissões:** `finance.payables.read`, `finance.payables.create`, `finance.payables.approve`, `finance.payables.pay`, `finance.payables.reverse`, `finance.receivables.read`, `finance.receivables.create`, `finance.receivables.receive`, `finance.accounts.manage`, `finance.reports.read`, `finance.integrations.manage`.
10. **Validações:** Valor positivo decimal, rateio exato, conta origem ≠ destino em transferências, justificativa obrigatória em estornos (`min 10 chars`), unicidade de `(tenant_id, external_reference)` para idempotência.
11. **Eventos:** Publica `finance.payable.approved.v1` e `finance.payment.completed.v1`; consome opcionalmente `hr.payroll.approved.v1`.
12. **Contratos:** Fornece `accounts-payable`, `accounts-receivable`, `cash-flow`, `managerial-dre`, `financial-cost-centers`; consome opcionalmente `hr-historical-export`.
13. **APIs:** `/api/v1/finance/bank-accounts`, `/categories`, `/payables`, `/receivables`, `/transfers`, `/cash-flow`, `/dre`, `/integrations/hr/*`.
14. **Interfaces:** Contas a Pagar (filtros, aprovação, baixa, estorno auditado com justificativa), Contas a Receber, Contas Bancárias & Transferências, Fluxo de Caixa e DRE Gerencial (gráficos ECharts), Assistente em 4 Etapas de Integração Histórica do RH.
15. **Indicadores:** Receita Realizada, Despesas Realizadas, Resultado Operacional, Saldo Consolidado em Caixa, Contas a Pagar Vencendo, Inadimplência.
16. **Relatórios:** DRE Gerencial comparativa por categoria/centro de custo, Fluxo de Caixa mensal, exportação CSV.
17. **Integrações Opcionais:** `human-resources`, `dashboard`, futuro `commercial`, `procurement`, `billing`, `accounting`.
18. **Dependências Obrigatórias:** `core`.
19. **Tratamento de Erros:** Bloqueio explícito de saldo inválido, transição não permitida (`422`), duplicidade de referência externa (`409`).
20. **Testes Automatizados:** Precisão decimal e rateios, máquina de estados e estorno compensatório, consumo idempotente de `hr.payroll.approved.v1`, Assistente Histórico (Cenário B), preservação na desativação (Cenário C), DLQ (Cenário F).
21. **Auditoria:** Todas as criações, aprovações, pagamentos, estornos (com justificativa), transferências e lotes de integração histórica gravados em `audit.audit_logs`.
22. **Critérios de Aceitação:** Passar integralmente nos Cenários B, C, F, G e J.

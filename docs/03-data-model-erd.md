# 03. Engenharia de Dados e Diagrama Entidade-Relacionamento (DER)

## Separação por Schemas no PostgreSQL

| Schema | Propriedade | Principais Entidades |
|---|---|---|
| `core` | AETHER Core | `tenants`, `business_groups`, `companies`, `branches`, `operational_units`, `departments`, `cost_centers`, `people`, `tenant_modules`, `module_versions`, `document_sequences`, `feature_flags`, `settings`, `custom_field_definitions`, `custom_field_values`, `notifications`, `stored_files`, `import_jobs`, `dashboard_layouts` |
| `identity` | Autenticação & RBAC | `users`, `user_mfa`, `sessions`, `roles`, `permissions`, `role_permissions`, `user_role_assignments`, `access_history`, `dot_operators` |
| `audit` | Auditoria Imutável | `audit_logs` (protegida por trigger SQL contra `UPDATE`/`DELETE`) |
| `integration` | Event Bus & Reconciliação | `outbox_events`, `processed_events`, `dead_letter_events`, `historical_reconciliations`, `webhooks` |
| `licensing` | Comercialização DOT | `plans`, `contracts`, `licenses`, `installations`, `support_access_grants` |
| `hr` | Módulo Recursos Humanos | `positions`, `employees`, `employment_contracts`, `attendance_records`, `leave_requests`, `payroll_runs`, `payroll_items` |
| `finance` | Módulo Financeiro | `bank_accounts`, `financial_categories`, `payables`, `payable_allocations`, `receivables`, `bank_transfers`, `ledger_entries` |

---

## Diagrama Entidade-Relacionamento (Core, Identity, HR & Finance)

```mermaid
erDiagram
    TENANTS ||--o{ BUSINESS_GROUPS : owns
    TENANTS ||--o{ COMPANIES : owns
    BUSINESS_GROUPS ||--o{ COMPANIES : groups
    COMPANIES ||--o{ BRANCHES : has
    COMPANIES ||--o{ DEPARTMENTS : has
    COMPANIES ||--o{ COST_CENTERS : has
    TENANTS ||--o{ PEOPLE : registers
    TENANTS ||--o{ TENANT_MODULES : enables

    TENANTS ||--o{ USERS : isolates
    PEOPLE |o--o| USERS : optional_link
    USERS ||--o{ SESSIONS : holds
    USERS ||--o{ USER_ROLE_ASSIGNMENTS : assigned
    ROLES ||--o{ USER_ROLE_ASSIGNMENTS : grants
    ROLES ||--o{ ROLE_PERMISSIONS : contains
    PERMISSIONS ||--o{ ROLE_PERMISSIONS : referenced

    PEOPLE ||--o{ EMPLOYEES : assumes_hr_role
    POSITIONS ||--o{ EMPLOYEES : classifies
    EMPLOYEES ||--o{ EMPLOYMENT_CONTRACTS : signs
    EMPLOYEES ||--o{ LEAVE_REQUESTS : requests
    EMPLOYEES ||--o{ ATTENDANCE_RECORDS : logs
    PAYROLL_RUNS ||--o{ PAYROLL_ITEMS : details
    EMPLOYEES ||--o{ PAYROLL_ITEMS : paid_in

    BANK_ACCOUNTS ||--o{ PAYABLES : settles
    FINANCIAL_CATEGORIES ||--o{ PAYABLES : categorizes
    PAYABLES ||--o{ PAYABLE_ALLOCATIONS : splits_cost_center
    BANK_ACCOUNTS ||--o{ RECEIVABLES : receives
    FINANCIAL_CATEGORIES ||--o{ RECEIVABLES : categorizes
    BANK_ACCOUNTS ||--o{ LEDGER_ENTRIES : tracks
```

---

## Padrões de Integridade e Segurança de Dados

1. **Chaves Primárias UUIDv7:** Geração monotônica ordenável por timestamp, reduzindo fragmentação de índices B-Tree e impedindo enumeração sequencial.
2. **Precisão Monetária:** Todas as colunas monetárias utilizam `DECIMAL(19, 4)`. Nenhuma coluna ou cálculo financeiro utiliza `REAL`, `DOUBLE PRECISION` ou `FLOAT`.
3. **Fuso Horário:** Todas as colunas temporais utilizam `TIMESTAMPTZ` armazenadas em UTC, com conversão na camada de apresentação conforme fuso horário da empresa/usuário.
4. **Row-Level Security (RLS):** Tabelas multi-tenant habilitam `ENABLE ROW LEVEL SECURITY` e `FORCE ROW LEVEL SECURITY`, filtrando por `tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid`.
5. **Imutabilidade Contábil/Financeira e de Auditoria:**
   - `audit.audit_logs` bloqueia `UPDATE`/`DELETE` via trigger `audit.prevent_audit_mutation()`.
   - Títulos financeiros liquidados jamais são excluídos; ajustes ocorrem por `CANCELLED` ou `REVERSED` com novo lançamento compensatório.
6. **Estratégia Expand-and-Contract:** Migrações de módulos são exclusivamente aditivas na fase *expand*, preservando retrocompatibilidade entre versões durante atualizações.

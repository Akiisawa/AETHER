# 02. Arquitetura e Diagramas C4

## Estilo Arquitetural

**Monólito Modular Orientado a Eventos**, combinando pragmaticamente **DDD**, **Clean Architecture**, **Arquitetura Hexagonal (Ports & Adapters)** e **Transactional Outbox**.

---

## C4 — Nível 1: Contexto do Sistema

```mermaid
flowchart LR
    USER["Usuários Empresariais\n(Diretoria, RH, Financeiro, Gestores)"]
    ADMIN["Administradores do Cliente\n(AETHER Control Center)"]
    DOTOPS["Equipe Comercial e Suporte DOT\n(DOT Console)"]

    AETHER["Plataforma AETHER ERP\n(Core + Módulos + API + Worker + Web)"]
    EXT_BANK["Bancos / Extratos OFX-CSV\n(Opcional)"]
    EXT_GOV["SEFAZ / eSocial / Provedores Fiscais\n(Adaptadores Futuros)"]
    EXT_IDP["Provedores OIDC / SAML / AD\n(Integração Futura)"]

    USER -->|"HTTPS / Browser"| AETHER
    ADMIN -->|"HTTPS / Control Center"| AETHER
    DOTOPS -->|"HTTPS / DOT Console\n(Licenciamento & Suporte Auditado)"| AETHER
    AETHER -.->|"Importação / Integração"| EXT_BANK
    AETHER -.->|"Adaptadores Fiscais/Trabalhistas"| EXT_GOV
    AETHER -.->|"SSO / Identidade"| EXT_IDP
```

---

## C4 — Nível 2: Contêineres

```mermaid
flowchart TB
    subgraph Client["Navegador / Desktop"]
        WEB["apps/web\nReact 19 + TS + Tailwind + ECharts"]
        CONSOLE["apps/dot-console\nReact 19 + TS (Admin DOT)"]
    end

    subgraph Edge["Gateway"]
        NGINX["Nginx\nTLS 1.3 · Headers · Rate Limit · Routing"]
    end

    subgraph App["Runtime Aplicacional"]
        API["apps/api\nNestJS REST /api/v1 + OpenAPI\nGuards: Tenant · JWT · RBAC · ModuleActive"]
        WORKER["apps/worker\nOutbox Relay · BullMQ Consumers · Cron Jobs"]
    end

    subgraph Infra["Dados & Observabilidade"]
        PG[("PostgreSQL 16\nSchemas: core, identity, audit,\nintegration, licensing, hr, finance\n+ Row-Level Security")]
        REDIS[("Redis 7\nFilas BullMQ · Cache · Rate Limit")]
        MINIO[("MinIO / S3\nAnexos · Exportações · Backups")]
        PROM["Prometheus + Grafana + OTel"]
    end

    WEB & CONSOLE --> NGINX --> API
    API --> PG & REDIS & MINIO
    WORKER --> PG & REDIS & MINIO
    API & WORKER --> PROM
```

---

## C4 — Nível 3: Componentes Internos (AETHER Core + Module Engine + Módulos)

```mermaid
flowchart TB
    REQ["HTTP Request /api/v1/*"] --> MW["CorrelationId + TenantContext + RateLimit"]
    MW --> AUTH["AuthGuard (JWT + Session Validation)"]
    AUTH --> LIC["License & ModuleActive Guard"]
    LIC --> RBAC["AuthorizationGuard (RBAC + Escopo Organizacional)"]

    RBAC --> CORE_CTRL["Core & Control Center Controllers"]
    RBAC --> DASH_CTRL["Dashboard Module Presentation"]
    RBAC --> HR_CTRL["HR Module Presentation"]
    RBAC --> FIN_CTRL["Finance Module Presentation"]

    subgraph Engine["AETHER Module Engine & SDK"]
        REG["Module Registry\n(Manifests + SemVer)"]
        CAP["Capability Registry\n(Sync Contracts)"]
        BUS["Transactional Outbox Event Bus"]
    end

    HR_CTRL --> HR_APP["HR Use Cases & Domain"]
    FIN_CTRL --> FIN_APP["Finance Use Cases & Domain"]
    DASH_CTRL --> DASH_APP["Dashboard Projections"]

    HR_APP -->|"Atomic DB + Outbox"| BUS
    FIN_APP -->|"Atomic DB + Outbox"| BUS
    FIN_APP -.->|"Public Contract"| CAP
    HR_APP -.->|"Public Contract"| CAP
    DASH_APP -.->|"Registered Widgets"| REG
```

---

## Fronteiras e Regras de Acoplamento

1. **Proibição de acesso cruzado a banco:** Um módulo nunca consulta diretamente tabelas de outro schema de domínio (ex.: `finance` não faz `JOIN` em `hr.employees`). Referências são feitas por IDs opacos, contratos síncronos públicos ou projeções atualizadas por eventos.
2. **Core livre de regras de negócio verticais:** `@aether/core` não conhece conceitos de folha salarial, contas a pagar ou notas fiscais.
3. **Sem estado implícito de tenant:** Toda execução recebe um `ExecutionContext` explícito contendo `tenantId`, `companyId`, `branchId`, `actorUserId`, `correlationId` e `permissions`.

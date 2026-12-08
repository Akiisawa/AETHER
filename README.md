# AETHER — Enterprise Resource Planning
### Developed by DOT — Design, Operação e Tecnologia

Plataforma ERP empresarial modular construída em arquitetura de **Monólito Modular Orientado a Eventos** (DDD, Clean Architecture, Arquitetura Hexagonal, Transactional Outbox, PostgreSQL Multi-Schema + Row-Level Security e Licenciamento Criptográfico Ed25519).

---

## Arquitetura do Monorepositório

```text
aether/
├── apps/
│   ├── web/              # AETHER ERP Frontend (React 19 + TS + Tailwind + Radix + ECharts)
│   ├── api/              # Backend NestJS REST /api/v1 + OpenAPI/Swagger
│   ├── worker/           # Outbox Relay, Filas Assíncronas e Jobs Agendados
│   └── dot-console/      # Console Administrativa Exclusiva da DOT (Licenciamento & Contratos)
├── packages/
│   ├── core/             # AETHER Core + AETHER Module Engine + Licensing + Audit + Import
│   ├── contracts/        # Contratos Públicos Versionados e Schemas de Eventos (Zod)
│   ├── module-sdk/       # SDK de Módulos + Gerador CLI (`pnpm aether module:create`)
│   ├── event-bus/        # Transactional Outbox, Retry, DLQ e Inbox Idempotente
│   ├── database/         # Prisma Multi-Schema + Migrações SQL PostgreSQL/RLS + Driver Dual
│   ├── authentication/   # scrypt, JWT, Refresh Rotation, MFA TOTP RFC 6238, Ed25519
│   ├── authorization/    # RBAC Contextual (Tenant, Empresa, Filial, Módulo, Alçada)
│   ├── ui/               # Design System Obsidian Monocromático AETHER
│   ├── validation/       # Money BigInt Decimal Exato, UUIDv7, CPF/CNPJ, Zod
│   ├── observability/    # Logs Estruturados com Redação PII, Prometheus e OpenTelemetry
│   └── testing/          # Harness de Testes Isolados com PostgreSQL Real (PGlite)
├── modules/
│   ├── dashboard/        # Módulo Dashboard Executivo Dinâmico
│   ├── human-resources/  # Módulo Recursos Humanos Completo
│   └── finance/          # Módulo Financeiro Completo + Integração Histórica Controlada
├── infrastructure/       # Docker, Nginx, Prometheus, Grafana, OTel, Backup & DR
├── scripts/              # CLI `pnpm aether` e utilitários operacionais
├── docs/                 # Documentação Arquitetural, C4, DER, ADRs e Especificações
└── tests/                # Suíte de Aceitação End-to-End (Cenários A–J)
```

---

## Execução Rápida

```bash
pnpm install
pnpm db:generate
pnpm build
pnpm db:migrate
pnpm db:seed
pnpm test
pnpm dev
```

### Criar um Novo Módulo via SDK

```bash
pnpm aether module:create quality-management
```

### Documentação Completa

Consulte [`docs/01-platform-overview.md`](./docs/01-platform-overview.md) e [`docs/07-installation-and-development.md`](./docs/07-installation-and-development.md).

---

**AETHER — Developed by DOT.**

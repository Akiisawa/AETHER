# 13. Limitações Conhecidas e Roadmap

## Limitações Conhecidas (Documentadas Explicitamente)

1. **Referência Visual de Dashboard (Seção 16):** A identidade institucional oficial da **DOT** (emblema hexagonal entrelaçado oficial) foi vetorizada com precisão geométrica e integrada em `packages/ui/src/brand/` (`DotEmblem`, `DotLogoLockup`, `DotSignature`, SVGs e favicons) em `apps/web` e `apps/dot-console`. A primeira imagem de referência de layout de dashboard mencionada na Seção 16 não foi anexada; o Dashboard segue integralmente a paleta monocromática obsidian (`#09090B` a `#29292E`) e a hierarquia descrita textualmente.
2. **Ambiente Local sem Docker/PostgreSQL Nativo:** O host de desenvolvimento atual não possui Docker nem servidor PostgreSQL instalados. Para garantir execução real de SQL PostgreSQL (incluindo UUIDv7, `DECIMAL(19,4)`, triggers imutáveis e Row-Level Security) e validação completa de migrações e testes sem depender de mocks, foi adicionado o adaptador `pglite` (PostgreSQL 16 WASM real — ver ADR-008) ao lado do driver de produção PostgreSQL 16 (`pg`/Prisma) e dos manifestos `docker-compose.yml` / `docker-compose.onpremise.yml`.
3. **Escopo Incremental das Fases 4–6:** Seguindo estritamente a Seção 28 ("Não tente implementar todos os módulos simultaneamente"), as Fases 0, 1, 2, 3 e a base da Fase 7 (DOT Console, Licenciamento Ed25519 e Infraestrutura Cloud/On-Premise) estão integralmente implementadas e validadas. Os módulos das Fases 4–6 estão estruturados no catálogo do Module Engine e no Roadmap abaixo, prontos para serem gerados via `pnpm aether module:create`.
4. **Obrigações Fiscais (SEFAZ / eSocial):** Conforme Seção 14.9, nenhuma emissão fiscal simulada é apresentada como real; a arquitetura reserva adaptadores explícitos para provedores fiscais e ambientes oficiais de homologação na Fase 6.
5. **SSO Corporativo (Active Directory / SAML / OIDC):** As portas de provedor de identidade (`IdentityProviderPort`) estão definidas em `@aether/authentication`; o conector SAML/OIDC completo entra na expansão da Fase 6.

---

## Roadmap Estruturado

- **Fase 0 — Engenharia e Arquitetura:** Concluída (`docs/`, C4, DER, ADRs, Threat Model).
- **Fase 1 — Fundação:** Concluída (Monorepo, PostgreSQL multi-schema + RLS, Auth + MFA, RBAC, Audit, Core, Module Engine, Event Bus Outbox/DLQ, SDK + CLI).
- **Fase 2 — Interface:** Concluída (Design System `@aether/ui`, Layout Dinâmico, Command Palette `Ctrl+K`, Dashboard Executivo personalizável, Control Center).
- **Fase 3 — Validação da Modularidade:** Concluída (`dashboard`, `human-resources`, `finance`, integração real assíncrona, Assistente de Integração Histórica, Cenários A–J).
- **Fase 7 (Base Operacional):** Concluída (`apps/dot-console`, Licenciamento Ed25519, Docker Cloud & On-Premise, Nginx, Prometheus/Grafana/OTel, Backup/Restore, CI).
- **Fase 4 — Operações Empresariais (Próximo Marco):** `commercial`, `crm`, `procurement`, `inventory`, `billing`.
- **Fase 5 — Operações Especializadas:** `engineering`, `pcp`, `projects`, `maintenance`, `logistics`, `quality`.
- **Fase 6 — Expansão Regulatória e Inteligência:** `fiscal` (SEFAZ/NFS-e via adaptadores homologados), `accounting`, `business-intelligence`, `workflow`, `documents`, SSO/OIDC/AD e AETHER Hybrid.

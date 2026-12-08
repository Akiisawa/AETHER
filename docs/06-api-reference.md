# 06. Referência de APIs (`/api/v1`)

A API REST do AETHER é versionada sob o prefixo `/api/v1` e publica especificação OpenAPI 3.1 interativa em `/api/docs` (Swagger UI) e `/api/docs-json`.

## Cabeçalhos Padrão

| Cabeçalho | Obrigatório | Descrição |
|---|---|---|
| `Authorization` | Rotas autenticadas | `Bearer <accessToken>` (JWT) |
| `X-Tenant-Id` | Sim (exceto login/DOT) | UUIDv7 do Tenant em contexto (validado contra claims do token) |
| `X-Company-Id` | Rotas empresariais | UUIDv7 da Empresa Jurídica ativa |
| `X-Branch-Id` | Opcional | UUIDv7 da Filial ativa |
| `X-Correlation-Id` | Opcional | UUID gerado automaticamente se omitido e ecoado na resposta |
| `Idempotency-Key` | Mutações críticas | Chave idempotente para prevenção de reenvio duplicado |

## Grupos de Endpoints

### Saúde & Observabilidade
- `GET /api/v1/health` — Liveness probe (sempre 200 quando processo ativo)
- `GET /api/v1/health/ready` — Readiness probe (verifica banco de dados, Module Engine e Outbox)
- `GET /api/v1/metrics` — Métricas em formato Prometheus

### Identidade & Autenticação (`identity`)
- `POST /api/v1/auth/login` — Autenticação com e-mail, senha e opcionalmente código TOTP MFA
- `POST /api/v1/auth/refresh` — Rotação de refresh token e detecção de reuso
- `POST /api/v1/auth/logout` — Revogação da sessão atual
- `POST /api/v1/auth/password/reset-request` — Solicitação de recuperação de senha auditada
- `GET /api/v1/auth/me` — Perfil, empresas autorizadas, permissões e módulos ativos
- `POST /api/v1/auth/mfa/setup` — Gera segredo TOTP e URI `otpauth://`
- `POST /api/v1/auth/mfa/verify` — Ativa MFA validando código TOTP de 6 dígitos
- `GET /api/v1/auth/sessions` — Lista sessões e dispositivos ativos
- `DELETE /api/v1/auth/sessions/:sessionId` — Revoga sessão/dispositivo específico

### AETHER Core & Control Center (`core`)
- `GET /api/v1/core/organization` — Hierarquia completa (Tenant, Grupos, Empresas, Filiais, Departamentos, Centros de Custo)
- `POST /api/v1/core/companies` / `POST /api/v1/core/branches` / `POST /api/v1/core/departments` / `POST /api/v1/core/cost-centers`
- `GET /api/v1/core/users` / `POST /api/v1/core/users` / `PATCH /api/v1/core/users/:id/roles`
- `GET /api/v1/core/roles` / `POST /api/v1/core/roles` / `GET /api/v1/core/permissions`
- `GET /api/v1/core/modules` — Catálogo completo de módulos instalados, versões, saúde e estado por tenant
- `POST /api/v1/core/modules/:moduleId/enable` — Habilita módulo validando licença e dependências
- `POST /api/v1/core/modules/:moduleId/disable` — Desabilita módulo preservando dados e histórico
- `GET /api/v1/core/audit-logs` — Consulta filtrável e paginada de registros imutáveis de auditoria
- `GET /api/v1/core/license` / `POST /api/v1/core/license/activate` — Status e ativação de licença Ed25519
- `GET /api/v1/core/settings` / `PUT /api/v1/core/settings` — Configurações por tenant/módulo
- `GET /api/v1/core/feature-flags` / `PUT /api/v1/core/feature-flags/:key`
- `GET /api/v1/core/custom-fields` / `POST /api/v1/core/custom-fields`
- `GET /api/v1/core/notifications` / `PATCH /api/v1/core/notifications/:id/read`
- `POST /api/v1/core/imports/preview` / `POST /api/v1/core/imports/commit` — Motor transacional de importação CSV
- `GET /api/v1/core/search?q=` — Pesquisa global respeitando módulos ativos e permissões

### Dashboard Executivo (`dashboard`)
- `GET /api/v1/dashboard/widgets` — Lista widgets registrados pelos módulos habilitados e autorizados ao usuário
- `GET /api/v1/dashboard/executive?period=6m&companyId=` — Projeções consolidadas com linhagem de indicadores
- `GET /api/v1/dashboard/layout` / `PUT /api/v1/dashboard/layout` — Persistência de layout e widgets do usuário

### Recursos Humanos (`human-resources`)
- `GET /api/v1/hr/employees` / `POST /api/v1/hr/employees` / `GET /api/v1/hr/employees/:id` / `PATCH /api/v1/hr/employees/:id` / `POST /api/v1/hr/employees/:id/terminate`
- `GET /api/v1/hr/positions` / `POST /api/v1/hr/positions`
- `GET /api/v1/hr/leaves` / `POST /api/v1/hr/leaves` / `POST /api/v1/hr/leaves/:id/approve` / `POST /api/v1/hr/leaves/:id/reject`
- `GET /api/v1/hr/attendance` / `POST /api/v1/hr/attendance`
- `GET /api/v1/hr/payrolls` / `POST /api/v1/hr/payrolls` / `POST /api/v1/hr/payrolls/:id/calculate` / `POST /api/v1/hr/payrolls/:id/approve` / `POST /api/v1/hr/payrolls/:id/cancel`
- `GET /api/v1/hr/analytics` — Indicadores de headcount, turnover, absenteísmo e custo por colaborador

### Financeiro (`finance`)
- `GET /api/v1/finance/bank-accounts` / `POST /api/v1/finance/bank-accounts`
- `GET /api/v1/finance/categories` / `POST /api/v1/finance/categories`
- `GET /api/v1/finance/payables` / `POST /api/v1/finance/payables` / `POST /api/v1/finance/payables/:id/approve` / `POST /api/v1/finance/payables/:id/pay` / `POST /api/v1/finance/payables/:id/reverse`
- `GET /api/v1/finance/receivables` / `POST /api/v1/finance/receivables` / `POST /api/v1/finance/receivables/:id/receive` / `POST /api/v1/finance/receivables/:id/cancel`
- `POST /api/v1/finance/transfers` — Transferência atômica entre contas bancárias
- `GET /api/v1/finance/cash-flow?months=6` — Fluxo de caixa realizado e projetado
- `GET /api/v1/finance/dre?year=2026` — DRE gerencial por categoria e centro de custo
- `POST /api/v1/finance/integrations/hr/preview` / `POST /api/v1/finance/integrations/hr/commit` — Integração histórica controlada do RH
- `GET /api/v1/finance/integrations/reconciliations` — Histórico de lotes de reconciliação

### DOT Console (`/api/v1/dot/*` — Autenticação Isolada de Operadores DOT)
- `POST /api/v1/dot/auth/login` — Login exclusivo da equipe DOT
- `GET /api/v1/dot/tenants` / `POST /api/v1/dot/tenants` — Cadastro comercial de clientes e contratos
- `GET /api/v1/dot/plans` — Catálogo de planos e limites
- `GET /api/v1/dot/modules` — Catálogo oficial de módulos e matriz de compatibilidade
- `GET /api/v1/dot/licenses` / `POST /api/v1/dot/licenses/issue` — Emissão de licença assinada Ed25519
- `GET /api/v1/dot/installations` / `POST /api/v1/dot/installations` — Registro de instalações Cloud/On-Premise
- `GET /api/v1/dot/support-grants` / `POST /api/v1/dot/support-grants` — Solicitação/auditoria de acesso temporário de suporte

# 11. Segurança da Informação, LGPD e Modelagem de Ameaças

## Controles Implementados (OWASP Top 10 / ASVS Nível 2 / LGPD)

| Domínio | Controle Implementado |
|---|---|
| **Autenticação** | Senhas com `scrypt` (salt aleatório 16B, N=16384), política mínima (10+ chars, maiúscula, minúscula, número, símbolo), JWT curto (15m) + refresh token rotativo com hash SHA-256 no banco e revogação por dispositivo |
| **MFA** | TOTP RFC 6238 (SHA-1, 6 dígitos, janela 30s) com segredo criptografado AES-256-GCM em repouso |
| **Autorização** | RBAC contextual no backend (`AuthorizationGuard`) validando `tenant`, `company`, `branch`, `module active` e `permission code` — nunca apenas no frontend |
| **Isolamento Multi-Tenant** | `TenantContext` derivado do JWT autenticado + checagem explícita em consultas + PostgreSQL `FORCE ROW LEVEL SECURITY` |
| **Injeção & XSS** | Consultas 100% parametrizadas (Prisma / SQL bindings), validação estrita via Zod em todas as bordas, headers Helmet/CSP no Nginx e API |
| **IDOR** | Todo carregamento de registro por ID exige filtro composto `(id, tenant_id)` e verificação de escopo de empresa/filial |
| **Rate Limiting** | Limite por IP/rota na API e Nginx, com proteção mais restrita em `/auth/login` e `/auth/password/reset-request` |
| **Criptografia de Dados Sensíveis** | Envelope AES-256-GCM em `@aether/authentication` para segredos MFA, dados bancários sensíveis e tokens |
| **Auditoria Imutável** | `audit.audit_logs` protegida contra `UPDATE`/`DELETE` por trigger SQL, sem vazamento de senhas ou tokens |
| **LGPD** | Minimização em logs (redação automática), isolamento de pessoa (`core.people`), política de retenção, acesso de suporte DOT apenas mediante concessão temporária auditada (`support_access_grants`) |

## Modelagem de Ameaças (STRIDE)

| Ameaça | Vetor | Mitigação no AETHER |
|---|---|---|
| **Spoofing** | Roubo de token / força bruta | MFA TOTP, rotação de refresh token com detecção de reuso, rate limiting, histórico de acessos |
| **Tampering** | Adulteração de auditoria ou licença On-Premise | Trigger imutável em `audit.audit_logs`; licenças assinadas com Ed25519 verificadas por chave pública |
| **Repudiation** | Aprovação indevida de folha ou pagamento | Auditoria obrigatória com `actorUserId`, `correlationId`, `beforeState`, `afterState`, `justification`, `ipAddress` |
| **Information Disclosure** | Acesso cross-tenant (IDOR) ou vazamento em logs | PostgreSQL RLS + filtro obrigatório `tenantId` + redação automática de PII/segredos nos logs |
| **Denial of Service** | Flood em API ou fila travada por consumidor com erro | Rate limiting, paginação obrigatória (`max 100`), isolamento por consumidor + backoff + Dead Letter Queue |
| **Elevation of Privilege** | Execução de módulo não contratado ou rota sem permissão | `ModuleActiveGuard` + `LicenseService` + `AuthorizationGuard` no pipeline NestJS; proibição absoluta de execução de código arbitrário |

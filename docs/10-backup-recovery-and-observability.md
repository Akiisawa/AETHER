# 10. Backup, Recuperação de Desastres (DR) e Observabilidade

## Objetivos de Recuperação (RPO / RTO)

| Modelo de Implantação | RPO (Perda Máxima de Dados) | RTO (Tempo Máximo de Retorno) | Estratégia |
|---|---|---|---|
| **AETHER Cloud** | `<= 15 minutos` | `<= 60 minutos` | WAL archiving contínuo + snapshots diários criptografados AES-256-GCM em S3 versionado |
| **AETHER Private Cloud** | `<= 15 minutos` | `<= 60 minutos` | PITR PostgreSQL + réplica quente opcional |
| **AETHER On-Premise** | `<= 24 horas` (ou `<= 1h` com cron) | `<= 120 minutos` | `pg_dump` criptografado com OpenSSL/AES-256 + cópia externa (NAS/S3 local) |

## Scripts Operacionais

- `infrastructure/backup/backup-postgres.sh` — Realiza dump consistente (`pg_dump --format=custom`), calcula checksum SHA-256, criptografa com AES-256-CBC/PBKDF2 e aplica política de retenção configurável (7 diários, 4 semanais, 12 mensais).
- `infrastructure/backup/restore-and-verify.sh` — Descriptografa, valida checksum SHA-256, restaura em banco de validação temporário e executa checagens de contagem de tabelas, consistência de módulos e integridade de trilha de auditoria.

> **Política Obrigatória:** Nenhum backup é considerado válido até passar pelo procedimento automatizado de restauração e verificação (validado continuamente no **Cenário J** da suíte de aceitação).

## Observabilidade

- **Logs Estruturados:** JSON via `@aether/observability` com `correlationId`, `tenantId`, `module`, `level` e redação automática de campos sensíveis (`password`, `passwordHash`, `token`, `refreshToken`, `secret`, `cpf`, `authorization`, `cookie`).
- **Métricas (Prometheus):** latência HTTP por rota/status, taxa de eventos Outbox publicados/falhos, tamanho da Dead Letter Queue, módulos ativos por tenant, erros de autorização/isolamento.
- **Tracing (OpenTelemetry):** propagação W3C `traceparent` + `X-Correlation-Id` da requisição HTTP até o Outbox e o Worker assíncrono.
- **Dashboards e Alertas:** Provisionamento automático em `infrastructure/monitoring/` (Prometheus, regras de alerta e painel Grafana AETHER).

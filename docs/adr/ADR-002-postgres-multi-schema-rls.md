# ADR-002: PostgreSQL Multi-Schema com Row-Level Security (RLS)

- **Status:** Aceita
- **Data:** 2026-12-08

## Contexto
O ERP opera em modelo multi-tenant (Cloud) e single/multi-empresa (On-Premise), exigindo isolamento forte de dados entre domínios e entre clientes.

## Decisão
Utilizar um banco PostgreSQL com schemas proprietários por domínio (`core`, `identity`, `audit`, `integration`, `licensing`, `hr`, `finance`) combinados com `FORCE ROW LEVEL SECURITY` baseada na variável transacional `app.current_tenant_id`.

## Consequências
- **Positivas:** Defesa em profundidade contra vazamentos cross-tenant (IDOR/bugs de query); propriedade clara das tabelas; portabilidade direta para bancos dedicados por tenant (Private Cloud).
- **Negativas:** Toda operação de banco precisa executar dentro de `db.withTenant(tenantId, fn)` que configura `SET LOCAL app.current_tenant_id`.

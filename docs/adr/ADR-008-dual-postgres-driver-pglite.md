# ADR-008: Camada de Acesso PostgreSQL Dual (`pg` Nativo + `PGlite` Embarcado para Dev/Testes sem Docker)

- **Status:** Aceita
- **Data:** 2026-12-08

## Contexto
A produção e ambientes com Docker executam PostgreSQL 16 + Prisma ORM + Redis. Entretanto, ambientes de desenvolvimento Windows/CI sem Docker daemon ainda precisam executar migrações SQL reais, políticas Row-Level Security (RLS), triggers imutáveis de auditoria e testes de aceitação sem recorrer a mocks frágeis ou bancos não-relacionais.

## Decisão
Manter `prisma/schema.prisma` (multiSchema PostgreSQL) e migrações SQL canônicas em `packages/database/migrations/`, expondo uma interface `SqlExecutor` com dois drivers PostgreSQL reais:
1. `PostgresDriver` (`pg` Pool + Prisma Client) — padrão para Cloud, On-Premise e Docker Compose.
2. `PGliteDriver` (`@electric-sql/pglite`, motor PostgreSQL 16 real compilado em WASM) — utilizado em testes herméticos e desenvolvimento local sem Docker.

## Consequências
- **Positivas:** 100% fidelidade SQL PostgreSQL (UUID, `DECIMAL(19,4)`, `TIMESTAMPTZ`, triggers PL/pgSQL, `FORCE ROW LEVEL SECURITY`) validada em cada execução de `pnpm test` em segundos, sem exigir Docker local e sem sacrificar o stack PostgreSQL 16 + Prisma de produção.
- **Negativas:** Pequena abstração de driver SQL em `@aether/database` mantida sincronizada com o schema Prisma.

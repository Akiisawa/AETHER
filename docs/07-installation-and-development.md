# 07. Guia de Instalação e Desenvolvimento

## Pré-requisitos

- **Node.js:** `>= 22.0.0` (testado em Node.js 24)
- **pnpm:** `>= 10.0.0` (`npm install -g pnpm@10`)
- **Docker & Docker Compose** (opcional para desenvolvimento local; obrigatório para pilha completa PostgreSQL 16 + Redis + MinIO + Grafana)

## Início Rápido (Desenvolvimento Local)

```bash
# 1. Instalar dependências do monorepositório
pnpm install

# 2. Copiar variáveis de ambiente
cp .env.example .env

# 3. Gerar cliente Prisma e compilar pacotes compartilhados
pnpm db:generate
pnpm build

# 4. Aplicar migrações SQL (PostgreSQL nativo ou PGlite embarcado) e popular seed inicial
pnpm db:migrate
pnpm db:seed

# 5. Executar toda a suíte de testes (incluindo Cenários A-J)
pnpm test

# 6. Iniciar API, Worker, Web ERP e DOT Console em desenvolvimento
pnpm dev
```

## Modos de Banco de Dados

| Variável `AETHER_DB_DRIVER` | Quando usar | Comportamento |
|---|---|---|
| `postgres` | Produção, Staging, Docker Compose local | Conecta ao PostgreSQL 16 via `DATABASE_URL` com Pool `pg` e RLS |
| `pglite` | Desenvolvimento local sem Docker e testes automatizados herméticos | Executa PostgreSQL 16 real embarcado (WASM) em diretório persistente `./.aether-data/pglite` ou em memória |

## Portas Padrão

- **AETHER Web ERP (`apps/web`):** `http://localhost:5173`
- **DOT Console (`apps/dot-console`):** `http://localhost:5174`
- **AETHER API (`apps/api`):** `http://localhost:3000` (Swagger em `/api/docs`)
- **AETHER Worker Health (`apps/worker`):** `http://localhost:3001/health`

## Credenciais de Desenvolvimento (Seed)

- **Tenant Demo (ERP):** `admin@apexindustrial.com.br` / `Aether#2026!`
- **DOT Console (Equipe DOT):** `ops@dot.tech` / `DotConsole#2026!`

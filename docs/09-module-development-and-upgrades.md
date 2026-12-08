# 09. Guia de Criação e Atualização de Módulos (AETHER Module SDK)

## Criando um Novo Módulo com a CLI

O SDK disponibiliza um gerador padronizado que cria toda a estrutura DDD/Hexagonal sem alterar o Core:

```bash
pnpm aether module:create quality-management
```

### Estrutura Gerada Automaticamente

```text
modules/quality-management/
├── domain/
│   ├── entities/
│   ├── value-objects/
│   ├── events/
│   ├── repositories/
│   └── services/
├── application/
│   ├── commands/
│   ├── queries/
│   ├── use-cases/
│   └── ports/
├── infrastructure/
│   ├── persistence/
│   ├── integrations/
│   └── migrations/
├── presentation/
│   ├── api/
│   └── web/
├── contracts/
├── permissions/
├── tests/
├── module.manifest.ts
├── package.json
├── tsconfig.json
├── README.md
└── index.ts
```

## Anatomia do Manifesto (`module.manifest.ts`)

Todo módulo valida seu manifesto em tempo de boot pelo `ModuleManifestSchema` (Zod):
- `id`: identificador kebab-case único (ex.: `quality-management`)
- `name`: nome comercial em PT-BR
- `version`: SemVer estrito (`1.0.0`)
- `coreCompatibility`: faixa SemVer suportada pelo AETHER Core (`^1.0.0`)
- `dependencies`: `{ required: string[], optional: string[] }`
- `provides` / `consumes`: capacidades públicas versionadas
- `events`: `{ publishes: string[], subscribes: string[] }`
- `permissions`: lista completa de códigos `modulo.recurso.acao`
- `navigation`: itens dinâmicos de sidebar com permissão exigida
- `widgets`: widgets declarados para o Dashboard Executivo
- `migrations`: lista ordenada e versionada de migrações aditivas do módulo

## Ciclo de Atualização Segura (Cenário E)

1. **Expandir primeiro:** novas colunas são opcionais (`NULL`) ou possuem valor padrão; tabelas antigas não são removidas na mesma versão.
2. **Validar compatibilidade:** `ModuleEngine.upgradeModule(moduleDef)` verifica `semver.gt(nextVersion, currentVersion)` e garante que nenhum contrato `provides` ativo foi removido sem período de depreciação.
3. **Executar migrações incrementais:** registra cada migração em `core.module_versions` dentro de transação.
4. **Verificação pós-migração:** executa health check do módulo e valida integridade dos dados pré-existentes.
5. **Regras de desativação:** desabilitar um módulo revoga rotas, menus, widgets e assinaturas de eventos, mantendo intactos todos os registros históricos no banco.

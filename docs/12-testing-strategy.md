# 12. Estratégia de Testes e Critérios de Aceitação (Cenários A–J)

## Pirâmide de Testes

1. **Testes Unitários (Vitest):** Objetos de valor (`Money` decimal exato, validação CPF/CNPJ), máquinas de estado (Folha RH, Contas a Pagar/Receber), cálculo de folha (INSS/IRRF/FGTS), verificador SemVer e assinaturas Ed25519.
2. **Testes de Contrato (Vitest + Zod):** Validação estrita de manifestos de módulos, envelopes de eventos (`hr.payroll.approved.v1`, `finance.payment.completed.v1`) e interfaces de capacidades.
3. **Testes de Integração e Segurança (Vitest + PostgreSQL/PGlite real):** Execução de migrações SQL reais, políticas Row-Level Security (RLS), imutabilidade da auditoria, Transactional Outbox, Inbox idempotente e Dead Letter Queue.
4. **Testes de Aceitação End-to-End (`tests/acceptance/scenarios-a-j.spec.ts`):** Validação automatizada dos **10 cenários obrigatórios (A–J)** descritos na Seção 26:

| Cenário | Descrição | Verificação Automatizada |
|---|---|---|
| **A** | Core + apenas RH | Criação de colaborador, férias, cálculo e aprovação de folha sem Financeiro/Estoque/Comercial |
| **B** | Ativação posterior do Financeiro com histórico no RH | Ativa Financeiro sem criar lançamentos automáticos; executa Preview → Detecção de duplicidade → Commit → Auditoria |
| **C** | Desativação do Financeiro | Desabilita Financeiro; verifica preservação integral dos dados financeiros e operação normal contínua do RH |
| **D** | Novo módulo via SDK (`module:create`) | Executa CLI gerador para `quality-management`, carrega manifesto e registra menus/permissões/widgets/contratos sem editar Core |
| **E** | Atualização de módulo (`1.0.0 → 1.1.0`) | Aplica upgrade com migração aditiva; valida preservação dos dados e compatibilidade de contratos |
| **F** | Indisponibilidade de consumidor de eventos | Simula falha transitória e permanente; verifica retry sem duplicidade (idempotência) e roteamento à DLQ |
| **G** | Isolamento Multi-Tenant (Cross-Tenant / IDOR) | Tentativa de leitura/mutação do Tenant B por usuário do Tenant A bloqueada na camada de serviço e por RLS no PostgreSQL |
| **H** | Operação On-Premise sem Internet | Inicializa em modo `ON_PREMISE`, valida licença Ed25519 100% offline, executa operações internas sem acesso externo |
| **I** | Paridade Cloud Multi-Tenant | Executa o mesmo fluxo funcional em modo `CLOUD` verificando comportamento equivalente |
| **J** | Backup e Restauração validada | Executa dump criptografado, restaura em instância limpa e verifica integridade de dados, módulos e auditoria |

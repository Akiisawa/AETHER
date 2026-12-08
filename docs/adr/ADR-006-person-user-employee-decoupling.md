# ADR-006: Separação entre Pessoa (`core.people`), Usuário (`identity.users`) e Colaborador (`hr.employees`)

- **Status:** Aceita
- **Data:** 2026-12-08

## Contexto
Em operações empresariais reais, operadores de fábrica podem ser colaboradores sem conta no ERP, auditores externos podem ser usuários sem vínculo trabalhista, e uma mesma pessoa física pode ter múltiplos papéis sem duplicidade cadastral.

## Decisão
Modelar `core.people` como identidade cadastral canônica no Core, referenciada opcionalmente por `identity.users.person_id` e obrigatoriamente por `hr.employees.person_id`.

## Consequências
- **Positivas:** Elimina duplicação cadastral; desacopla RH de Identidade; facilita futura extensão para Clientes e Fornecedores na Fase 4.
- **Negativas:** Fluxos de criação de colaborador podem opcionalmente criar ou vincular uma `PersonIdentity` existente por CPF/CNPJ.

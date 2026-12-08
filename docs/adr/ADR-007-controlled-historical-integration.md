# ADR-007: Integração Histórica Controlada em vez de Lançamentos Retroativos Automáticos

- **Status:** Aceita
- **Data:** 2026-12-08

## Contexto
Um cliente pode operar meses apenas com RH e contratar Financeiro depois. Criar lançamentos financeiros retroativos automaticamente corromperia saldos bancários e caixa já conciliados externamente.

## Decisão
Desabilitar qualquer retroalimentação automática na ativação de módulos. Fornecer um fluxo explícito de **Integração Histórica Controlada** (Seleção de período → Pré-visualização + Detecção de Duplicidades → Mapeamento de Categoria/Conta → Confirmação Transacional + Auditoria + Relatório de Inconsistências).

## Consequências
- **Positivas:** Governança contábil e financeira preservada; idempotência garantida por `external_reference`; trilha auditável por lote.
- **Negativas:** Exige ação consciente do gestor financeiro após a habilitação do módulo.

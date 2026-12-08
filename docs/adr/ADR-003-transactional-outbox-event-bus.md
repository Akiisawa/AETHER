# ADR-003: Transactional Outbox, Inbox Idempotente e Dead Letter Queue

- **Status:** Aceita
- **Data:** 2026-12-08

## Contexto
Publicar eventos diretamente em um broker externo (Redis/BullMQ) após uma gravação SQL sofre do problema de *dual-write* (banco grava e broker falha, ou vice-versa), gerando inconsistências financeiras/operacionais.

## Decisão
Persistir eventos em `integration.outbox_events` na mesma transação SQL da operação de negócio. Um relay assíncrono publica com retentativas exponenciais, move falhas irrecuperáveis para `integration.dead_letter_events` e todo consumidor registra consumo em `integration.processed_events` (chave única `(tenant_id, consumer_module, event_id)`).

## Consequências
- **Positivas:** Garantia de entrega *at-least-once* com processamento *effectively-once*; recuperação íntegra após quedas de consumidores (Cenário F).
- **Negativas:** Consistência eventual entre módulos (ex.: folha aprovada gera contas a pagar em milissegundos/segundos, nunca travando o RH).

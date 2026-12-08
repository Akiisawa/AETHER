# ADR-004: Aritmética Monetária Exata (`DECIMAL(19,4)` + `Money` BigInt)

- **Status:** Aceita
- **Data:** 2026-12-08

## Contexto
Números IEEE-754 (`number` em JavaScript) produzem erros binários (`0.1 + 0.2 !== 0.3`), inaceitáveis em folha de pagamento, rateios de centros de custo, DRE e fluxo de caixa.

## Decisão
Representar valores monetários no banco como `DECIMAL(19, 4)` e na camada de domínio/aplicação pelo Value Object `Money` armazenado em unidades escaladas `BigInt` (`scale = 10_000`, 4 casas decimais) com serialização decimal em string (`"12345.6700"`) nas APIs e eventos.

## Consequências
- **Positivas:** Precisão determinística em rateios (com distribuição exata de centavos residuais), folha e conciliação bancária.
- **Negativas:** Exige serialização/deserialização via `Money.fromDecimal()` / `.toDecimalString()` em vez de somas diretas de `number`.

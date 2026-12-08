# ADR-005: Licenciamento Offline via Assinatura Criptográfica Ed25519

- **Status:** Aceita
- **Data:** 2026-12-08

## Contexto
Instalações AETHER On-Premise precisam operar sem internet contínua e sem interrupção abrupta quando os serviços da DOT estiverem indisponíveis, impedindo ao mesmo tempo adulteração local de módulos contratados.

## Decisão
Emitir licenças na DOT Console como documentos JSON canônicos assinados com chave privada **Ed25519**. A instância AETHER verifica a assinatura localmente usando apenas a chave pública da DOT embutida, aplicando um `gracePeriodDays` transparente após expiração e preservando dados em caso de encerramento.

## Consequências
- **Positivas:** Verificação sub-milissegundo 100% offline; resistente a adulteração; separação limpa de responsabilidades entre DOT Console e AETHER Core.
- **Negativas:** Rotação de chaves exige suporte a `keyId` versionado (já previsto no payload da licença).

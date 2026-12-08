# ADR-001: Monólito Modular Orientado a Eventos

- **Status:** Aceita
- **Data:** 2026-12-08

## Contexto
O AETHER precisa atender múltiplos portes de empresas (Cloud e On-Premise) com módulos habilitáveis individualmente, mantendo simplicidade operacional inicial e capacidade de escalar por anos.

## Decisão
Adotar **Monólito Modular Orientado a Eventos** com fronteiras estritas por pacote no monorepo (`modules/*`), schemas PostgreSQL separados e comunicação interdomínio exclusivamente via contratos públicos (`@aether/contracts`) e eventos de domínio via Transactional Outbox.

## Consequências
- **Positivas:** Implantação On-Premise simples em um único conjunto de contêineres; depuração determinística; transações ACID locais; caminho limpo para extrair um módulo para microsserviço no futuro substituindo apenas o adaptador de transporte do contrato/Event Bus.
- **Negativas:** Exige disciplina arquitetural (enforced por boundaries de pacotes e testes de arquitetura) para evitar imports diretos entre módulos.

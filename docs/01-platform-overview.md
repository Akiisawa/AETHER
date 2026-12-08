# 01. Visão Geral da Plataforma — AETHER

**Produto:** AETHER — Enterprise Resource Planning  
**Desenvolvedora:** DOT — Design, Operação e Tecnologia  
**Assinatura institucional:** `AETHER — Developed by DOT.`

## Propósito

O AETHER é uma plataforma ERP empresarial modular construída sobre um núcleo enxuto e estável (**AETHER Core**). Diferente de ERPs monolíticos acoplados ou SaaS rígidos, o AETHER permite que cada empresa cliente habilite exatamente a combinação de módulos aderente ao seu momento operacional — sobre uma única base de código e sem customizações destrutivas.

## Pilares Arquiteturais

1. **Modularidade Real:** Módulos são produtos autocontidos com manifesto declarativo, esquema de dados proprietário, permissões, menus, widgets, contratos síncronos e eventos assíncronos.
2. **Isolamento de Falhas:** A ausência ou desativação de um módulo opcional jamais interrompe módulos ativos nem destrói registros históricos.
3. **Multi-Tenancy e Multiempresa Nativos:** Separação explícita entre *Tenant* (cliente contratante), *Grupo Empresarial*, *Empresa Jurídica*, *Filial*, *Unidade Operacional*, *Departamento* e *Centro de Custo*, reforçada por Row-Level Security (RLS) no PostgreSQL.
4. **Portabilidade Cloud e On-Premise:** A mesma base de código executa tanto no **AETHER Cloud** gerenciado pela DOT quanto no **AETHER On-Premise** na infraestrutura local do cliente (inclusive sem conectividade externa).
5. **Segurança e Auditoria por Padrão:** Autenticação robusta com MFA TOTP, sessões revogáveis por dispositivo, RBAC contextual no backend, proteção contra OWASP Top 10 / IDOR, conformidade LGPD e trilha de auditoria imutável.
6. **Extensibilidade Governada:** O **AETHER Module SDK** e o gerador `pnpm aether module:create` permitem à DOT expandir o ecossistema de módulos sem alterar o núcleo da plataforma.

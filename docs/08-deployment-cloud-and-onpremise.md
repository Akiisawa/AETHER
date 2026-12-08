# 08. Guias de Implantação — Cloud, On-Premise e Private Cloud

O AETHER utiliza **uma única base de código e as mesmas imagens OCI** para todos os modelos de implantação, alterando exclusivamente variáveis de ambiente e topologia de infraestrutura.

---

## 1. AETHER Cloud (Multi-Tenant gerenciado pela DOT)

```bash
# Subir pilha completa com Nginx, PostgreSQL 16, Redis 7, MinIO S3, Prometheus, Grafana e OTel
docker compose -f docker-compose.yml up -d --build
```

- **Isolamento:** PostgreSQL multi-tenant com Row-Level Security (`FORCE ROW LEVEL SECURITY`) + escopo de armazenamento S3 por prefixo `tenants/<tenantId>/`.
- **Segurança de Borda:** Nginx com TLS 1.3, HSTS, CSP rigoroso, `X-Frame-Options: DENY` e rate limiting por IP e rota.
- **Escalabilidade Horizontal:** `apps/api` e `apps/worker` são *stateless*; sessões e filas residem em PostgreSQL e Redis.
- **Atualizações:** Rolling deploy com migrações expand-and-contract executadas em job pré-release.

---

## 2. AETHER On-Premise (Infraestrutura do Cliente — Operação Offline)

```bash
# Subir pilha local autocontida sem dependência de serviços externos na internet
docker compose -f docker-compose.onpremise.yml up -d
```

- **Operação sem Internet:**
  - `AETHER_DEPLOYMENT_MODE=ON_PREMISE`
  - `AETHER_OFFLINE_LICENSE_PATH=/etc/aether/license.json`
  - Verificação da licença ocorre **100% localmente via criptografia assimétrica Ed25519**.
  - Armazenamento de arquivos utiliza MinIO local ou volume POSIX criptografado (`/var/lib/aether/storage`).
  - Todas as operações internas (autenticação, RH, Financeiro, auditoria, relatórios, exportações) operam normalmente sem acesso à internet.
- **Atualizações Controladas:** Distribuição de pacotes/imagens assinados pela DOT com verificação SHA-256, backup prévio obrigatório e verificação pós-migração.
- **Acesso Remoto Seguro:** Recomendado via VPN corporativa (WireGuard/Tailscale) ou túnel TLS mútuo.

---

## 3. AETHER Private Cloud

Mesmo manifesto `docker-compose.yml` (ou Kubernetes/Helm derivado) com instância PostgreSQL dedicada ao cliente (`AETHER_DEPLOYMENT_MODE=PRIVATE_CLOUD`), mantendo RLS ativo como defesa em profundidade.

---

## 4. AETHER Hybrid (Diretriz de Evolução Futura)

O AETHER **não adota replicação bidirecional ad-hoc de bancos de dados**. Para cenários futuros com unidades desconectadas:
1. Cada domínio/filial possui **autoridade explícita de escrita** (ex.: apontamentos locais autoritativos na filial; cadastro mestre no hub).
2. Transferência ocorre via **Outbox assinado e versionado** com ordenação causal (`correlationId`, `causationId`, `lamportSeq`).
3. Conflitos são resolvidos por política explícita por agregado (nunca *last-write-wins* silencioso em saldos financeiros ou estoque).
4. Reconciliação periódica gera relatório auditável de divergências.

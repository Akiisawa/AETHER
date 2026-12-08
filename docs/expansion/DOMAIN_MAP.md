# Domínios e funcionamento independente

A arquitetura alvo continua um monólito modular, com API, worker, clientes Web e um PostgreSQL por instalação. Para aproximadamente 30 usuários, separar transações e permissões por domínio é suficiente para a primeira entrega. Aumentar workers exige controle de posse de eventos e de concorrência já na fundação.

**Nomes propostos para aprovação.** Usar `inventory` como ID de instalação, licença, manifesto e schema para Almoxarifado, preservando o nome previsto em `docs/04-domain-map-and-dependencies.md`. A pasta documental `warehouse` usa o nome solicitado. Para OS usar ID `service-orders`, schema `service_orders` e prefixo de contratos `os`. RH conserva ID `human-resources` e schema `hr`. Cada manifesto exige somente `core`. Contratos e esquemas Zod ficam em `packages/contracts`. As composições em `apps/api`, `apps/worker` e `apps/web` conhecem os adaptadores. O Core conhece portas comuns.

| Conjunto ativo | Comportamento observável e origem dos dados |
|---|---|
| RH | Administração de vínculos, férias, ponto importado e folha. Custos e disponibilidade consultáveis conforme permissão |
| Almoxarifado | Posições, estoques, clientes do Core, requisições departamentais, custódia por pessoa/equipe identificada e destino externo |
| OS | Atividades, equipe por referência operacional mínima, apontamentos, materiais informados, custos manuais aprovados, qualidade, medição e relatório final |
| RH + Almoxarifado | Recebedor selecionado via diretório restrito, cautela/EPI original no estoque, histórico autorizado no RH. Desligamento abre pendência |
| RH + OS | Recursos e aptidão confirmados no RH, intervalos e reservas de capacidade na OS. Materiais informados manualmente |
| Almoxarifado + OS | OS solicita e acompanha cada etapa física. Equipes usam referências operacionais locais, conciliação por entrega e atividade |
| Os três | Pessoas oficiais do RH, transações físicas do Almoxarifado, execução e custo do serviço na OS. Alertas por divergência antes do encerramento |
| Qualquer combinação + Financeiro | Centros são do Core. Somente fato financeiro aprovado cria título conforme política. Folha conserva fluxo v1. Custo operacional pode existir sem título |
| Qualquer combinação + Dashboard | `registerWidgetProvider` e manifesto disponibilizam só indicadores autorizados de módulos ativos. Sem Dashboard cada módulo conserva sua consulta operacional |

Distinguir módulo ausente ou desabilitado de provedor ativo indisponível. No segundo caso, exibir última atualização, pendência e retentativa. Bloquear transições que exigem confirmação oficial. Atalhos manuais exigem origem explícita e são permitidos apenas nos modos previstos. Desabilitação conserva dados e registra corte. Resolver reservas, ferramentas emprestadas e movimentos em trânsito ou formalizar plano de contingência assinado antes da troca de modo.

**Fronteiras futuras.** Compras governa pedido, Almoxarifado governa aceite físico. Fiscal governa documento fiscal validado, Almoxarifado armazena referência. Engenharia fornece revisão de projeto, OS congela a revisão usada. OS aprova a medição técnica, Faturamento emite documento comercial/fiscal. Qualidade e SST especializadas poderão fornecer pareceres por porta pública.

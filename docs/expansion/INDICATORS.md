# Definições de indicadores e relatórios

Cada linha herda tenant/empresa, filial autorizada, fuso da empresa, intervalo semiaberto e corte exibido. A fonte indica o proprietário do provedor. Atualização **P** = posição por evento confirmado, com reconciliação diária, **D** = diária por competência/data efetiva e **F** = período fechado ou aprovado, com reprocessamento por revisão. Para todas as métricas: zero apenas quando existe cobertura comprovada e o conjunto é vazio. Ausência de fonte, conversão ou histórico e denominador zero produzem “Sem dados” ou “Sem base”. Exibir cobertura parcial e data da última confirmação. Moedas/unidades diferentes só se agregam com conversão explícita. Comparação exige período-base comparável.

## Pessoas

Escopo de leitura `hr.analytics.read`, salvo custos (`hr.costs.read`), folha (`hr.payroll.read`) e disponibilidade (`hr.directory.read` mais finalidade). Filtros adicionais por departamento, vínculo, cargo, turno e, para qualificações, requisito. Agrupar saúde apenas no nível autorizado.

| Indicador | Fórmula e fonte RH | Corte e critério |
|---|---|---|
| Colaboradores ativos / headcount | Pessoas distintas com vínculo válido / total de vínculos ativos no fim do período, incluindo afastados até desligamento efetivo | P. Expor as duas definições quando houver múltiplos vínculos |
| Admissões / desligamentos | Contagem de novos vínculos por admissão / encerramentos por data efetiva | D. Transferência interna só altera lotação |
| Turnover | 100 × (admissões + desligamentos)/2 ÷ média do headcount inicial e final | F. Convenção proposta, filtros idênticos nos dois extremos |
| Absenteísmo | 100 × minutos de ausências computáveis ÷ minutos previstos da escala elegível | F. Configurar motivos e excluir folgas. Sem escala = sem base |
| Horas extras / banco | Soma minutos extras aprovados ÷ 60 / soma algébrica de créditos e débitos vigentes ÷ 60 | F para extras, P para banco. Não somar os dois como horas trabalhadas |
| Férias programadas / afastamentos | Pessoas com intervalos aprovados sobrepostos ao período por classe e dias pela interseção | P. Uma pessoa por grupo, ocultar motivo clínico |
| Certificações próximas ao vencimento | Credenciais exigidas com fim de validade entre corte e horizonte configurado | D. Separar já vencidas e requisitos sem evidência |
| Custos de pessoal por departamento | Proventos e componentes patronais apropriáveis menos duplicações/reembolsos conforme política, com lotação histórica | F. Informar se estimativa ou folha fechada. Excluir desconto do empregado como novo custo |
| Disponibilidade operacional | Oferta em minutos de turno elegível − intervalos indisponíveis − alocações confirmadas, por união de intervalos | P. Sem OS mostrar oferta antes das alocações. Sem qualificação exigida marcar impedimento |

## Materiais

Filtro por local, categoria, dono/contrato, condição, lote, OS ou departamento. Permissão proposta `inventory.reports.read`, mais `inventory.costs.read` para valor, giro/ABC e custo. Custódia individual exige `inventory.custody.read`.

| Indicador | Fórmula e fonte Almoxarifado | Corte e critério |
|---|---|---|
| Valor do estoque próprio | Soma de valor contábil operacional das camadas/pools próprios conciliados às posições | P. Excluir material de terceiros e evitar somar pool + posição |
| Materiais críticos / abaixo do mínimo | Contar SKU/local configurados críticos com disponível abaixo da segurança / abaixo do mínimo | P. Sem política mostrar “Parâmetro ausente” |
| Requisições pendentes / reservas | Contar linhas aprovadas com residual a entregar e somar quantidades por unidade / quantidade reservada ainda aberta | P. Parcial permanece na fila, separação integra reserva |
| Consumo por OS / departamento | Somar quantidades e custos de aplicações efetivas líquidas de compensações por origem e centro | D. Entregas em custódia e transferências excluídas |
| Giro | Custo do consumo próprio no período ÷ valor médio diário do estoque próprio | F. Mesma base de valor e empresa |
| Cobertura | Disponível ÷ consumo médio diário líquido na unidade base | D. Exibir horizonte usado, marcar demanda intermitente e sem consumo |
| Curva ABC | Ordenar por valor consumido, calcular percentual e percentual acumulado, aplicar limites aprovados | F. Parametrizar limites e política de empate por código |
| Acuracidade | 100 × posições contadas dentro da tolerância ÷ posições contadas e reconciliadas | F por inventário, guardar tolerância e abrangência |
| Perdas / sucatas | Somar baixas de perda / saídas classificadas em sucata, em quantidade e valor líquido de compensações | D. Conversão para sucata reutilizável gera saldo próprio de sucata, sem repetir perda econômica |
| Ferramentas emprestadas / cautelas atrasadas | Séries ou unidades com termo aberto / termos com residual e prazo anterior ao corte | P. Distinguir itens e documentos |
| Materiais próximos do vencimento | Quantidade física elegível por lote com validade no horizonte | D. Separar vencidos, sem validade e em quarentena |

## Ordens de serviço

Escopo `os.reports.read` por carteira/cliente autorizado, tipo, responsável, atividade e centro. Para valores exigir `os.costs.read` ou direito comercial/financeiro correspondente. Fontes OS com referências oficiais à integração.

| Indicador | Fórmula e fonte | Corte e critério |
|---|---|---|
| Abertas / em execução / aguardando recursos / concluídas | Abertas = criadas até o corte sem encerramento/cancelamento, demais por estado da última transição. Conclusões técnicas por transição no período | P/D. Estados em execução e espera são subconjuntos de abertas |
| Atrasadas / cumprimento de prazo | Abertas com prazo vencido / 100 × encerradas até prazo acordado ÷ encerradas com prazo | P/F. Mostrar sem prazo à parte e distinguir baseline/revisão |
| Horas previstas / realizadas | Soma de horas de atividades da revisão selecionada / soma de minutos líquidos aprovados ÷ 60 | D. Excluir totalizador de atividade pai quando somar filhas |
| Produtividade | Quantidade produzida aceita ÷ horas produtivas aprovadas, por processo e unidade | F. Evitar agregação de metros com unidades ou tarefas heterogêneas |
| Retrabalho | Minutos aprovados classificados retrabalho ÷ minutos aprovados × 100. Custos marcados separadamente | F. Classe é subconjunto do total |
| Custo previsto / realizado | Soma do baseline aprovado / soma das apropriações únicas confirmadas por origem e componente | P/F. Informar taxa estimada, padrão ou apurada |
| Desvios | Realizado até o corte − previsto para o mesmo avanço. Desvio final = projetado final − orçamento vigente | D. Sem plano por avanço oferecer somente desvio projetado |
| Rentabilidade | Resultado operacional e margem calculados pela base de medição/custo correspondente da [especificação de OS](../modules/service-orders/FUNCTIONAL_SPECIFICATION.md) | F. Exibir custo incompleto ou moeda incompatível como pendência |
| Medições | Soma de linhas do período aprovadas, acumulado e saldo por item contratual | F. Expurgar revisões substituídas e usar diferenças aprovadas |
| Pendências | Contagem de gates/ações abertos por classe, antiguidade e responsável | P. Separar recursos, qualidade, custos, documentos e aceite |

Registro futuro em `module.manifest.ts` com ID, título, permissão e definição e em `registerWidgetProvider`. `DashboardWidgetDataPayload` atual cobre cartões, séries e alertas. Para horas, quantidades e moeda distinta de BRL, evoluir a união de unidades do contrato com compatibilidade ou fornecer nova versão. Privilégio individual verificado antes de calcular cada item, inclusive drill-down e exportação. Inatividade de módulo retira cartões, séries e alertas. Relatórios preservam filtros, fuso, versão e cobertura usados para reprodução.

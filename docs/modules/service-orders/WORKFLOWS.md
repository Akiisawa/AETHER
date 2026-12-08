# Máquina de estados e execução da OS

O tipo define quais gates adicionais se aplicam. A máquina usa somente as transições abaixo. Cada ato grava escopo organizacional, ator autorizado, estado anterior/novo, versão esperada, motivo, data efetiva/registro, checklist e correlação na transação. Usar `os.order.transitioned.v1` como fato geral. Para aprovar, iniciar e encerrar emitir também os contratos específicos do catálogo, com a mesma referência de transição. Consumidor escolhe um fato para cada efeito.

| Origem → destino permitido | Responsável e permissão proposta | Condição de aceite |
|---|---|---|
| Criação → Rascunho → Solicitada | Solicitante, `os.orders.create` / `os.orders.submit` | Identificar cliente/local, tipo e escopo mínimo, gerar número somente uma vez |
| Solicitada → Em análise → Em planejamento | Coordenador, `os.orders.plan` | Classificar risco, tipo, equipe responsável e referências contratuais |
| Em planejamento → Aguardando aprovação | Engenheiro, `os.orders.plan` | Dependências válidas, estimativa, recursos, prazo e entregáveis definidos |
| Aguardando aprovação → Aprovada ou Em planejamento | Gestor, `os.orders.approve` | Alçada e segregação. Aceite congela baseline. Rejeição detalha ajuste solicitado |
| Aprovada → Aguardando recursos ou Liberada. Aguardando recursos → Liberada | Coordenador, `os.orders.release` | Conferir disponibilidade, permissões de trabalho, documentação e recursos críticos. Ausência de evidência bloqueante mantém pendência |
| Liberada → Em execução | Encarregado, `os.orders.start` | Registrar início real e revalidar aptidão, local e liberação no turno |
| Em execução → Pausada. Pausada → Em execução ou Aguardando recursos | Supervisor, `os.orders.supervise` | Motivo, intervalo de paralisação e revalidação para reinício |
| Em execução → Em inspeção. Em inspeção → Em retrabalho ou Aguardando aceite. Em retrabalho → Em inspeção | Supervisor conclui atividade e inspetor decide, `os.orders.supervise` / `os.quality.approve` | Evidência, tolerância e revisão técnica conferidas. Desvio abre tarefa, reinspeção preserva parecer anterior |
| Aguardando aceite → Concluída tecnicamente ou Em retrabalho | Responsável técnico, `os.quality.approve` | Aceite do cliente conforme contrato, entregáveis e inspeções liberados ou devolução motivada |
| Concluída tecnicamente → Encerrada | Gestor, `os.orders.close` | Conferir horas, materiais, reservas, ferramentas, custos, medição, documentação, pendências e exceções autorizadas. Emitir relatório versionado |
| Estados anteriores ao encerramento → Cancelada | Gestor, `os.orders.cancel` | Preservar fatos já realizados, liberar reservas por comando, tratar custódia, custos e compromissos. Guardar justificativa e aceite |
| Encerrada → Em planejamento ou Em retrabalho | Gestor autorizado, `os.orders.reopen` | Motivo e aprovação, nova revisão e gates. Histórico técnico/comercial anterior permanece consultável |

O estado técnico acompanha inspeção e liberação, o comercial acompanha medição/aceite e o financeiro acompanha faturamento/liquidação confirmados pelos donos. Um recebimento financeiro não encerra automaticamente uma OS.

**Percurso de execução.** Supervisor aloca pessoas e registra apontamentos individuais ou lote coletivo com intervalos próprios. OS detecta sobreposições inclusive entre ordens. Aprovar a atividade confirma produção e evidencia documentos/permits usados. OS recebe confirmações do estoque, faz conciliação de custódia e guarda taxa aplicada por hora. RDO referencia essas mesmas fontes. Inspetor assina o parecer. Gestor mede o saldo do item de contrato, com aprovação distinta do autor. Faturamento futuro consome apenas medição aceita e autorizada. Encerramento usa checklist reproduzível mesmo se fornecedor de dados estiver fora do ar: pendências críticas ficam bloqueadas até confirmação ou dispensa formal permitida pelo tipo.

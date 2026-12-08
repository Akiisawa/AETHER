# Ordem de Serviço industrial

Uma OS reúne autorização de executar, plano aprovado, execução, evidências e aceite. O tipo configurável define campos obrigatórios, aprovações, checklist, documentos, modelo de impressão e critérios de fechamento. Oferecer modelos editáveis para fabricação, montagem, manutenção, instalação, caldeiraria, soldagem, usinagem, elétrica, mecânica, automação, engenharia, inspeção, campo, serviço interno, garantia, retrabalho e emergência. Salvar a versão do modelo aplicada.

## Ordem e planejamento

Numeração sequencial por empresa, código, título, cliente/pessoa Core, unidade do cliente, contrato, proposta, pedido do cliente, referência externa, local, equipamento e tag. Registrar descrição e limites do escopo, criticidade/prioridade, centro, responsável técnico, gestor, supervisor, prazo, datas previstas e reais, equipe, orçamento, valor contratado, observações e anexos. OS subordinada referencia principal no mesmo escopo. Impedir ciclos e marcar se resultados são próprios ou consolidados para excluir dupla soma.

Plano contém fases, etapas, atividades/subatividades, dependências sem ciclos, marcos, entregáveis, quantidades/unidades, responsáveis, recursos, horas, prazos e pesos de avanço. Congelar linha de base aprovada. Projeto revisado por alteração técnica, quantidade, prazo, adicional ou aditivo quantifica impactos, guarda justificativa, aceite interno/cliente e data efetiva. Lista, Kanban, calendário e Gantt representam o mesmo plano. Arrastar um cartão solicita a transição permitida pelo servidor.

## Execução, qualidade e aceite

- **Pessoas e horas.** Alocar por OS ou atividade, intervalo, fuso, local e requisitos efetivos. Com RH consultar equipe, disponibilidade, especialidade, aptidão e qualificações. Sem RH, ficha operacional mínima, especialidade declarada e evidências conferidas por responsável. Dados desconhecidos exigem avaliação. Apontamento individual/coletivo explode em linhas por recurso, início/fim, intervalo, produtividade, deslocamento, paralisação, retrabalho, motivo, possível extra e aprovação. Apropriar minutos líquidos sem sobreposição. Extra trabalhista requer validação pelo RH.
- **Materiais e equipamentos.** Planejar quantidades, custo e data. Requisitar, acompanhar separado/reservado/entregue/consumido/devolvido/perdido por contrato do estoque. Para ferramenta ou máquina prever disponibilidade, reserva, retirada, guarda, horas, locação, condição, inspeção, calibração, devolução e pendência. Sem estoque registrar informação e comprovante locais, com origem manual. A OS não tem livro de estoque.
- **RDO.** Registro por frente, dia e revisão contém equipe presente, apontamentos referenciados, atividades, quantidades, horas, materiais, equipamentos, ocorrências, impedimentos, paralisações, fotos e próximos trabalhos. Supervisor revisa, cliente aceita quando requerido. PDF inclui versão e autor, preservando a versão assinada. Vincular horas existentes evita reapontamento no RDO.
- **Documentação.** Desenhos, projetos/CAD, especificações, memoriais, procedimentos, certificados, laudos, fotos, ART quando aplicável, contratos e evidências com código, revisão, vigência, ACL e aprovação. Execução registra a revisão específica adotada.
- **Qualidade e segurança.** Checklist por atividade, inspeção com critério, tolerância, unidade, valor observado, ensaio, evidência e parecer. Desvio abre não conformidade, ação e reinspeção. APR, permissão de trabalho, EPI e qualificação por risco, responsáveis e validade. Liberação técnica depende de profissional habilitado e gates definidos. Preparar porta para parecer de Qualidade/SST especializado.
- **Medição.** Itens contratuais por quantidade, etapa, percentual, homem-hora, hora-máquina, preço global ou unitário. Medições parciais/mensais referenciam evidências e revisão vigente. Saldo = contratado vigente − acumulado aprovado. Aditivo aprovado altera limite futuro. Distinguir medição técnica, aceite comercial, faturamento e recebimento.

## Custos e rentabilidade da OS

| Medida | Fonte e cálculo por moeda e corte |
|---|---|
| Previsto | Quantidades/horas da linha de base × preços/taxas previstos, mais indiretos planejados. Separar revisão atual do plano original |
| Comprometido em aberto | Valores autorizados de pedidos, reservas e serviços ainda sem apropriação realizada. Abater a parte convertida em realizado pelo mesmo ID de origem |
| Realizado | Somar linhas únicas de horas aprovadas × taxa congelada, consumos/perdas de estoque, horas de máquina, locação, serviços de terceiros e despesas aprovadas. Incluir transporte, combustível, alimentação, hospedagem, deslocamento, retrabalho e rateio indireto documentado |
| Estimado para concluir | Compromissos remanescentes aplicáveis + previsão de trabalho restante ainda sem compromisso. Identificar fonte e data da última revisão |
| Custo final projetado, desvio | Realizado + estimado para concluir. Desvio projetado = custo final projetado − orçamento vigente. Exibir também diferença contra baseline original |
| Contratado, medido, faturado, recebido | Contrato e aditivos aprovados, somatório de medições aceitas, documentos emitidos confirmados, liquidações financeiras confirmadas. Estados independentes |
| Resultado e margem operacional | Na base gerencial proposta, receita medida aprovada do período − custo apropriado correspondente. Margem = resultado/receita medida × 100. Receita zero produz “Sem base”. Identificar regime, moeda, custos incompletos e data de corte. Resultado projetado usa contratado vigente − custo final projetado |

Separar dimensões de natureza e motivo: custo de retrabalho etiquetado é subconjunto do realizado. Salário e custo padrão podem divergir do realizado apurado. Se os fatos não estiverem disponíveis, exibir cobertura e aceitar ajuste rastreado. Consolidar pai/filhas uma vez por fato. Homologar política de reconhecimento gerencial com controladoria.

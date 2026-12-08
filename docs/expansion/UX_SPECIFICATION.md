# Experiência de operação no AETHER

Reusar `packages/ui/src/styles/tokens.css`, marcas em `packages/ui/src/brand`, `DataTable`, `Primitives`, overlays/KPIs e `ObsidianChart`. Preservar preto/grafite, emblema oficial DOT, marca AETHER, tipografia e shell de `apps/web/src/components/AppShell.tsx`. O catálogo de navegação vem do manifesto, e as páginas precisam de rotas reais no `App.tsx`. Validar permissão e módulo na rota e no backend.

## Áreas de trabalho

| Área | Navegação, dados visíveis e ação principal |
|---|---|
| RH | Resumo de pendências e indicadores → diretório pesquisável → perfil por abas “Identificação”, “Contrato”, “Lotação e equipe”, “Jornada”, “Férias e afastamentos”, “Qualificações”, “Documentos”, “Benefícios” e “Histórico”. Folha por competência com totais, divergências e demonstrativo. Organograma, equipes, escalas e portal próprio têm rotas contextualizadas. Remuneração e saúde carregadas apenas sob autorização |
| Almoxarifado | Resumo, materiais, saldos por local/proprietário/condição, recebimentos, requisições, reservas, separações, entregas, consumos, devoluções, transferências e livro. Área de ferramentas/cautelas/EPI, inventários, reposição e relatórios. Do saldo abrir movimentos que o compõem no mesmo corte. De uma entrega abrir devolução pré-preenchida |
| OS | Painel, lista, Kanban, calendário e cronograma/Gantt. Assistente de criação por tipo. Cabeçalho da central exibe número, cliente, título, status, prioridade, prazo, responsável, progresso e ações permitidas. Abas “Plano”, “Atividades”, “Equipe e horas”, “Materiais e ferramentas”, “RDO”, “Documentos”, “Qualidade e segurança”, “Custos”, “Medições”, “Histórico” e “Encerramento”. Mostrar indicadores técnicos, comerciais e financeiros com sua data de corte |
| Operação no terminal | Campo de leitura sempre focalizado. Escanear requisição/termo → posição e material → quantidade e destinatário → confirmar e imprimir recibo/etiqueta. Por teclado, leitor USB ou câmera autorizada, com busca incremental por código, descrição e atributos. Em devolução ler entrega original, mostrar residual e condição. Imprimir rótulo por material/lote/posição, permitir reimpressão sem novo fato |

**Estados e acessibilidade.** Toda ação traz verbo e consequência, confirmação adicional para estorno/encerramento e resumo do que foi registrado. Exibir “Disponível para esta OS”, “Em custódia da equipe”, “Aguardando confirmação do almoxarifado”, “Inspeção pendente” e “Sem dados para o período”. Mostrar saldo disponível e unidade ao digitar quantidade. Bloquear envio repetido com mesma chave até obter recibo. Se a conexão cair, distinguir rascunho local de confirmação no servidor. Status inclui texto/ícone além da cor. Permitir navegação por teclado, foco visível e devolvido ao fechar modal, rótulo de campo, anúncio de erro/leitura, contraste mensurado e alvo acessível em tela pequena. Resumos e itens críticos continuam legíveis em tablet e impressão. Datas locais, BRL, unidades e separador decimal em pt-BR, entrada traduzida para formato canônico na API.

**Fluxo de erro.** Para saldo alterado por outro operador, manter leitura e quantidade solicitada, mostrar saldo atualizado e permitir reduzir ou reservar o restante. Para qualificação ausente, mostrar requisito/validade e ação de replanejar. Exibir protocolo para falha inesperada. Nunca exibir stack, código interno de estado ou segredo na tela. Sem permissão específica ocultar custo, detalhes médicos e exportação inclusive nas respostas do servidor.

## Personas e critérios para observação em campo

| Persona e dispositivo | Informação/tarefa mais frequente | Permissão e atalho | Atrito a resolver e percurso ideal |
|---|---|---|---|
| Diretor, desktop/tablet | Margem/desvio, prazo e capacidade por empresa | Indicador agregado → OS autorizada | Evitar misturar receita medida e recebida. Período e base visíveis |
| Gestor RH, desktop | Disponibilidade, folha e afastamentos | Aprovar na fila de seu escopo | Filtrar divergências e comparar revisões antes de assinar |
| Analista RH, desktop | Admissão, documentos, férias | Cadastrar vínculo e usar checklist | Encontrar pessoa existente sem repetir cadastro, alternar abas mantendo rascunho |
| Engenheiro, desktop/tablet | Escopo, baseline, desenho vigente e medição | Criar revisão e anexar evidência | Comparar impacto no plano e publicar revisão ligada à execução |
| Coordenador, desktop | Recursos faltantes, conflitos de alocação | Replanejar no cronograma | Ver janela, impedimento e substitutos autorizados no próprio plano |
| Supervisor, tablet | Horas realizadas, riscos e RDO | Aprovar lote com exceções sinalizadas | Conferir 480 minutos distribuídos nas OS sem redigitar jornada |
| Encarregado, celular/tablet | Trabalho do turno, material e equipe | Requisitar e registrar produção | Abrir atividade do dia e enviar um lote com validação por pessoa |
| Colaborador, celular | Próximo turno, registro individual, comprovante | Enviar apontamento próprio e confirmar recebimento | Selecionar OS já atribuída e receber protocolo |
| Almoxarife, terminal/leitor | Fila de separação, local, lote, proprietário | Entregar, devolver, cautelar e imprimir | Scanner mantém foco, retorno usa entrega e residual, sem navegar ao catálogo |
| Inspetor, tablet | Desenho usado, tolerância e pendência | Registrar parecer e reinspeção | Abrir checklist na atividade e anexar foto no mesmo fluxo |
| Financeiro, desktop | Títulos, medição e referência de conciliação | Pré-visualizar lote, aprovar e abrir origem | Distinguir compromisso, custo, faturamento e liquidação |
| Auditor, desktop | Rastreabilidade e decisões por corte | Consulta e exportação autorizadas | Navegar OS → consumo → lote e inverso, incluindo correções e aprovadores |

Homologar em tarefas reais com usuário da persona, toque e teclado. Medir conclusão sem auxílio, tentativas repetidas e tempo entre leitura e confirmação. Aceite proposto: da requisição já aberta o almoxarife finaliza a entrega em uma tela com validação e recibo, e o supervisor aprova um RDO partindo da OS sem perder o turno selecionado.

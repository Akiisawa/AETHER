# Almoxarifado industrial

O operador recebe, localiza e entrega quantidades por material, unidade base, posição, lote/série, proprietário e contrato. Cada confirmação informa a data efetiva, quem a registrou e quais posições ou responsabilidades mudaram. Consultas devem responder “quanto está disponível para esta OS?” e “onde foi aplicado este lote?”. Toda quantidade materializada deve ser reproduzível a partir do livro.

## Catálogo, locais e proveniência

Matéria-prima, consumível, componente, reposição, ferramenta retornável, equipamento, EPI, material em campo, sobra, retalho e sucata têm políticas distintas. Registrar código, SKU, barras/QR, família/grupo/categoria, marca, fabricante, modelo, referência, unidades de compra/estoque/consumo e conversões por material, peso, dimensões, criticidade, limites, reposição, fornecedores, fotos, certificados e situação. Um atributo por categoria define tipo, unidade, obrigatoriedade e faixa: por exemplo diâmetro, espessura, comprimento, liga, norma, pressão, rosca, acabamento, classe, tensão, potência e temperatura. Pesquisa por intervalo numérico e unidade normalizada. Congelar o fator usado na transação.

Endereço hierárquico com níveis configuráveis: empresa, filial, almoxarifado, área, corredor, estante, prateleira, posição e compartimento. Registrar mudança de código, uso e responsável. Permitir obra, central, móvel, veículo, campo, terceiros e áreas de inspeção, retorno, quarentena, expedição e sucata. Cada dimensão inclui titularidade própria, cliente, consignação, terceiro, aluguel, comodato ou custódia, com contraparte e contrato de aplicação. Transferir de endereço preserva propriedade. Separar estoque próprio valorizado de materiais guardados para um cliente.

## Livro, saldos e custeio

Para uma chave K (tenant, empresa, filial/local, material, unidade base, proprietário, contrato, lote/série e condição), cada fato confirmado contém linhas assinadas. Receber ou consumir cruza a fronteira física. Transferir entre posições inclui duas pernas de igual quantidade. Enviar para obra gera perna de trânsito, baixa na origem e nova recepção no destino. Entrega à equipe transfere para posição de custódia, preservando o físico total controlado. Reservar e liberar afetam compromisso de disponibilidade. Bloqueio, quarentena e liberação de qualidade transferem condição sem alterar o total físico. Perda, avaria, transformação em sucata, retorno, remessa e estorno têm tipos e motivos próprios.

| Medida no corte t | Definição sem dupla contagem |
|---|---|
| Físico | Soma das pernas físicas efetivas até t no perímetro consultado. No total corporativo incluir cada posição, trânsito e custódia exatamente uma vez |
| Reservado | Quantidade ainda vinculada e não entregue em estoque elegível. Separação é subestado da reserva |
| Bloqueado / quarentena | Quantidades em condições mutuamente exclusivas. Quarentena aguarda parecer. Bloqueado tem impedimento administrativo/técnico |
| Em trânsito / sob custódia | Saldos nas posições virtuais respectivas, vinculados a remessa ou termo. Fora das posições elegíveis para nova retirada |
| Disponível | Físico em posições liberadas e condição elegível para o contrato menos reserva ativa sobre esse mesmo conjunto |
| Comprometido | Demanda aprovada ainda não entregue, reservada + pendência aprovada sem reserva. Exibir as duas parcelas |
| Previsto no horizonte | Disponível hoje + entradas confirmadas elegíveis até a data − demanda futura ainda não descontada (inclui compromissos sem reserva). Exibir origem e incerteza de previsão |

Proposta de média móvel por empresa/material/propriedade no conjunto valorizável, com rastreio de lote. Valor da entrada = aquisição + frete + seguro + despesas e tributos não recuperáveis − descontos − tributos recuperáveis já incluídos no preço. Ratear acessórios por critério documentado (peso, quantidade ou valor), atribuir resíduo à linha determinística. Nova média = (valor anterior + custo da entrada)/(quantidade anterior + entrada). Com 10 unidades a R$ 10 e mais 10 a R$ 14, o custo médio é R$ 12. Saída de 5 apropria R$ 60 e deixa R$ 180. Transferência conserva valor. Baixa total absorve o resíduo. Devolução e estorno referenciam custo original. Preservar sequência de valorização e rejeitar lançamento tardio em período fechado até aprovação de ajuste. Material alheio não compõe o valor próprio. Regra contábil, pool de média e tributação dependem de aprovação.

## Operação e reposição

- Recebimento com pedido de compra, sem pedido, parcial, de cliente ou retorno. Conferir documento, quantidade e especificação, lote, série, corrida, fabricação, validade e certificado. Aceitar parcialmente, rejeitar ou enviar a quarentena, com histórico e divergência. Sem Compras/Fiscal registrar número e emitente externos. Sem NF validada, mostrar situação documental pendente.
- Requisição por OS, departamento, projeto, centro, produção, manutenção ou pedido interno. Prioridade, autorização, reserva por lote/local, prazo de expiração, separação, entrega total ou parcial e cancelamento só do aberto. Na guarda da equipe, distinguir consumido, devolvido, perdido e pendente. Relacionar entrega, aplicação e condição da devolução.
- Ferramenta individual por patrimônio/série e coletiva por quantidade. Reserva, retirada com termo e assinatura, devolução, transferência de responsável, manutenção, inspeção, calibração, avaria e extravio. Ficha de EPI com CA, fabricante, modelo, tamanho, lote, validade, troca, devolução e confirmação do recebedor. Prazo de CA e validade física são dados distintos. Pendências geram alertas.
- Inventário geral, rotativo, por categoria ou localização. Abrir corte por posição, registrar contagem cega e recontagem independente, investigar diferença, aprovar ajuste compensatório e encerrar com relatório. Operações em outras posições continuam. Rastrear lote/corrida para trás até origem e para frente até OS, cliente e documentos.
- Reposição calcula demanda média em unidade base, prazo e segurança. Ponto de reposição = consumo médio diário × prazo + segurança. Exibir disponibilidade, comprometido, entradas confiáveis e tendência. Sugestão = máximo(0, alvo máximo − projetado no prazo), arredondada a múltiplo de compra. Sem consumo conhecido mostrar “Sem histórico” e pedir análise manual. Compras futuro recebe sugestão aprovada. Permitir exportar necessidades e registrar andamento externo.

# Aceite do Almoxarifado

| Caso | Exercício | Resultado verificável |
|---|---|---|
| AL-01 | Receber 2 caixas de 12 peças com nota/pedido externos, uma caixa em quarentena | Físico 24, liberado 12. Após inspeção aceita, disponível 24. Livro explica ambas as condições e fator 12 |
| AL-02 | Em PostgreSQL com dois clientes, reservar 7+7 sobre disponível 10. Repetir para retirada e reserva versus retirada | Exatamente uma confirmação integral, nenhuma dimensão negativa. Falha de transação deixa livro, valor e eventos coerentes |
| AL-03 | Aprovar 10, reservar 6, entregar 4 e consumir 3 | Pendente de atendimento 6, reserva aberta 2, custódia 1. Repetição do comando mantém os valores. Cancelar apenas o aberto |
| AL-04 | Devolver a unidade remanescente e tentar outra devolução da mesma entrega | Uma devolução efetiva, outra rejeitada. Referência e custo de origem preservados |
| AL-05 | Cortar a barra do exemplo e investigar pelo lote ou pela OS | Aplicados 4 m/R$ 40, retorno 2 m/R$ 20, toda a cadeia bidirecional ligada ao fabricante, certificado e cliente |
| AL-06 | Requisitar do cliente B material do cliente A no mesmo endereço | Reserva rejeitada, saldo próprio e valor patrimonial próprios independentes. Remessa entre filiais via trânsito conserva titular |
| AL-07 | Retirar ferramenta serializada duas vezes, transferir custódia e informar avaria | Uma custódia ativa por série. Histórico de assinaturas, bloqueio até inspeção, nenhuma apropriação como consumível |
| AL-08 | Entregar EPI com CA, tamanho, lote e aceite, substituir e desligar recebedor | Ficha contém entregas ligadas, histórico consultável com permissão, sem alteração salarial |
| AL-09 | Contagem cega difere do corte durante outra operação | Movimento bloqueado na posição congelada ou conciliado ao corte. Recontagem e aprovador distinto precedem ajuste |
| AL-10 | Simular média 10×10 + 10×14, consumir 5, estornar e recomputar | Custo unitário 12, saída 60, estorno recompõe valor e quantidade. Reconstrução a partir do livro igual à projeção |
| AL-11 | Interromper transferência, repetir comando e processar devolução parcial | Zero pernas órfãs, um documento efetivo por chave, trânsito residual explicável. Sem conta a pagar pelo consumo |
| AL-12 | Produto crítico abaixo de segurança sem módulo Compras | Sugestão exportável traz unidade, múltiplo, prazo e origem. Quantidade sugerida não altera saldo ou pedido real |

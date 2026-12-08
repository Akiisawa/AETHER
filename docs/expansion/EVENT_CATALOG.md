# Catálogo de eventos de domínio

Em `packages/contracts/src/events.ts` o nome segue `dominio.entidade.acao.vN`. Em `packages/event-bus/src/outbox-event-bus.ts`, `publishInTransaction` valida envelope e payload quando o tipo tem schema registrado. O registro atual tem quatro schemas, e a versão padrão é 1. Exigir schema registrado para os novos tipos industriais e verificar consistência entre versão numérica e sufixo. Segue o perfil de entrega aplicável **a cada linha** das tabelas.

- **Contexto e validação comum.** Envelope real com id UUID, type, version, tenantId, companyId e branchId opcionais no contrato legado, occurredAt UTC, sourceModule, correlationId, causationId e metadata. Para os novos fatos exigir empresa e filial quando a origem for local. IDs abaixo são UUID, datas têm calendário válido, intervalos são crescentes, valores/quantidades decimais são strings com moeda/unidade definida. Validar no produtor e consumidor, inclusive proprietário da origem. Eventos novos carregam ID do agregado, versão crescente da decisão, data efetiva e linha de origem quando aplicável.
- **Idempotência e atomicidade.** Publicar na transação do fato. O destino confirma projeção e `processed_events` na mesma transação, chave única (tenant, consumer_module, event_id). A última coluna identifica o documento para reconciliação e a chave de **negócio**, que também impede repetir efeito com outro event_id. Usar subchaves por linha/componente quando uma origem produz vários efeitos.
- **Falhas e reentrega.** O bus atual seleciona pendentes/falhos com `FOR UPDATE SKIP LOCKED`, marca PROCESSING e aplica backoff exponencial limitado a 300 s, com máximo por evento e DLQ. Replay autorizado reutiliza o ID da outbox. Proposta P0 para os novos contratos: posse com prazo/geração, alerta de atraso e fila de revisão de payload incompatível. Erro transitório tenta novamente. Duplicata equivalente confirma sem novo efeito. Conflito de conteúdo ou revisão ausente exige reconciliação no proprietário. Um módulo desligado recupera lacunas por corte aprovado, pois o despacho pode pular a assinatura inativa.
- **Compatibilidade.** Preservar todos os campos e significado de v1 existente. Em mudança incompatível introduzir nova versão, consumidor apto a ambas, período de coexistência e uma chave comum de efeito. Descontinuar somente após inventário de consumidores e verificação de replay. Sem salário, diagnóstico ou imagens nos novos eventos operacionais. Dashboards leem projeções autorizadas, mesmo quando um evento apenas as invalida.

## Contratos existentes, versão 1

| Tipo e produtor | Consumidor efetivo ou previsto | Payload e validação específica | Referência para conferir |
|---|---|---|---|
| `hr.employee.created.v1` · RH | Sem assinatura operacional nativa identificada, acesso limitado em integração | employeeId, personId, employeeCode, fullName, departmentId?, costCenterId?, positionTitle, hireDate, baseSalary e status. Identificadores, valor decimal e enum do schema existente | Vínculo/matrícula. Restringir o payload v1 com salário. Propor abaixo v2 para novos consumidores |
| `hr.payroll.approved.v1` · RH | Financeiro | payrollRunId, referenceMonth, dueDate, currency, totalGrossAmount, totalDeductionsAmount, totalNetAmount, totalEmployerChargesAmount, employeeCount, costCenterBreakdown com centro/nome/valores/contagem. Validar consistência com folha aprovada | Folha × título `hr:payroll:<id>`, valor e moeda |
| `finance.payable.approved.v1` · Financeiro | Disponível para assinantes autorizados | payableId, documentNumber, vendorName, amount, currency, dueDate, sourceModule e externalReference anuláveis | Decisão de aprovação × título |
| `finance.payment.completed.v1` · Financeiro | RH para título de folha | payableId, documentNumber, paidAmount, currency, paidAt, bankAccountId, sourceModule, externalReference. Conferir origem e valor no destino | Título/baixa × folha liquidada |

## Novos contratos propostos

Em cada linha a primeira parte do nome identifica o domínio produtor: `hr` = human-resources, `inventory` = Almoxarifado, `os` = service-orders, `finance` = Financeiro. A referência na última coluna inclui tenant e empresa. “OS” como consumidor recebe apenas projeções do seu escopo.

| Evento/versão | Consumidores | Payload específico, além do perfil comum | Guarda e referência de reconciliação |
|---|---|---|---|
| `hr.employee.created.v2` | OS, Almoxarifado | employeeId, displayName, hireDate, teamId?, operationalStatus | Vínculo vigente, chave employeeId/admissão. Uso para vincular referência mínima |
| `hr.employee.terminated.v1` | OS, Almoxarifado | employeeId, effectiveDate | Encerrar disponibilidade e abrir alerta se houver termo. Vínculo/revisão |
| `hr.leave.recorded.v1` | OS | leaveId, employeeId, startsAt, endsAt, decision | Só indisponibilidade autorizada. Pedido e revisão governam agendamento, cancelamento ou retorno |
| `hr.qualification.updated.v1` | OS | credentialId, employeeId, requirementCode, validFrom, validUntil?, verdict | Revalidar janela inteira. Credencial/revisão contra matriz do RH |
| `hr.assignment.changed.v1` | OS, Almoxarifado | employeeId, teamId?, locationRef?, effectiveDate | Lotação vigente, disparar revisão de alocações, vínculo/revisão |
| `inventory.material.received.v1` | OS quando vinculada, projeções | receiptLineId, movementId, materialId, lotId?, ownerRef, quantity, unit, condition, locationId | Recebimento efetivo positivo, conferir perna de entrada |
| `inventory.material.reserved.v1` | OS | reservationId, requestLineId, stockKeyId, quantity, unit, expiresAt | Reserva ativa, conferir saldo reservado sem alterar físico |
| `inventory.reservation.released.v1` | OS | reservationId, releasedQuantity, unit, reasonCode | Liberação parcial limitada ao residual, conciliar decisão da reserva |
| `inventory.material.picked.v1` | OS | pickingLineId, reservationId, quantity, unit | Separação ≤ reserva, conferir lista da posição |
| `inventory.material.delivered.v1` | OS | deliveryLineId, requestLineId, movementId, custodianRef, lotId?, quantity, unit | Origem/destino e aceite, conferir saldo sob custódia |
| `inventory.material.consumed.v1` | OS, controladoria | consumptionLineId, deliveryLineId, movementId, orderId?, activityId?, quantity, unit, valuationRef | Consumo ≤ guardado, conciliar movimento e custo por componente. Valor acessado por porta autorizada |
| `inventory.material.returned.v1` | OS | returnLineId, deliveryLineId, movementId, quantity, unit, condition, cutOutputId? | Devolução ≤ residual, conferir entrega e eventual retalho |
| `inventory.tool.withdrawn.v1` | RH, OS | termLineId, assetId, receiverRef, orderId?, dueAt, condition | Uma guarda ativa por série, termo e perna de transferência |
| `inventory.tool.returned.v1` | RH, OS | termLineId, returnId, assetId, condition, inspectionRequired | Conferir retirada e aceite da devolução, retorno/linha |
| `inventory.ppe.issued.v1` | RH, OS se necessário | issueId, recipientRef, materialId, lotId, quantity, acknowledgmentRef | Ficha original com confirmação, reconciliação por issueId |
| `inventory.stock.adjusted.v1` | Controladoria, OS afetada | movementId, stockKeyId, deltaQuantity, unit, cause, approvalRef, originalMovementId? | Delta assinado, evidência/autoridade para ajuste, perda ou estorno. Conferir livro e fato compensado |
| `os.order.created.v1` | Projeções, Dashboard | orderId, number, typeId, openedAt | Número único, ordem e primeira revisão |
| `os.order.transitioned.v1` | Projeções operacionais | orderId, transitionId, from, to, reasonCode | Aresta da máquina permitida, conferir histórico da OS |
| `os.order.approved.v1` | Planejamento, Dashboard | orderId, transitionId, baselineId, approvedAt | Revisão congelada e aprovador, decisão única |
| `os.order.started.v1` | Planejamento, Dashboard | orderId, transitionId, startedAt | Liberação válida, início real da ordem |
| `os.activity.completed.v1` | Qualidade/projeções | orderId, activityId, completionId, producedQuantity?, unit?, evidenceRef | Critério físico atendido, conferir conclusão e RDO |
| `os.time.approved.v1` | RH para conciliação, custos OS | orderId, activityId, timeEntryId, resourceRef, minutes, rateSnapshotId? | Minutos aprovados positivos sem sobrepor, chave apontamento/revisão |
| `os.measurement.approved.v1` | Faturamento/Financeiro autorizados | measurementId, orderId, revision, contractItemRefs, amount, currency, acceptanceRef | Conferir saldo contratual e parcelas de origem. Encaminhar para faturamento sob autorização |
| `os.order.closed.v1` | Dashboard, controladoria | orderId, transitionId, closureRevision, evidenceRef, asOf | Gates fechados, conciliar relatório final e reaberturas |
| `finance.payment.reversed.v1` | RH, OS se houver vínculo | reversalId, payableId, originalSettlementId, amount, currency, sourceRef | Exigir estorno efetivo do razão. Revisar situação da obrigação na origem, sem reabrir cálculo salarial automaticamente |

Eventos de ferramenta, EPI e materiais podem trazer referência de OS nula em uso departamental. Para atestar reconstrução, selecionar por empresa e corte, comparar IDs, revisões, quantidades e somas com consulta pública do produtor, documentar lacunas, refazer projeção em área temporária e promover apenas após reconciliação.

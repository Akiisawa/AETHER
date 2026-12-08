# 05. Contratos de Eventos e Integração entre Módulos

## Envelope Padrão de Evento (`DomainEventEnvelope`)

Todo evento publicado no AETHER Event Bus deve obedecer ao contrato validado por Zod em `@aether/contracts`:

```json
{
  "id": "01960a1b-4c5d-7000-8000-000000000001",
  "type": "hr.payroll.approved.v1",
  "version": 1,
  "tenantId": "01960a1b-0000-7000-8000-000000000000",
  "companyId": "01960a1b-1111-7000-8000-000000000000",
  "branchId": null,
  "occurredAt": "2026-12-08T03:00:00.000Z",
  "sourceModule": "human-resources",
  "correlationId": "corr-01960a1b-9999",
  "causationId": "cmd-approve-payroll-42",
  "payload": {},
  "metadata": {
    "actorUserId": "01960a1b-2222-7000-8000-000000000000",
    "schemaVersion": "1.0.0"
  }
}
```

---

## Catálogo de Eventos Implementados (v1)

### 1. `hr.employee.created.v1`
- **Produtor:** `human-resources`
- **Consumidores opcionais:** `dashboard`, `documents`, `workflow`
- **Payload:** `{ employeeId, personId, employeeCode, fullName, departmentId, costCenterId, positionTitle, hireDate, baseSalaryCents, status }`

### 2. `hr.payroll.approved.v1`
- **Produtor:** `human-resources`
- **Consumidores opcionais:** `finance`, `dashboard`, `accounting`
- **Payload:**
  ```json
  {
    "payrollRunId": "uuid",
    "referenceMonth": "2026-12",
    "dueDate": "2027-01-05",
    "currency": "BRL",
    "totalGrossAmount": "48500.0000",
    "totalDeductionsAmount": "9215.0000",
    "totalNetAmount": "39285.0000",
    "totalEmployerChargesAmount": "13580.0000",
    "employeeCount": 8,
    "costCenterBreakdown": [
      { "costCenterId": "uuid", "costCenterName": "Engenharia", "netAmount": "24000.0000", "employerCharges": "8400.0000" }
    ]
  }
  ```

### 3. `finance.payable.approved.v1`
- **Produtor:** `finance`
- **Consumidores opcionais:** `dashboard`, `workflow`
- **Payload:** `{ payableId, documentNumber, vendorName, amount, currency, dueDate, sourceModule, externalReference }`

### 4. `finance.payment.completed.v1`
- **Produtor:** `finance`
- **Consumidores opcionais:** `human-resources`, `procurement`, `dashboard`, `accounting`
- **Payload:** `{ payableId, paidAmount, currency, paidAt, bankAccountId, sourceModule, externalReference }`
- **Efeito no RH (quando ativo):** Quando `sourceModule === "human-resources"` e `externalReference` referencia `payrollRunId`, o RH atualiza o status financeiro da folha (`SETTLED`) e registra auditoria, de forma 100% idempotente.

---

## Fluxo de Integração Histórica Controlada (Cenário B)

Quando um cliente utiliza apenas o módulo **Recursos Humanos** por meses e habilita posteriormente o módulo **Financeiro**:

1. **Nenhuma criação retroativa automática ocorre** na ativação do Financeiro.
2. O usuário autorizado acessa **Financeiro → Integração Histórica (RH)** ou chama:
   - `POST /api/v1/finance/integrations/hr/preview` com `{ startMonth, endMonth, companyId }`.
3. O Financeiro consulta o contrato público `hr-historical-export` (via Capability Registry), cruza os `payrollRunId` com os títulos já existentes (`external_reference`) e retorna:
   - Folhas elegíveis para importação;
   - Duplicidades detectadas (bloqueadas automaticamente);
   - Inconsistências (ex.: folha sem centro de custo mapeado ou valor zerado).
4. O usuário seleciona as folhas desejadas, define `categoryId`, `bankAccountId` e opcionalmente um mapeamento de centros de custo, e confirma via `POST /api/v1/finance/integrations/hr/commit`.
5. A importação executa em transação única, cria os títulos `OPEN`/`APPROVED` com `externalReference = hr:payroll:<id>`, grava o lote em `integration.historical_reconciliations` e registra auditoria completa com relatório de resultados.

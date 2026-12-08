# Especificação Funcional do Módulo: Recursos Humanos (`human-resources`)

1. **Objetivos:** Gerir o ciclo de vida completo de colaboradores, cargos, contratos, jornadas, férias/afastamentos e folha de pagamento com precisão decimal e independência total de outros módulos.
2. **Personas:** Diretor de Gente & Gestão, Analista de Departamento Pessoal, Gestor de Área, Colaborador.
3. **Entidades:** `Position` (`hr.positions`), `Employee` (`hr.employees`), `EmploymentContract` (`hr.employment_contracts`), `AttendanceRecord` (`hr.attendance_records`), `LeaveRequest` (`hr.leave_requests`), `PayrollRun` (`hr.payroll_runs`), `PayrollItem` (`hr.payroll_items`).
4. **Relacionamentos:** `Employee` referencia `core.people` (obrigatório), `core.departments`, `core.cost_centers`, `hr.positions` e opcionalmente `identity.users`; `PayrollRun` agrega `PayrollItem` por colaborador.
5. **Regras de Negócio:**
   - Um colaborador pode existir sem conta de usuário no sistema; um usuário pode existir sem vínculo de colaborador.
   - Não permitir duas folhas ativas (`DRAFT`/`CALCULATED`/`APPROVED`/`CLOSED`) para a mesma empresa e mês de referência (`YYYY-MM`).
   - Cálculo de folha utiliza aritmética decimal exata (`Money` BigInt) para salário base, INSS progressivo, IRRF, FGTS (8%) e encargos patronais (20% INSS patronal + 8% FGTS = 28% provisão padrão configurável).
   - Aprovação da folha exige estado `CALCULATED`, gera evento `hr.payroll.approved.v1` no Transactional Outbox e congela os itens calculados.
   - Desligamento (`TERMINATED`) encerra contrato ativo, preserva todo o histórico e impede novas férias/folhas futuras para o colaborador.
6. **Estados Possíveis:**
   - Colaborador: `ACTIVE`, `ON_LEAVE`, `TERMINATED`
   - Férias/Afastamento: `PENDING`, `APPROVED`, `REJECTED`, `CANCELLED`
   - Folha: `DRAFT`, `CALCULATED`, `APPROVED`, `SETTLED`, `CANCELLED`
7. **Transições Permitidas:**
   - Colaborador: `ACTIVE ↔ ON_LEAVE`, `ACTIVE/ON_LEAVE → TERMINATED`
   - Férias: `PENDING → APPROVED | REJECTED | CANCELLED`, `APPROVED → CANCELLED`
   - Folha: `DRAFT → CALCULATED → APPROVED → SETTLED`, `DRAFT | CALCULATED → CANCELLED`
8. **Casos de Uso:** Admitir colaborador, atualizar cargo/salário, desligar colaborador, registrar ponto/banco de horas, solicitar e aprovar férias/licenças, abrir/calcular/aprovar/cancelar folha, consultar indicadores (turnover, absenteísmo, custo médio), exportar histórico de folhas via contrato público.
9. **Permissões:** `hr.employees.read`, `hr.employees.create`, `hr.employees.update`, `hr.employees.terminate`, `hr.leaves.read`, `hr.leaves.create`, `hr.leaves.approve`, `hr.attendance.read`, `hr.attendance.create`, `hr.payroll.read`, `hr.payroll.manage`, `hr.payroll.approve`, `hr.analytics.read`.
10. **Validações:** CPF válido, salário positivo decimal, datas coerentes (`endDate >= startDate`), mês de referência `YYYY-MM`, transições de estado estritas.
11. **Eventos:** Publica `hr.employee.created.v1` e `hr.payroll.approved.v1`; consome opcionalmente `finance.payment.completed.v1` (marca folha como `SETTLED` de forma idempotente).
12. **Contratos:** Fornece `employee-directory`, `payroll-management`, `hr-historical-export`; consome opcionalmente `financial-cost-centers`.
13. **APIs:** `/api/v1/hr/employees`, `/positions`, `/leaves`, `/attendance`, `/payrolls`, `/analytics`.
14. **Interfaces:** Diretório de Colaboradores (busca, filtros por departamento/status, drawer detalhado com contrato e histórico), Gestão de Férias e Afastamentos (fila de aprovação), Motor de Folha de Pagamento (criação, cálculo detalhado por colaborador, aprovação com confirmação e rastreamento de liquidação financeira), Indicadores de RH.
15. **Indicadores:** Colaboradores Ativos, Folha Mensal Líquida/Bruta, Custo Total com Encargos, Taxa de Turnover, Absenteísmo, Solicitações de Férias Pendentes.
16. **Relatórios:** Resumo analítico de folha por centro de custo e exportação CSV de colaboradores e folhas.
17. **Integrações Opcionais:** `finance` (envio de folha aprovada e retorno de liquidação), `dashboard` (widgets executivos), `documents` (dossiê).
18. **Dependências Obrigatórias:** `core`.
19. **Tratamento de Erros:** Erros de domínio tipados (`409 Conflict` para duplicidade de CPF/folha, `422 Unprocessable Entity` para transição inválida).
20. **Testes Automatizados:** Cálculo decimal exato da folha, transições de estado, operação 100% isolada sem Financeiro (Cenário A), reação idempotente a pagamento do Financeiro.
21. **Auditoria:** Admissões, alterações salariais, desligamentos, aprovações de férias e aprovação/cancelamento de folha gravados em `audit.audit_logs` com antes/depois.
22. **Critérios de Aceitação:** Passar integralmente nos Cenários A, B, C, E e G.

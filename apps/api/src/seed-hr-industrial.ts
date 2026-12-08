import { AetherLogger } from '@aether/observability';
import type { ExecutionContext } from '@aether/validation';
import type { AetherPlatform } from './platform.provider.js';

const logger = new AetherLogger('aether-seed-hr-industrial');

export async function seedIndustrialHrExpansion(
  platform: AetherPlatform,
  ctx: ExecutionContext,
  input: { companyId: string },
): Promise<void> {
  const { db, hr } = platform;
  const ind = hr.industrial;
  if (!ind) return;

  const existingTeams = await db.withTenant(ctx.tenantId, (tx) =>
    tx.query<{ id: string }>(`SELECT id FROM hr.teams WHERE tenant_id = $1 AND company_id = $2 LIMIT 1`, [
      ctx.tenantId,
      input.companyId,
    ]),
  );
  if (existingTeams.rows.length > 0) return;

  const [empsRes, deptsRes, posRes] = await db.withTenant(ctx.tenantId, (tx) =>
    Promise.all([
      tx.query<{ id: string; full_name: string; position_id: string | null }>(
        `SELECT e.id, p.full_name, e.position_id FROM hr.employees e JOIN core.people p ON p.id = e.person_id
         WHERE e.tenant_id = $1 AND e.company_id = $2 ORDER BY e.created_at ASC`,
        [ctx.tenantId, input.companyId],
      ),
      tx.query<{ id: string; code: string }>(
        `SELECT id, code FROM core.departments WHERE tenant_id = $1 AND company_id = $2`,
        [ctx.tenantId, input.companyId],
      ),
      tx.query<{ id: string; code: string }>(
        `SELECT id, code FROM hr.positions WHERE tenant_id = $1 AND company_id = $2`,
        [ctx.tenantId, input.companyId],
      ),
    ]),
  );

  const emps = empsRes.rows;
  if (emps.length === 0) return;
  const engLead = emps[0]!;
  const opsTech = emps[3] ?? emps[0]!;
  const eng2 = emps[4] ?? emps[1] ?? emps[0]!;

  const deptEng = deptsRes.rows.find((d) => d.code === 'ENG');
  const deptOps = deptsRes.rows.find((d) => d.code === 'OPS');
  const posEng = posRes.rows.find((p) => p.code === 'ENG-SR');
  const posOps = posRes.rows.find((p) => p.code === 'OPS-TEC');

  // 1. Operational Teams
  const teamCald = await ind.createTeam(ctx, {
    companyId: input.companyId,
    departmentId: deptOps?.id ?? null,
    code: 'EQP-CALD-01',
    name: 'Equipe Caldeiraria & Soldagem Industrial',
    supervisorEmployeeId: opsTech.id,
    siteLocation: 'Galpão Caldeiraria 01 — Sorocaba',
  });
  const teamEng = await ind.createTeam(ctx, {
    companyId: input.companyId,
    departmentId: deptEng?.id ?? null,
    code: 'EQP-ENG-01',
    name: 'Equipe Engenharia de Projetos & Inspeção',
    supervisorEmployeeId: engLead.id,
    siteLocation: 'Matriz Engenharia — Sorocaba',
  });
  await ind.addTeamMember(ctx, { companyId: input.companyId, teamId: teamCald.id, employeeId: opsTech.id, roleInTeam: 'Líder de Frente / Soldador' });
  await ind.addTeamMember(ctx, { companyId: input.companyId, teamId: teamEng.id, employeeId: engLead.id, roleInTeam: 'Engenheiro Responsável' });
  if (eng2.id !== engLead.id) {
    await ind.addTeamMember(ctx, { companyId: input.companyId, teamId: teamEng.id, employeeId: eng2.id, roleInTeam: 'Engenheira de Projetos' });
  }

  // 2. Industrial Work Schedules & Hour Bank
  const sched5x2 = await ind.createWorkSchedule(ctx, {
    companyId: input.companyId,
    code: 'ESC-5X2-44H',
    name: 'Turno Administrativo / Fábrica Diurno (5×2)',
    pattern: '5X2',
    shiftStartTime: '07:30',
    shiftEndTime: '17:18',
    breakMinutes: 60,
    weeklyHours: 44,
  });
  await ind.createWorkSchedule(ctx, {
    companyId: input.companyId,
    code: 'ESC-12X36-NOT',
    name: 'Turno Parada / Manutenção Noturna (12×36)',
    pattern: '12X36',
    shiftStartTime: '19:00',
    shiftEndTime: '07:00',
    breakMinutes: 60,
    crossesMidnight: true,
    weeklyHours: 42,
  });

  await ind.assignWorkSchedule(ctx, { companyId: input.companyId, employeeId: opsTech.id, scheduleId: sched5x2.id, effectiveFrom: '2026-01-01' });
  await ind.assignWorkSchedule(ctx, { companyId: input.companyId, employeeId: engLead.id, scheduleId: sched5x2.id, effectiveFrom: '2026-01-01' });

  await ind.recordHourBankEntry(ctx, {
    companyId: input.companyId,
    employeeId: opsTech.id,
    referenceDate: '2026-12-04',
    minutesDelta: 120,
    entryType: 'OVERTIME_CREDIT',
    sourceRef: 'OS-000001',
    expiresAt: '2027-06-04',
    notes: 'Extensão de turno para fechamento de junta crítica na Linha B',
    autoApprove: true,
  });
  await ind.recordHourBankEntry(ctx, {
    companyId: input.companyId,
    employeeId: engLead.id,
    referenceDate: '2026-12-06',
    minutesDelta: 90,
    entryType: 'OVERTIME_CREDIT',
    sourceRef: 'OS-000003',
    notes: 'Atendimento emergencial compressor C-03 (aguardando validação RH)',
    autoApprove: false,
  });

  // 3. Industrial Qualifications, NRs & ASO
  const nr35 = await ind.createQualificationType(ctx, {
    companyId: input.companyId,
    code: 'NR-35',
    name: 'NR-35 Trabalho em Altura',
    category: 'SAFETY_NR',
    defaultValidityMonths: 24,
    isMandatoryForField: true,
  });
  const nr12 = await ind.createQualificationType(ctx, {
    companyId: input.companyId,
    code: 'NR-12',
    name: 'NR-12 Segurança em Máquinas e Equipamentos',
    category: 'SAFETY_NR',
    defaultValidityMonths: 24,
    isMandatoryForField: true,
  });
  const aws6g = await ind.createQualificationType(ctx, {
    companyId: input.companyId,
    code: 'AWS-6G',
    name: 'Qualificação de Soldador AWS D1.1 / ASME IX Posição 6G',
    category: 'TECHNICAL',
    defaultValidityMonths: 12,
    isMandatoryForField: false,
  });
  const aso = await ind.createQualificationType(ctx, {
    companyId: input.companyId,
    code: 'ASO',
    name: 'Atestado de Saúde Ocupacional (Aptidão Funcional)',
    category: 'HEALTH_FITNESS',
    defaultValidityMonths: 12,
    isMandatoryForField: true,
  });

  await ind.recordEmployeeQualification(ctx, {
    companyId: input.companyId,
    employeeId: opsTech.id,
    qualificationTypeId: nr35.id,
    issuer: 'SENAI Sorocaba',
    certificateNumber: 'NR35-2025-8812',
    completedAt: '2025-05-10',
    validUntil: '2027-05-10',
  });
  await ind.recordEmployeeQualification(ctx, {
    companyId: input.companyId,
    employeeId: opsTech.id,
    qualificationTypeId: aws6g.id,
    issuer: 'FBTS — Fundação Brasileira de Tecnologia da Soldagem',
    certificateNumber: 'FBTS-6G-4410',
    completedAt: '2025-12-20',
    validUntil: '2026-12-28', // Expiring soon (<30 days) for live HR alert!
  });
  await ind.recordEmployeeQualification(ctx, {
    companyId: input.companyId,
    employeeId: opsTech.id,
    qualificationTypeId: aso.id,
    issuer: 'SESMT Medicina Ocupacional',
    certificateNumber: 'ASO-2026-0312',
    completedAt: '2026-06-01',
    validUntil: '2027-06-01',
  });
  await ind.recordEmployeeQualification(ctx, {
    companyId: input.companyId,
    employeeId: engLead.id,
    qualificationTypeId: nr12.id,
    issuer: 'CREA-SP / Instituto Industrial',
    certificateNumber: 'NR12-2026-019',
    completedAt: '2026-02-15',
    validUntil: '2028-02-15',
  });

  // 4. Benefit Plans & Enrollments
  const planMeal = await ind.createBenefitPlan(ctx, {
    companyId: input.companyId,
    code: 'BEN-VR',
    name: 'Vale-Refeição Industrial (Pluxee/Sodexo)',
    benefitType: 'MEAL',
    providerName: 'Pluxee Benefícios',
    defaultEmployerCost: '780.0000',
    defaultEmployeeDiscount: '42.0000',
  });
  const planHealth = await ind.createBenefitPlan(ctx, {
    companyId: input.companyId,
    code: 'BEN-SAUDE',
    name: 'Plano de Saúde Corporativo Nacional',
    benefitType: 'HEALTH',
    providerName: 'Unimed Nacional',
    defaultEmployerCost: '620.0000',
    defaultEmployeeDiscount: '95.0000',
  });

  await ind.enrollBenefit(ctx, { companyId: input.companyId, employeeId: opsTech.id, planId: planMeal.id, effectiveFrom: '2026-01-01' });
  await ind.enrollBenefit(ctx, { companyId: input.companyId, employeeId: opsTech.id, planId: planHealth.id, dependentsCount: 1, copayAmount: '45.0000', effectiveFrom: '2026-01-01' });
  await ind.enrollBenefit(ctx, { companyId: input.companyId, employeeId: engLead.id, planId: planMeal.id, effectiveFrom: '2026-01-01' });
  await ind.enrollBenefit(ctx, { companyId: input.companyId, employeeId: engLead.id, planId: planHealth.id, dependentsCount: 2, effectiveFrom: '2026-01-01' });

  // 5. Effective-Dated Operational Labor Rates (Provisional for OS Costing — OS-09)
  if (posOps) {
    await ind.createLaborRate(ctx, {
      companyId: input.companyId,
      positionId: posOps.id,
      rateKind: 'STANDARD',
      hourlyRate: '95.0000',
      overtimeMultiplier: '1.5000',
      effectiveFrom: '2026-01-01',
      isProvisional: true,
      notes: 'Taxa operacional padrão (salário + encargos estimados + benefícios) — configuração provisória pendente de homologação contábil.',
    });
  }
  if (posEng) {
    await ind.createLaborRate(ctx, {
      companyId: input.companyId,
      positionId: posEng.id,
      rateKind: 'STANDARD',
      hourlyRate: '165.0000',
      overtimeMultiplier: '1.5000',
      effectiveFrom: '2026-01-01',
      isProvisional: true,
      notes: 'Taxa operacional padrão engenharia sênior — configuração provisória.',
    });
  }

  // 6. Self-Service Employee Request
  await ind.createEmployeeRequest(ctx, {
    companyId: input.companyId,
    employeeId: opsTech.id,
    requestType: 'DECLARATION',
    description: 'Solicitação de atualização do certificado AWS-6G com reciclagem agendada para 18/12.',
  });

  logger.info('Industrial HR expansion seed completed for Apex Industrial', {
    tenantId: ctx.tenantId,
    companyId: input.companyId,
  });
}

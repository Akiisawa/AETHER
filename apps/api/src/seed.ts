import { hashPassword } from '@aether/authentication';
import { AetherLogger } from '@aether/observability';
import { uuidv7, type ExecutionContext } from '@aether/validation';
import type { AetherPlatform } from './platform.provider.js';
import { seedIndustrialHrExpansion } from './seed-hr-industrial.js';
import { seedIndustrialInventory } from './seed-inventory.js';
import { seedIndustrialServiceOrders } from './seed-service-orders.js';

const logger = new AetherLogger('aether-seed');

export async function seedDemoEnvironment(platform: AetherPlatform): Promise<{
  seeded: boolean;
  tenantId: string;
  companyId: string;
}> {
  const { db, core, hr, finance } = platform;

  // 1. Seed DOT Plans and DOT Console Operator idempotently
  await db.withSystem(async (tx) => {
    const dotPass = await hashPassword('DotConsole#2026!');
    await tx.query(
      `INSERT INTO identity.dot_operators (id, email, full_name, password_hash, role, is_active)
       VALUES ($1, 'ops@dot.tech', 'Operações DOT', $2, 'DOT_SUPER_ADMIN', TRUE)
       ON CONFLICT (email) DO NOTHING`,
      [uuidv7(), dotPass],
    );

    const plans = [
      {
        code: 'STARTER_MODULAR',
        name: 'AETHER Starter Modular',
        desc: 'Núcleo AETHER Core + Dashboard + até 2 módulos comerciais.',
        modules: ['dashboard', 'human-resources'],
        maxUsers: 25,
        price: '1490.0000',
      },
      {
        code: 'GROWTH_OPERATIONS',
        name: 'AETHER Growth Operations',
        desc: 'Operações empresariais integradas com RH, Financeiro e integrações assíncronas.',
        modules: ['dashboard', 'human-resources', 'finance', 'inventory', 'service-orders'],
        maxUsers: 100,
        price: '3890.0000',
      },
      {
        code: 'ENTERPRISE_MODULAR',
        name: 'AETHER Enterprise Modular',
        desc: 'Plataforma completa sem restrições de catálogo, licenciamento On-Premise ou Cloud e SLA dedicado.',
        modules: ['*'],
        maxUsers: 500,
        price: '8900.0000',
      },
    ];

    for (const p of plans) {
      await tx.query(
        `INSERT INTO licensing.plans (id, code, name, description, included_modules, max_users, monthly_price_brl)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7)
         ON CONFLICT (code) DO NOTHING`,
        [uuidv7(), p.code, p.name, p.desc, JSON.stringify(p.modules), p.maxUsers, p.price],
      );
    }
  });

  // Check if demo tenant already exists
  const existing = await db.withSystem(async (tx) => {
    const res = await tx.query<{ id: string }>(
      `SELECT id FROM core.tenants WHERE slug = 'apex-industrial'`,
    );
    return res.rows[0];
  });

  if (existing) {
    // Self-heal dev license if local Ed25519 key rotated prior to persistent dev-ed25519.json
    const currentLicense = await core.licensing.getActiveLicenseStatus(existing.id);
    if (!currentLicense.valid && currentLicense.status === 'INVALID_SIGNATURE') {
      await core.dotConsole.issueSignedLicenseForTenant({
        tenantId: existing.id,
        environment: 'CLOUD',
        planCode: 'ENTERPRISE_MODULAR',
        modules: ['dashboard', 'human-resources', 'finance', 'inventory', 'service-orders'],
        maxUsers: 150,
        validityDays: 365,
        gracePeriodDays: 15,
        contractRef: `DOT-${new Date().getFullYear()}-APEX-INDUSTRIAL`,
      });
      logger.info('Refreshed local development Ed25519 license for demo tenant', {
        tenantId: existing.id,
      });
    }

    // Ensure granular HR permissions introduced in P0-2 / P0-7 are attached to seeded HR_MANAGER
    await db.withTenant(existing.id, async (tx) => {
      const hrRoleRes = await tx.query<{ id: string }>(
        `SELECT id FROM identity.roles WHERE tenant_id = $1 AND code = 'HR_MANAGER' LIMIT 1`,
        [existing.id],
      );
      if (hrRoleRes.rows[0]) {
        for (const permCode of [
          'hr.directory.read',
          'hr.pii.read',
          'hr.salary.read',
          'hr.payroll-rules.manage',
          'hr.teams.manage',
          'hr.qualifications.manage',
          'hr.benefits.manage',
        ]) {
          await tx.query(
            `INSERT INTO identity.role_permissions (tenant_id, role_id, permission_code)
             VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
            [existing.id, hrRoleRes.rows[0].id, permCode],
          );
        }
      }
    });

    const compInfo = await db.withTenant(existing.id, async (tx) => {
      const compRes = await tx.query<{ id: string }>(
        `SELECT id FROM core.companies WHERE tenant_id = $1 ORDER BY created_at ASC LIMIT 1`,
        [existing.id],
      );
      const companyId = compRes.rows[0]?.id ?? '';
      const branchesRes = await tx.query<{ id: string; is_headquarters: boolean }>(
        `SELECT id, is_headquarters FROM core.branches WHERE tenant_id = $1 AND company_id = $2 ORDER BY is_headquarters DESC`,
        [existing.id, companyId],
      );
      const adminRes = await tx.query<{ id: string; email: string }>(
        `SELECT id, email FROM identity.users WHERE tenant_id = $1 ORDER BY created_at ASC LIMIT 1`,
        [existing.id],
      );
      const ccRes = await tx.query<{ id: string; code: string }>(
        `SELECT id, code FROM core.cost_centers WHERE tenant_id = $1 AND company_id = $2 AND code IN ('CC-100', 'CC-200')`,
        [existing.id, companyId],
      );
      return {
        companyId,
        hqBranchId: branchesRes.rows[0]?.id ?? '',
        secondBranchId: branchesRes.rows[1]?.id ?? null,
        adminId: adminRes.rows[0]?.id ?? '',
        adminEmail: adminRes.rows[0]?.email ?? 'admin@apexindustrial.com.br',
        ccOpsId: ccRes.rows.find((c) => c.code === 'CC-200')?.id ?? null,
        ccEngId: ccRes.rows.find((c) => c.code === 'CC-100')?.id ?? null,
      };
    });

    if (compInfo.companyId && compInfo.adminId) {
      const seedCtx: ExecutionContext = {
        tenantId: existing.id,
        companyId: compInfo.companyId,
        branchId: compInfo.hqBranchId || null,
        actorUserId: compInfo.adminId,
        actorEmail: compInfo.adminEmail,
        correlationId: uuidv7(),
        permissions: ['*'],
      };
      await seedIndustrialHrExpansion(platform, seedCtx, {
        companyId: compInfo.companyId,
      });
      await seedIndustrialInventory(platform, seedCtx, {
        companyId: compInfo.companyId,
        branchHqId: compInfo.hqBranchId,
        branchCampinasId: compInfo.secondBranchId,
        costCenterOpsId: compInfo.ccOpsId,
      });
      await seedIndustrialServiceOrders(platform, seedCtx, {
        companyId: compInfo.companyId,
        branchHqId: compInfo.hqBranchId,
        costCenterOpsId: compInfo.ccOpsId,
        costCenterEngId: compInfo.ccEngId,
      });
    }

    return { seeded: false, tenantId: existing.id, companyId: compInfo.companyId };
  }

  // 2. Provision Demo Enterprise Tenant: Apex Industrial & Engenharia
  const provisioned = await core.dotConsole.provisionTenant({
    slug: 'apex-industrial',
    legalName: 'Apex Industrial e Engenharia de Precisão Ltda.',
    tradeName: 'Apex Industrial',
    documentNumber: '11222333000181',
    deploymentMode: 'CLOUD',
    adminEmail: 'admin@apexindustrial.com.br',
    adminName: 'Henrique Vasconcelos',
    adminPassword: 'Aether#2026!',
    modules: ['dashboard', 'human-resources', 'finance', 'inventory', 'service-orders'],
    maxUsers: 150,
    planCode: 'ENTERPRISE_MODULAR',
  });

  const ctx: ExecutionContext = {
    tenantId: provisioned.tenantId,
    companyId: provisioned.companyId,
    branchId: provisioned.branchId,
    actorUserId: provisioned.adminUserId,
    actorEmail: 'admin@apexindustrial.com.br',
    correlationId: uuidv7(),
    permissions: ['*'],
  };

  // Register Cloud installation in DOT Console
  await db.withSystem(async (tx) => {
    await tx.query(
      `INSERT INTO licensing.installations (id, tenant_id, environment, instance_label, core_version, hostname, last_heartbeat_at, status)
       VALUES ($1, $2, 'CLOUD', 'apex-prod-sa-east-1', '1.0.0', 'apex.aether.dot.tech', NOW(), 'HEALTHY')`,
      [uuidv7(), provisioned.tenantId],
    );
  });

  // Enable Dashboard, HR, and Finance modules via Module Engine
  await core.moduleEngine.enableModule(ctx, 'dashboard');
  await core.moduleEngine.enableModule(ctx, 'human-resources');
  await core.moduleEngine.enableModule(ctx, 'finance');

  // Secondary Branch, Departments & Cost Centers
  const branchCampinas = await core.organization.createBranch(ctx, {
    companyId: provisioned.companyId,
    code: 'FIL-CPS',
    name: 'Unidade Industrial Campinas',
    city: 'Campinas',
    state: 'SP',
  });

  const deptEng = await core.organization.createDepartment(ctx, {
    companyId: provisioned.companyId,
    code: 'ENG',
    name: 'Engenharia & Projetos',
  });
  const deptOps = await core.organization.createDepartment(ctx, {
    companyId: provisioned.companyId,
    code: 'OPS',
    name: 'Operações Industriais',
  });
  const deptFin = await core.organization.createDepartment(ctx, {
    companyId: provisioned.companyId,
    code: 'FIN',
    name: 'Controladoria & Finanças',
  });
  const deptHr = await core.organization.createDepartment(ctx, {
    companyId: provisioned.companyId,
    code: 'RH',
    name: 'Gente & Gestão',
  });

  const ccEng = await core.organization.createCostCenter(ctx, {
    companyId: provisioned.companyId,
    departmentId: deptEng.id,
    code: 'CC-100',
    name: 'Engenharia de Produto',
  });
  const ccOps = await core.organization.createCostCenter(ctx, {
    companyId: provisioned.companyId,
    departmentId: deptOps.id,
    code: 'CC-200',
    name: 'Planta Industrial',
  });
  const ccFin = await core.organization.createCostCenter(ctx, {
    companyId: provisioned.companyId,
    departmentId: deptFin.id,
    code: 'CC-300',
    name: 'Administrativo & Finanças',
  });
  const ccHr = await core.organization.createCostCenter(ctx, {
    companyId: provisioned.companyId,
    departmentId: deptHr.id,
    code: 'CC-400',
    name: 'Recursos Humanos',
  });

  // Secondary Roles (HR Manager & Finance Analyst)
  const hrRole = await core.identity.createRole(ctx, {
    code: 'HR_MANAGER',
    name: 'Gestor de Recursos Humanos',
    description: 'Acesso completo ao módulo RH e indicadores executivos',
    permissions: [
      'dashboard.executive.read',
      'hr.directory.read',
      'hr.employees.read',
      'hr.pii.read',
      'hr.salary.read',
      'hr.employees.create',
      'hr.employees.update',
      'hr.employees.terminate',
      'hr.leaves.read',
      'hr.leaves.create',
      'hr.leaves.approve',
      'hr.payroll.read',
      'hr.payroll.manage',
      'hr.payroll.approve',
      'hr.payroll-rules.manage',
      'hr.analytics.read',
    ],
  });

  const finRole = await core.identity.createRole(ctx, {
    code: 'FINANCE_CONTROLLER',
    name: 'Controller Financeiro',
    description: 'Gestão completa de tesouraria, contas a pagar/receber e DRE',
    permissions: [
      'dashboard.executive.read',
      'finance.payables.read',
      'finance.payables.create',
      'finance.payables.approve',
      'finance.payables.pay',
      'finance.payables.reverse',
      'finance.receivables.read',
      'finance.receivables.create',
      'finance.receivables.receive',
      'finance.accounts.manage',
      'finance.reports.read',
      'finance.integrations.manage',
    ],
  });

  await core.identity.createUser(ctx, {
    email: 'camila.rh@apexindustrial.com.br',
    fullName: 'Camila Nogueira',
    password: 'Aether#2026!',
    roleIds: [hrRole.id],
  });
  await core.identity.createUser(ctx, {
    email: 'rodrigo.fin@apexindustrial.com.br',
    fullName: 'Rodrigo Alencar',
    password: 'Aether#2026!',
    roleIds: [finRole.id],
  });

  // 3. Seed HR Positions, Employees (with valid CPFs), Leaves & Payrolls
  const posEng = await hr.createPosition(ctx, {
    companyId: provisioned.companyId,
    code: 'ENG-SR',
    title: 'Engenheiro de Sistemas Sênior',
    level: 'SENIOR',
    salaryMin: '11000.0000',
    salaryMax: '18500.0000',
  });
  const posCtrl = await hr.createPosition(ctx, {
    companyId: provisioned.companyId,
    code: 'FIN-CTRL',
    title: 'Controller Financeiro',
    level: 'GERENTE',
    salaryMin: '12000.0000',
    salaryMax: '19000.0000',
  });
  const posOps = await hr.createPosition(ctx, {
    companyId: provisioned.companyId,
    code: 'OPS-TEC',
    title: 'Técnico de Automação Industrial',
    level: 'PLENO',
    salaryMin: '4800.0000',
    salaryMax: '7900.0000',
  });
  const posHr = await hr.createPosition(ctx, {
    companyId: provisioned.companyId,
    code: 'RH-BP',
    title: 'Especialista de Gente & Gestão',
    level: 'SENIOR',
    salaryMin: '7500.0000',
    salaryMax: '12000.0000',
  });

  const e1 = await hr.createEmployee(ctx, {
    companyId: provisioned.companyId,
    departmentId: deptEng.id,
    costCenterId: ccEng.id,
    positionId: posEng.id,
    fullName: 'Rafael Mendes Cavalcanti',
    cpf: '52998224725',
    workEmail: 'rafael.mendes@apexindustrial.com.br',
    phone: '(11) 98412-3010',
    hireDate: '2024-03-04',
    contractType: 'CLT',
    baseSalary: '14800.0000',
    benefitsMonthly: '1200.0000',
  });
  const e2 = await hr.createEmployee(ctx, {
    companyId: provisioned.companyId,
    departmentId: deptFin.id,
    costCenterId: ccFin.id,
    positionId: posCtrl.id,
    fullName: 'Rodrigo Alencar Ferraz',
    cpf: '11144477735',
    workEmail: 'rodrigo.fin@apexindustrial.com.br',
    phone: '(11) 99120-8841',
    hireDate: '2023-08-14',
    contractType: 'CLT',
    baseSalary: '16200.0000',
    benefitsMonthly: '1400.0000',
  });
  await hr.createEmployee(ctx, {
    companyId: provisioned.companyId,
    departmentId: deptHr.id,
    costCenterId: ccHr.id,
    positionId: posHr.id,
    fullName: 'Camila Nogueira Duarte',
    cpf: '39053344705',
    workEmail: 'camila.rh@apexindustrial.com.br',
    phone: '(11) 97234-1190',
    hireDate: '2024-01-15',
    contractType: 'CLT',
    baseSalary: '10500.0000',
    benefitsMonthly: '1050.0000',
  });
  // Industrial operator without ERP user account (validates ADR-006 decoupling!)
  const e4 = await hr.createEmployee(ctx, {
    companyId: provisioned.companyId,
    departmentId: deptOps.id,
    costCenterId: ccOps.id,
    positionId: posOps.id,
    fullName: 'Marcos Vinícius Santana',
    cpf: '71428793860',
    phone: '(19) 98210-4455',
    hireDate: '2024-06-10',
    contractType: 'CLT',
    baseSalary: '6400.0000',
    benefitsMonthly: '850.0000',
  });
  await hr.createEmployee(ctx, {
    companyId: provisioned.companyId,
    departmentId: deptEng.id,
    costCenterId: ccEng.id,
    positionId: posEng.id,
    fullName: 'Beatriz Oliveira Peixoto',
    cpf: '93541134780',
    workEmail: 'beatriz.peixoto@apexindustrial.com.br',
    phone: '(11) 99341-7702',
    hireDate: '2025-02-03',
    contractType: 'CLT',
    baseSalary: '12900.0000',
    benefitsMonthly: '1200.0000',
  });
  await hr.createEmployee(ctx, {
    companyId: provisioned.companyId,
    departmentId: deptOps.id,
    costCenterId: ccOps.id,
    positionId: posOps.id,
    fullName: 'Lucas Eduardo Barreto',
    cpf: '26849152882',
    phone: '(19) 99402-5120',
    hireDate: '2025-05-12',
    contractType: 'CLT',
    baseSalary: '5900.0000',
    benefitsMonthly: '850.0000',
  });

  // Leave requests
  const lv1 = await hr.createLeaveRequest(ctx, {
    companyId: provisioned.companyId,
    employeeId: e1.id,
    leaveType: 'VACATION',
    startDate: '2027-01-12',
    endDate: '2027-01-26',
    reason: 'Férias programadas Q1 2027',
  });
  await hr.reviewLeaveRequest(ctx, lv1.id, 'APPROVED', 'Aprovado pela diretoria de engenharia');

  await hr.createLeaveRequest(ctx, {
    companyId: provisioned.companyId,
    employeeId: e4.id,
    leaveType: 'VACATION',
    startDate: '2027-02-01',
    endDate: '2027-02-15',
    reason: 'Solicitação de férias anuais — turno planta Campinas',
  });

  // 4. Seed Finance Bank Accounts & Categories
  const bankMain = await finance.createBankAccount(ctx, {
    companyId: provisioned.companyId,
    code: 'ITAU-CORP',
    name: 'Itaú Corporate — Conta Principal',
    bankName: 'Itaú Unibanco S.A.',
    agency: '0910',
    accountNumber: '84920-1',
    openingBalance: '485000.0000',
  });
  await finance.createBankAccount(ctx, {
    companyId: provisioned.companyId,
    code: 'BB-TESOUR',
    name: 'Banco do Brasil — Tesouraria & Reserva',
    bankName: 'Banco do Brasil S.A.',
    agency: '3120-4',
    accountNumber: '104882-9',
    openingBalance: '215000.0000',
  });

  const catRevContracts = await finance.createCategory(ctx, {
    companyId: provisioned.companyId,
    code: 'REC-01',
    name: 'Contratos de Engenharia & Automação',
    kind: 'REVENUE',
    dreGroup: 'GROSS_REVENUE',
  });
  const catRevMaint = await finance.createCategory(ctx, {
    companyId: provisioned.companyId,
    code: 'REC-02',
    name: 'Contratos Recorrentes de Manutenção',
    kind: 'REVENUE',
    dreGroup: 'GROSS_REVENUE',
  });
  const catExpPayroll = await finance.createCategory(ctx, {
    companyId: provisioned.companyId,
    code: 'FOLHA',
    name: 'Folha de Pagamento & Encargos',
    kind: 'EXPENSE',
    dreGroup: 'PERSONNEL_EXPENSE',
  });
  const catExpSuppliers = await finance.createCategory(ctx, {
    companyId: provisioned.companyId,
    code: 'DESP-01',
    name: 'Fornecedores & Componentes Industriais',
    kind: 'EXPENSE',
    dreGroup: 'DIRECT_COST',
  });
  const catExpCloud = await finance.createCategory(ctx, {
    companyId: provisioned.companyId,
    code: 'DESP-02',
    name: 'Infraestrutura, Tecnologia & Cloud',
    kind: 'EXPENSE',
    dreGroup: 'OPERATING_EXPENSE',
  });
  const catExpAdmin = await finance.createCategory(ctx, {
    companyId: provisioned.companyId,
    code: 'DESP-03',
    name: 'Despesas Administrativas & Facilities',
    kind: 'EXPENSE',
    dreGroup: 'ADMIN_EXPENSE',
  });

  // 5. Seed 6 months of realistic financial history (2026-07 to 2026-12)
  const monthlySeries = [
    { month: '2026-07', rev1: '185000.0000', rev2: '64000.0000', sup: '72000.0000', cloud: '14800.0000', adm: '18500.0000', settled: true },
    { month: '2026-08', rev1: '198000.0000', rev2: '66500.0000', sup: '78400.0000', cloud: '15200.0000', adm: '19100.0000', settled: true },
    { month: '2026-09', rev1: '214000.0000', rev2: '68000.0000', sup: '81200.0000', cloud: '15600.0000', adm: '18900.0000', settled: true },
    { month: '2026-10', rev1: '229500.0000', rev2: '71000.0000', sup: '85900.0000', cloud: '16400.0000', adm: '20400.0000', settled: true },
    { month: '2026-11', rev1: '246000.0000', rev2: '74500.0000', sup: '89300.0000', cloud: '16900.0000', adm: '21200.0000', settled: true },
    { month: '2026-12', rev1: '268000.0000', rev2: '78000.0000', sup: '92400.0000', cloud: '17500.0000', adm: '22000.0000', settled: false },
  ];

  for (const m of monthlySeries) {
    const r1 = await finance.createReceivable(ctx, {
      companyId: provisioned.companyId,
      description: `Medição Projeto Automação Linha B — ${m.month}`,
      customerName: 'Votorantim Metais S.A.',
      categoryId: catRevContracts.id,
      bankAccountId: bankMain.id,
      amount: m.rev1,
      issueDate: `${m.month}-05`,
      dueDate: `${m.month}-15`,
    });
    const r2 = await finance.createReceivable(ctx, {
      companyId: provisioned.companyId,
      description: `Contrato SLA Manutenção Preventiva — ${m.month}`,
      customerName: 'Embraer Estruturas Industriais',
      categoryId: catRevMaint.id,
      bankAccountId: bankMain.id,
      amount: m.rev2,
      issueDate: `${m.month}-05`,
      dueDate: `${m.month}-20`,
    });
    if (m.settled) {
      await finance.receiveReceivable(ctx, r1.id, { bankAccountId: bankMain.id });
      await finance.receiveReceivable(ctx, r2.id, { bankAccountId: bankMain.id });
    } else {
      await finance.receiveReceivable(ctx, r2.id, { bankAccountId: bankMain.id });
    }

    const pSup = await finance.createPayable(ctx, {
      companyId: provisioned.companyId,
      description: `Insumos e Controladores Siemens — ${m.month}`,
      counterpartyName: 'Siemens Infraestrutura Brasil Ltda.',
      categoryId: catExpSuppliers.id,
      bankAccountId: bankMain.id,
      amount: m.sup,
      issueDate: `${m.month}-03`,
      dueDate: `${m.month}-18`,
      allocations: [
        { costCenterId: ccEng.id, percentageBps: 6000 },
        { costCenterId: ccOps.id, percentageBps: 4000 },
      ],
    });
    const pCloud = await finance.createPayable(ctx, {
      companyId: provisioned.companyId,
      description: `Infraestrutura Cloud & Licenciamento — ${m.month}`,
      counterpartyName: 'AWS / DOT Cloud Infrastructure',
      categoryId: catExpCloud.id,
      bankAccountId: bankMain.id,
      amount: m.cloud,
      issueDate: `${m.month}-04`,
      dueDate: `${m.month}-12`,
      allocations: [{ costCenterId: ccFin.id, percentageBps: 10000 }],
    });
    const pAdm = await finance.createPayable(ctx, {
      companyId: provisioned.companyId,
      description: `Facilities & Energia Planta Industrial — ${m.month}`,
      counterpartyName: 'CPFL Energia Corporativa',
      categoryId: catExpAdmin.id,
      bankAccountId: bankMain.id,
      amount: m.adm,
      issueDate: `${m.month}-06`,
      dueDate: `${m.month}-22`,
      allocations: [{ costCenterId: ccOps.id, percentageBps: 10000 }],
    });

    if (m.settled) {
      await finance.approvePayable(ctx, pSup.id);
      await finance.payPayable(ctx, pSup.id, { bankAccountId: bankMain.id });
      await finance.approvePayable(ctx, pCloud.id);
      await finance.payPayable(ctx, pCloud.id, { bankAccountId: bankMain.id });
      await finance.approvePayable(ctx, pAdm.id);
      await finance.payPayable(ctx, pAdm.id, { bankAccountId: bankMain.id });
    } else {
      // Leave pSup in PENDING_APPROVAL for live approval demonstration, pay cloud
      await finance.approvePayable(ctx, pCloud.id);
      await finance.payPayable(ctx, pCloud.id, { bankAccountId: bankMain.id });
      await finance.approvePayable(ctx, pAdm.id);
    }
  }

  // 6. Real End-to-End HR Payroll -> Finance Event Integration!
  const novPayroll = await hr.createPayrollRun(ctx, {
    companyId: provisioned.companyId,
    referenceMonth: '2026-11',
    dueDate: '2026-12-05',
    notes: 'Folha mensal consolidada novembro/2026',
  });
  await hr.calculatePayrollRun(ctx, novPayroll.id);
  await hr.approvePayrollRun(ctx, novPayroll.id);
  // Dispatch Outbox so Finance creates the payroll payable automatically!
  await core.eventBus.dispatchPending({ limit: 50, ignoreBackoff: true });

  // Pay the HR payroll obligation in Finance -> dispatches payment completed back to HR -> SETTLED!
  const payablesAfterHr = await finance.listPayables(ctx, { companyId: provisioned.companyId });
  const hrPayable = payablesAfterHr.find((p) => p.externalReference === `hr:payroll:${novPayroll.id}`);
  if (hrPayable) {
    await finance.payPayable(ctx, hrPayable.id, { bankAccountId: bankMain.id });
    await core.eventBus.dispatchPending({ limit: 50, ignoreBackoff: true });
  }

  // Create December payroll calculated and awaiting user approval in UI
  const decPayroll = await hr.createPayrollRun(ctx, {
    companyId: provisioned.companyId,
    referenceMonth: '2026-12',
    dueDate: '2027-01-05',
    notes: 'Folha mensal dezembro/2026 aguardando aprovação da diretoria',
  });
  await hr.calculatePayrollRun(ctx, decPayroll.id);

  // Add default feature flags & notifications
  await core.shared.setFeatureFlag(ctx, { key: 'finance.auto_payroll_sync', moduleId: 'finance', enabled: true });
  await core.shared.setFeatureFlag(ctx, { key: 'hr.esocial_adapter_preview', moduleId: 'human-resources', enabled: false });
  await core.shared.upsertSetting(ctx, { scope: 'core', key: 'approval_threshold_brl', value: '10000.00' });

  await db.withTenant(provisioned.tenantId, async (tx) => {
    await tx.query(
      `INSERT INTO core.notifications (id, tenant_id, module_id, severity, title, body, route)
       VALUES
         ($1, $2, 'human-resources', 'info', 'Folha 2026-12 calculada e pronta para aprovação', '6 colaboradores processados. Aprove a folha para disparar a integração com o Financeiro.', '/hr/payroll'),
         ($3, $2, 'finance', 'warning', 'Título CP acima da alçada aguardando aprovação', 'Fornecedor Siemens Infraestrutura (R$ 92.400,00) aguarda aprovação no Contas a Pagar.', '/finance/payables')`,
      [uuidv7(), provisioned.tenantId, uuidv7()],
    );
  });

  // 7. Seed Industrial HR Expansion, Warehouse (Almoxarifado) & Service Orders (Ordens de Serviço)
  await seedIndustrialHrExpansion(platform, ctx, {
    companyId: provisioned.companyId,
  });
  await seedIndustrialInventory(platform, ctx, {
    companyId: provisioned.companyId,
    branchHqId: provisioned.branchId,
    branchCampinasId: branchCampinas.id,
    costCenterOpsId: ccOps.id,
  });
  await seedIndustrialServiceOrders(platform, ctx, {
    companyId: provisioned.companyId,
    branchHqId: provisioned.branchId,
    costCenterOpsId: ccOps.id,
    costCenterEngId: ccEng.id,
  });

  // Unused variable guard
  void catExpPayroll;
  void e2;

  logger.info('Demo enterprise environment seeded successfully', {
    tenantSlug: 'apex-industrial',
    tenantId: provisioned.tenantId,
    companyId: provisioned.companyId,
  });

  return { seeded: true, tenantId: provisioned.tenantId, companyId: provisioned.companyId };
}

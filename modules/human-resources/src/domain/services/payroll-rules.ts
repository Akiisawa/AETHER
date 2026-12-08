import { z } from 'zod';

export type PayrollRuleHomologationStatus =
  | 'PENDING_LEGAL_HOMOLOGATION'
  | 'HOMOLOGATED'
  | 'DEPRECATED';

export const InssBracketSchema = z.object({
  upTo: z.string(),
  bps: z.number().int().min(0).max(10000),
});

export const IrrfBracketSchema = z.object({
  upTo: z.string().nullable(),
  bps: z.number().int().min(0).max(10000),
  deduction: z.string(),
});

export const IrrfMonthlyReductionRuleSchema = z.object({
  fullExemptionGrossUpTo: z.string(),
  phaseOutGrossUpTo: z.string(),
  linearBase: z.string(),
  /** Linear slope multiplied by 1,000,000 for exact BigInt arithmetic (e.g., 0.133145 -> 133145) */
  linearFactorMicros: z.number().int().min(0),
});

export const PayrollRulePayloadSchema = z.object({
  inssCeiling: z.string(),
  inssBrackets: z.array(InssBracketSchema).min(1),
  irrfBrackets: z.array(IrrfBracketSchema).min(1),
  irrfMonthlyReduction: IrrfMonthlyReductionRuleSchema.nullable().optional(),
  fgtsBps: z.number().int().min(0).max(10000).default(800),
  employerInssBps: z.number().int().min(0).max(10000).default(2000),
  overtimeMultiplierPercent: z.number().int().min(100).max(300).default(150),
  legalReference: z.string().min(3),
});

export type PayrollRulePayload = z.infer<typeof PayrollRulePayloadSchema>;

export interface PayrollRuleSet {
  id?: string;
  versionCode: string;
  name: string;
  validFrom: string; // YYYY-MM
  validUntil: string | null; // YYYY-MM or null (open-ended)
  homologationStatus: PayrollRuleHomologationStatus;
  rules: PayrollRulePayload;
}

/**
 * Legacy 2025 reference table kept for historical competence reproducibility (<= 2025-12).
 * Explicitly marked PENDING_LEGAL_HOMOLOGATION until formally approved by DP/Contabilidade.
 */
export const BR_CLT_2025_LEGACY_RULES: PayrollRuleSet = {
  versionCode: 'BR_CLT_2025_LEGACY',
  name: 'Tabela Referencial CLT 2025 (Pendente de Homologação Formal)',
  validFrom: '2020-01',
  validUntil: '2025-12',
  homologationStatus: 'PENDING_LEGAL_HOMOLOGATION',
  rules: {
    inssCeiling: '8157.4100',
    inssBrackets: [
      { upTo: '1518.0000', bps: 750 },
      { upTo: '2793.8800', bps: 900 },
      { upTo: '4190.8300', bps: 1200 },
      { upTo: '8157.4100', bps: 1400 },
    ],
    irrfBrackets: [
      { upTo: '2259.2000', bps: 0, deduction: '0.0000' },
      { upTo: '2826.6500', bps: 750, deduction: '169.4400' },
      { upTo: '3751.0500', bps: 1500, deduction: '381.4400' },
      { upTo: '4664.6800', bps: 2250, deduction: '662.7700' },
      { upTo: null, bps: 2750, deduction: '896.0000' },
    ],
    irrfMonthlyReduction: null,
    fgtsBps: 800,
    employerInssBps: 2000,
    overtimeMultiplierPercent: 150,
    legalReference:
      'Referência preliminar 2025 (INSS teto R$ 8.157,41; IRRF faixa isenta R$ 2.259,20) — requer validação formal de DP/Contabilidade.',
  },
};

/**
 * 2026 competence baseline rule set structured by effective date (>= 2026-01).
 * Never presumes legal homologation: remains PENDING_LEGAL_HOMOLOGATION until
 * a tenant's DP/Contabilidade formally reviews and homologates a persisted rule version.
 */
export const BR_CLT_2026_DRAFT_RULES: PayrollRuleSet = {
  versionCode: 'BR_CLT_2026_DRAFT',
  name: 'Tabela Referencial CLT 2026 — Rascunho Estruturado (Pendente de Homologação)',
  validFrom: '2026-01',
  validUntil: null,
  homologationStatus: 'PENDING_LEGAL_HOMOLOGATION',
  rules: {
    inssCeiling: '8475.5500',
    inssBrackets: [
      { upTo: '1621.0000', bps: 750 },
      { upTo: '2902.8400', bps: 900 },
      { upTo: '4354.2700', bps: 1200 },
      { upTo: '8475.5500', bps: 1400 },
    ],
    irrfBrackets: [
      { upTo: '2428.8000', bps: 0, deduction: '0.0000' },
      { upTo: '2826.6500', bps: 750, deduction: '182.1600' },
      { upTo: '3751.0500', bps: 1500, deduction: '394.1600' },
      { upTo: '4664.6800', bps: 2250, deduction: '675.4900' },
      { upTo: null, bps: 2750, deduction: '908.7300' },
    ],
    irrfMonthlyReduction: {
      fullExemptionGrossUpTo: '5000.0000',
      phaseOutGrossUpTo: '7350.0000',
      linearBase: '978.6200',
      linearFactorMicros: 133145,
    },
    fgtsBps: 800,
    employerInssBps: 2000,
    overtimeMultiplierPercent: 150,
    legalReference:
      'Estrutura referencial 2026 (INSS teto R$ 8.475,55; IRRF base R$ 2.428,80 + redução mensal até R$ 5.000,00 com transição até R$ 7.350,00) — NÃO HOMOLOGADA LEGALMENTE; depende de revisão formal pelo DP/Contabilidade (Decisão D03).',
  },
};

export const BUILTIN_PAYROLL_RULE_SETS: PayrollRuleSet[] = [
  BR_CLT_2025_LEGACY_RULES,
  BR_CLT_2026_DRAFT_RULES,
];

export function isRuleEffectiveForMonth(rule: PayrollRuleSet, referenceMonth: string): boolean {
  if (rule.homologationStatus === 'DEPRECATED') return false;
  if (referenceMonth < rule.validFrom) return false;
  if (rule.validUntil !== null && referenceMonth > rule.validUntil) return false;
  return true;
}

/**
 * Resolves the effective payroll rule version for a given competence (YYYY-MM).
 * Precedence:
 * 1. Tenant-persisted HOMOLOGATED rule covering referenceMonth (latest validFrom)
 * 2. Tenant-persisted PENDING_LEGAL_HOMOLOGATION rule covering referenceMonth
 * 3. Built-in reference rule covering referenceMonth (always PENDING_LEGAL_HOMOLOGATION)
 */
export function resolveEffectivePayrollRuleSet(
  referenceMonth?: string,
  tenantRules: PayrollRuleSet[] = [],
): PayrollRuleSet {
  if (!referenceMonth) {
    return BR_CLT_2025_LEGACY_RULES;
  }

  const sortByLatest = (a: PayrollRuleSet, b: PayrollRuleSet) =>
    b.validFrom.localeCompare(a.validFrom);

  const matchingTenant = tenantRules
    .filter((r) => isRuleEffectiveForMonth(r, referenceMonth))
    .sort(sortByLatest);

  const homologated = matchingTenant.find((r) => r.homologationStatus === 'HOMOLOGATED');
  if (homologated) return homologated;

  if (matchingTenant[0]) return matchingTenant[0];

  const matchingBuiltin = BUILTIN_PAYROLL_RULE_SETS.filter((r) =>
    isRuleEffectiveForMonth(r, referenceMonth),
  ).sort(sortByLatest);

  return matchingBuiltin[0] ?? BR_CLT_2026_DRAFT_RULES;
}

/**
 * Returns [firstDayIso, lastDayIso] for a YYYY-MM competence string.
 */
export function getCompetenceDateBounds(referenceMonth: string): {
  monthStart: string;
  monthEnd: string;
} {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(referenceMonth);
  if (!match) {
    throw new Error(`Competência inválida: "${referenceMonth}". Utilize o formato YYYY-MM.`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const mm = String(month).padStart(2, '0');
  const dd = String(lastDay).padStart(2, '0');
  return {
    monthStart: `${year}-${mm}-01`,
    monthEnd: `${year}-${mm}-${dd}`,
  };
}

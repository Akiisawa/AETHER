import { Money } from '@aether/validation';
import {
  resolveEffectivePayrollRuleSet,
  type PayrollRuleHomologationStatus,
  type PayrollRuleSet,
} from './payroll-rules.js';

export interface PayrollItemCalculationInput {
  baseSalary: Money;
  overtimeMinutes: number;
  weeklyHours: number;
  benefitsMonthly: Money;
  contractType: 'CLT' | 'PJ' | 'INTERN' | 'EXECUTIVE' | 'TEMPORARY';
  /** Competence month in YYYY-MM format used to resolve effective-dated rules. */
  referenceMonth?: string;
  /** Optional explicit effective-dated rule version (takes precedence over built-in defaults). */
  ruleSet?: PayrollRuleSet;
}

export interface PayrollCalculationMemory {
  ruleVersionCode: string;
  ruleHomologationStatus: PayrollRuleHomologationStatus;
  referenceMonth: string | null;
  legalReference: string;
  contractType: string;
  grossAmount: string;
  inssBase: string;
  inssSlices: Array<{ upTo: string; bps: number; sliceBase: string; amount: string }>;
  irrfTaxableBase: string;
  irrfRawAmount: string;
  irrfMonthlyReductionApplied: string;
  irrfFinalAmount: string;
  fgtsBps: number;
  employerInssBps: number;
}

export interface PayrollItemCalculationResult {
  baseSalary: Money;
  overtimeAmount: Money;
  benefitsAmount: Money;
  grossAmount: Money;
  inssDeduction: Money;
  irrfDeduction: Money;
  otherDeductions: Money;
  netAmount: Money;
  fgtsProvision: Money;
  employerInss: Money;
  ruleVersionCode: string;
  ruleHomologationStatus: PayrollRuleHomologationStatus;
  calculationMemory: PayrollCalculationMemory;
}

/**
 * Exact decimal progressive Brazilian payroll calculation engine (zero IEEE-754 floating point).
 * Uses versioned, effective-dated rule tables resolved by competence (`referenceMonth`)
 * and emits an auditable calculation memory snapshot without presuming legal homologation.
 */
export function calculateEmployeePayrollItem(
  input: PayrollItemCalculationInput,
): PayrollItemCalculationResult {
  const currency = input.baseSalary.currency;
  const activeRule = input.ruleSet ?? resolveEffectivePayrollRuleSet(input.referenceMonth);
  const rules = activeRule.rules;

  // Monthly standard hours = weeklyHours * 5 (CLT convention: 44h/wk -> 220h/mo)
  const monthlyHours = BigInt(Math.max(1, input.weeklyHours * 5));
  let overtimeAmount = Money.zero(currency);
  if (input.overtimeMinutes > 0 && input.contractType === 'CLT') {
    // baseSalary * (overtimeMinutes / 60) * (overtimeMultiplierPercent / 100) / monthlyHours
    const otScaled =
      (input.baseSalary.scaled *
        BigInt(input.overtimeMinutes) *
        BigInt(rules.overtimeMultiplierPercent)) /
      (monthlyHours * 6000n);
    overtimeAmount = Money.fromScaled(otScaled, currency);
  }

  const grossAmount = input.baseSalary.add(overtimeAmount).add(input.benefitsMonthly);

  if (input.contractType === 'PJ' || input.contractType === 'INTERN') {
    return {
      baseSalary: input.baseSalary,
      overtimeAmount,
      benefitsAmount: input.benefitsMonthly,
      grossAmount,
      inssDeduction: Money.zero(currency),
      irrfDeduction: Money.zero(currency),
      otherDeductions: Money.zero(currency),
      netAmount: grossAmount,
      fgtsProvision: Money.zero(currency),
      employerInss: Money.zero(currency),
      ruleVersionCode: activeRule.versionCode,
      ruleHomologationStatus: activeRule.homologationStatus,
      calculationMemory: {
        ruleVersionCode: activeRule.versionCode,
        ruleHomologationStatus: activeRule.homologationStatus,
        referenceMonth: input.referenceMonth ?? null,
        legalReference: rules.legalReference,
        contractType: input.contractType,
        grossAmount: grossAmount.toDecimalString(),
        inssBase: '0.0000',
        inssSlices: [],
        irrfTaxableBase: '0.0000',
        irrfRawAmount: '0.0000',
        irrfMonthlyReductionApplied: '0.0000',
        irrfFinalAmount: '0.0000',
        fgtsBps: 0,
        employerInssBps: 0,
      },
    };
  }

  // Progressive INSS brackets capped at rule ceiling
  const inssCeiling = Money.fromDecimal(rules.inssCeiling, currency);
  const inssBase = grossAmount.greaterThan(inssCeiling) ? inssCeiling : grossAmount;
  const inssCalc = computeProgressiveInss(inssBase, rules.inssBrackets);
  const inssDeduction = inssCalc.total;

  // IRRF taxable base = gross - INSS
  const taxableBase = grossAmount.subtract(inssDeduction);
  const irrfRaw = computeProgressiveIrrf(taxableBase, rules.irrfBrackets);
  const irrfReduction = computeIrrfMonthlyReduction(grossAmount, irrfRaw, rules.irrfMonthlyReduction ?? null);
  const irrfAfterReduction = irrfRaw.subtract(irrfReduction);
  const irrfDeduction = irrfAfterReduction.isNegative() ? Money.zero(currency) : irrfAfterReduction;

  const totalDeductions = inssDeduction.add(irrfDeduction);
  const netAmount = grossAmount.subtract(totalDeductions);

  // Employer provisions: FGTS + Employer INSS
  const fgtsProvision = grossAmount.percentageBps(BigInt(rules.fgtsBps));
  const employerInss = grossAmount.percentageBps(BigInt(rules.employerInssBps));

  return {
    baseSalary: input.baseSalary,
    overtimeAmount,
    benefitsAmount: input.benefitsMonthly,
    grossAmount,
    inssDeduction,
    irrfDeduction,
    otherDeductions: Money.zero(currency),
    netAmount,
    fgtsProvision,
    employerInss,
    ruleVersionCode: activeRule.versionCode,
    ruleHomologationStatus: activeRule.homologationStatus,
    calculationMemory: {
      ruleVersionCode: activeRule.versionCode,
      ruleHomologationStatus: activeRule.homologationStatus,
      referenceMonth: input.referenceMonth ?? null,
      legalReference: rules.legalReference,
      contractType: input.contractType,
      grossAmount: grossAmount.toDecimalString(),
      inssBase: inssBase.toDecimalString(),
      inssSlices: inssCalc.slices,
      irrfTaxableBase: taxableBase.toDecimalString(),
      irrfRawAmount: irrfRaw.toDecimalString(),
      irrfMonthlyReductionApplied: irrfReduction.toDecimalString(),
      irrfFinalAmount: irrfDeduction.toDecimalString(),
      fgtsBps: rules.fgtsBps,
      employerInssBps: rules.employerInssBps,
    },
  };
}

function computeProgressiveInss(
  base: Money,
  brackets: Array<{ upTo: string; bps: number }>,
): {
  total: Money;
  slices: Array<{ upTo: string; bps: number; sliceBase: string; amount: string }>;
} {
  const c = base.currency;
  let prevLimit = Money.zero(c);
  let total = Money.zero(c);
  const slices: Array<{ upTo: string; bps: number; sliceBase: string; amount: string }> = [];

  for (const b of brackets) {
    if (!base.greaterThan(prevLimit)) break;
    const limit = Money.fromDecimal(b.upTo, c);
    const upper = base.greaterThan(limit) ? limit : base;
    const slice = upper.subtract(prevLimit);
    const sliceAmount = slice.percentageBps(BigInt(b.bps));
    total = total.add(sliceAmount);
    slices.push({
      upTo: limit.toDecimalString(),
      bps: b.bps,
      sliceBase: slice.toDecimalString(),
      amount: sliceAmount.toDecimalString(),
    });
    prevLimit = limit;
  }

  return { total, slices };
}

function computeProgressiveIrrf(
  taxableBase: Money,
  brackets: Array<{ upTo: string | null; bps: number; deduction: string }>,
): Money {
  const c = taxableBase.currency;
  for (const b of brackets) {
    if (b.upTo === null || !taxableBase.greaterThan(Money.fromDecimal(b.upTo, c))) {
      if (b.bps === 0) return Money.zero(c);
      const raw = taxableBase
        .percentageBps(BigInt(b.bps))
        .subtract(Money.fromDecimal(b.deduction, c));
      return raw.isNegative() ? Money.zero(c) : raw;
    }
  }
  return Money.zero(c);
}

function computeIrrfMonthlyReduction(
  grossAmount: Money,
  irrfRaw: Money,
  rule: {
    fullExemptionGrossUpTo: string;
    phaseOutGrossUpTo: string;
    linearBase: string;
    linearFactorMicros: number;
  } | null,
): Money {
  const c = grossAmount.currency;
  if (!rule || !irrfRaw.isPositive()) {
    return Money.zero(c);
  }

  const fullLimit = Money.fromDecimal(rule.fullExemptionGrossUpTo, c);
  if (!grossAmount.greaterThan(fullLimit)) {
    return irrfRaw;
  }

  const phaseOutLimit = Money.fromDecimal(rule.phaseOutGrossUpTo, c);
  if (grossAmount.greaterThan(phaseOutLimit)) {
    return Money.zero(c);
  }

  // Linear reduction = linearBase - (linearFactor * grossAmount), floored at 0 and capped at irrfRaw
  const linearBase = Money.fromDecimal(rule.linearBase, c);
  const slopeScaled = (grossAmount.scaled * BigInt(rule.linearFactorMicros)) / 1_000_000n;
  const slopeAmount = Money.fromScaled(slopeScaled, c);
  const reduction = linearBase.subtract(slopeAmount);
  if (!reduction.isPositive()) {
    return Money.zero(c);
  }
  return reduction.greaterThan(irrfRaw) ? irrfRaw : reduction;
}

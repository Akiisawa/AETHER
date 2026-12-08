import { Money } from '@aether/validation';

export interface PayrollItemCalculationInput {
  baseSalary: Money;
  overtimeMinutes: number;
  weeklyHours: number;
  benefitsMonthly: Money;
  contractType: 'CLT' | 'PJ' | 'INTERN' | 'EXECUTIVE' | 'TEMPORARY';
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
}

/**
 * Exact decimal progressive Brazilian payroll calculation engine (zero IEEE-754 floating point).
 * Uses BigInt basis points for INSS, IRRF, FGTS (8%), and Employer INSS (20%).
 */
export function calculateEmployeePayrollItem(
  input: PayrollItemCalculationInput,
): PayrollItemCalculationResult {
  const currency = input.baseSalary.currency;

  // Monthly standard hours = weeklyHours * 5 (CLT convention: 44h/wk -> 220h/mo)
  const monthlyHours = BigInt(Math.max(1, input.weeklyHours * 5));
  let overtimeAmount = Money.zero(currency);
  if (input.overtimeMinutes > 0 && input.contractType === 'CLT') {
    // 50% overtime premium: baseSalary * (overtimeMinutes / 60) * 1.5 / monthlyHours
    const otScaled =
      (input.baseSalary.scaled * BigInt(input.overtimeMinutes) * 3n) / (monthlyHours * 120n);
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
    };
  }

  // Progressive INSS brackets (capped at official ceiling R$ 8,157.41 -> R$ 951.62)
  const inssCeiling = Money.fromDecimal('8157.4100', currency);
  const inssBase = grossAmount.greaterThan(inssCeiling) ? inssCeiling : grossAmount;
  const inssDeduction = computeProgressiveInss(inssBase);

  // IRRF taxable base = gross - INSS
  const taxableBase = grossAmount.subtract(inssDeduction);
  const irrfDeduction = computeProgressiveIrrf(taxableBase);

  const totalDeductions = inssDeduction.add(irrfDeduction);
  const netAmount = grossAmount.subtract(totalDeductions);

  // Employer provisions: 8% FGTS + 20% INSS Patronal
  const fgtsProvision = grossAmount.percentageBps(800n);
  const employerInss = grossAmount.percentageBps(2000n);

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
  };
}

function computeProgressiveInss(base: Money): Money {
  const c = base.currency;
  const brackets: Array<{ upTo: Money; bps: bigint }> = [
    { upTo: Money.fromDecimal('1518.0000', c), bps: 750n },
    { upTo: Money.fromDecimal('2793.8800', c), bps: 900n },
    { upTo: Money.fromDecimal('4190.8300', c), bps: 1200n },
    { upTo: Money.fromDecimal('8157.4100', c), bps: 1400n },
  ];

  let prevLimit = Money.zero(c);
  let total = Money.zero(c);

  for (const b of brackets) {
    if (!base.greaterThan(prevLimit)) break;
    const upper = base.greaterThan(b.upTo) ? b.upTo : base;
    const slice = upper.subtract(prevLimit);
    total = total.add(slice.percentageBps(b.bps));
    prevLimit = b.upTo;
  }

  return total;
}

function computeProgressiveIrrf(taxableBase: Money): Money {
  const c = taxableBase.currency;
  const t1 = Money.fromDecimal('2259.2000', c);
  const t2 = Money.fromDecimal('2826.6500', c);
  const t3 = Money.fromDecimal('3751.0500', c);
  const t4 = Money.fromDecimal('4664.6800', c);

  if (!taxableBase.greaterThan(t1)) return Money.zero(c);

  let raw: Money;
  if (!taxableBase.greaterThan(t2)) {
    raw = taxableBase.percentageBps(750n).subtract(Money.fromDecimal('169.4400', c));
  } else if (!taxableBase.greaterThan(t3)) {
    raw = taxableBase.percentageBps(1500n).subtract(Money.fromDecimal('381.4400', c));
  } else if (!taxableBase.greaterThan(t4)) {
    raw = taxableBase.percentageBps(2250n).subtract(Money.fromDecimal('662.7700', c));
  } else {
    raw = taxableBase.percentageBps(2750n).subtract(Money.fromDecimal('896.0000', c));
  }

  return raw.isNegative() ? Money.zero(c) : raw;
}

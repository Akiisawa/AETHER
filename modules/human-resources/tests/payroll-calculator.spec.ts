import { describe, expect, it } from 'vitest';
import { Money } from '@aether/validation';
import {
  assertPayrollReversalTransition,
  assertPayrollTransition,
  BR_CLT_2025_LEGACY_RULES,
  calculateEmployeePayrollItem,
  resolveEffectivePayrollRuleSet,
  type PayrollRuleSet,
} from '../src/index.js';

describe('@aether/module-human-resources — Payroll Engine & State Machines', () => {
  it('computes exact progressive INSS, IRRF, FGTS, and Employer INSS for CLT', () => {
    const res = calculateEmployeePayrollItem({
      baseSalary: Money.fromDecimal('10000.0000'),
      overtimeMinutes: 0,
      weeklyHours: 44,
      benefitsMonthly: Money.fromDecimal('1000.0000'),
      contractType: 'CLT',
    });

    expect(res.grossAmount.toDecimalString()).toBe('11000.0000');
    expect(res.inssDeduction.isPositive()).toBe(true);
    expect(res.irrfDeduction.isPositive()).toBe(true);
    expect(res.fgtsProvision.toDecimalString()).toBe('880.0000'); // 8% of 11,000
    expect(res.employerInss.toDecimalString()).toBe('2200.0000'); // 20% of 11,000
    expect(
      res.netAmount.add(res.inssDeduction).add(res.irrfDeduction).equals(res.grossAmount),
    ).toBe(true);
  });

  it('computes zero statutory deductions for PJ contracts', () => {
    const res = calculateEmployeePayrollItem({
      baseSalary: Money.fromDecimal('12000.0000'),
      overtimeMinutes: 120,
      weeklyHours: 40,
      benefitsMonthly: Money.zero('BRL'),
      contractType: 'PJ',
    });
    expect(res.netAmount.toDecimalString()).toBe('12000.0000');
    expect(res.inssDeduction.isZero()).toBe(true);
    expect(res.fgtsProvision.isZero()).toBe(true);
  });

  it('enforces valid payroll status transitions and formal reversal reopening', () => {
    expect(() => assertPayrollTransition('DRAFT', 'CALCULATED')).not.toThrow();
    expect(() => assertPayrollTransition('DRAFT', 'APPROVED')).toThrow();
    expect(() => assertPayrollTransition('SETTLED', 'CANCELLED')).toThrow();
    expect(() => assertPayrollReversalTransition('SETTLED')).not.toThrow();
    expect(() => assertPayrollReversalTransition('DRAFT')).toThrow();
  });

  it('resolves effective-dated rules by competence (2025 vs 2026) without presuming legal homologation', () => {
    const calc2025 = calculateEmployeePayrollItem({
      baseSalary: Money.fromDecimal('3000.0000'),
      overtimeMinutes: 0,
      weeklyHours: 44,
      benefitsMonthly: Money.zero('BRL'),
      contractType: 'CLT',
      referenceMonth: '2025-11',
    });

    const calc2026 = calculateEmployeePayrollItem({
      baseSalary: Money.fromDecimal('3000.0000'),
      overtimeMinutes: 0,
      weeklyHours: 44,
      benefitsMonthly: Money.zero('BRL'),
      contractType: 'CLT',
      referenceMonth: '2026-01',
    });

    expect(calc2025.ruleVersionCode).toBe('BR_CLT_2025_LEGACY');
    expect(calc2025.ruleHomologationStatus).toBe('PENDING_LEGAL_HOMOLOGATION');
    expect(calc2025.irrfDeduction.isPositive()).toBe(true);

    // 2026 structured draft rule reduces IRRF to 0.0000 for R$ 3,000.00 CLT, explicitly unhomologated
    expect(calc2026.ruleVersionCode).toBe('BR_CLT_2026_DRAFT');
    expect(calc2026.ruleHomologationStatus).toBe('PENDING_LEGAL_HOMOLOGATION');
    expect(calc2026.irrfDeduction.toDecimalString()).toBe('0.0000');
    expect(calc2026.calculationMemory.inssSlices.length).toBeGreaterThan(0);
    expect(calc2026.calculationMemory.referenceMonth).toBe('2026-01');
  });

  it('prioritizes tenant-homologated effective rule sets over built-in drafts', () => {
    const tenantHomologated: PayrollRuleSet = {
      ...BR_CLT_2025_LEGACY_RULES,
      versionCode: 'TENANT_HOMOLOGATED_2026',
      validFrom: '2026-01',
      validUntil: null,
      homologationStatus: 'HOMOLOGATED',
    };

    const resolved2026 = resolveEffectivePayrollRuleSet('2026-03', [tenantHomologated]);
    const resolved2025 = resolveEffectivePayrollRuleSet('2025-10', [tenantHomologated]);

    expect(resolved2026.versionCode).toBe('TENANT_HOMOLOGATED_2026');
    expect(resolved2026.homologationStatus).toBe('HOMOLOGATED');
    expect(resolved2025.versionCode).toBe('BR_CLT_2025_LEGACY');
  });
});

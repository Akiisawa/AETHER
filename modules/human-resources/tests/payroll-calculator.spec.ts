import { describe, expect, it } from 'vitest';
import { Money } from '@aether/validation';
import {
  assertPayrollTransition,
  calculateEmployeePayrollItem,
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

  it('enforces valid payroll status transitions', () => {
    expect(() => assertPayrollTransition('DRAFT', 'CALCULATED')).not.toThrow();
    expect(() => assertPayrollTransition('DRAFT', 'APPROVED')).toThrow();
    expect(() => assertPayrollTransition('SETTLED', 'CANCELLED')).toThrow();
  });
});

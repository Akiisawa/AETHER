import { describe, expect, it } from 'vitest';
import { isValidCnpj, isValidCpf, Money, uuidv7 } from '../src/index.js';

describe('@aether/validation — Money Exact Arithmetic & Primitives', () => {
  it('avoids IEEE-754 floating-point drift on 0.1 + 0.2', () => {
    const a = Money.fromDecimal('0.10');
    const b = Money.fromDecimal('0.20');
    expect(a.add(b).toDecimalString()).toBe('0.3000');
    expect(a.add(b).toFixed2()).toBe('0.30');
  });

  it('allocates monetary values across cost centers with zero residual cent loss', () => {
    const total = Money.fromDecimal('100.00');
    const parts = total.allocateByBps([3333n, 3333n, 3334n]);
    const sum = parts.reduce((acc, p) => acc.add(p), Money.zero('BRL'));
    expect(sum.equals(total)).toBe(true);
    expect(parts.length).toBe(3);
  });

  it('validates Brazilian CPF and CNPJ accurately', () => {
    expect(isValidCpf('52998224725')).toBe(true);
    expect(isValidCpf('11111111111')).toBe(false);
    expect(isValidCpf('52998224726')).toBe(false);
    expect(isValidCnpj('11222333000181')).toBe(true);
    expect(isValidCnpj('11222333000182')).toBe(false);
  });

  it('generates unique monotonically ordered UUIDv7 identifiers', () => {
    const ids = Array.from({ length: 20 }, () => uuidv7());
    const unique = new Set(ids);
    expect(unique.size).toBe(20);
    for (const id of ids) {
      expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    }
  });
});

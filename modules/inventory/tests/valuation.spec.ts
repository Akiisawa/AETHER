import { describe, expect, it } from 'vitest';
import {
  allocateCutValues,
  applyValuationDelta,
  computeWeightedAverageUnitCost,
  multiplyQtyByUnitCost,
  Qty6,
  UnitCost6,
  Value4,
} from '@aether/module-inventory';
import { DomainRuleError } from '@aether/validation';

describe('Inventory Exact Decimal Valuation Engine (Weighted Moving Average)', () => {
  it('computes exact weighted moving average across multiple receipts and outbound consumption (AL-10)', () => {
    // 10 UN @ R$ 10.00 => pool = 10 UN, R$ 100.00, avg = R$ 10.00
    const s1 = applyValuationDelta({
      poolQty: Qty6.zero(),
      poolValue: Value4.zero(),
      qtyDelta: Qty6.fromDecimal('10'),
      explicitUnitCost: UnitCost6.fromDecimal('10'),
    });
    expect(s1.nextQty.toDecimalString()).toBe('10.000000');
    expect(s1.nextValue.toDecimalString()).toBe('100.0000');
    expect(s1.nextAvgUnitCost.toDecimalString()).toBe('10.000000');

    // +10 UN @ R$ 14.00 => pool = 20 UN, R$ 240.00, avg = R$ 12.00
    const s2 = applyValuationDelta({
      poolQty: s1.nextQty,
      poolValue: s1.nextValue,
      qtyDelta: Qty6.fromDecimal('10'),
      explicitUnitCost: UnitCost6.fromDecimal('14'),
    });
    expect(s2.nextQty.toDecimalString()).toBe('20.000000');
    expect(s2.nextValue.toDecimalString()).toBe('240.0000');
    expect(s2.nextAvgUnitCost.toDecimalString()).toBe('12.000000');

    // -5 UN => applied cost = -R$ 60.00, remaining pool = 15 UN, R$ 180.00, avg = R$ 12.00
    const s3 = applyValuationDelta({
      poolQty: s2.nextQty,
      poolValue: s2.nextValue,
      qtyDelta: Qty6.fromDecimal('-5'),
    });
    expect(s3.appliedUnitCost.toDecimalString()).toBe('12.000000');
    expect(s3.appliedTotalValue.toDecimalString()).toBe('-60.0000');
    expect(s3.nextQty.toDecimalString()).toBe('15.000000');
    expect(s3.nextValue.toDecimalString()).toBe('180.0000');
    expect(s3.nextAvgUnitCost.toDecimalString()).toBe('12.000000');
  });

  it('absorbs sub-cent residual on full depletion so zero qty always yields zero value', () => {
    const s1 = applyValuationDelta({
      poolQty: Qty6.zero(),
      poolValue: Value4.zero(),
      qtyDelta: Qty6.fromDecimal('3'),
      explicitTotalValue: Value4.fromDecimal('10.0000'),
    });
    expect(s1.nextAvgUnitCost.toDecimalString()).toBe('3.333333');

    const s2 = applyValuationDelta({
      poolQty: s1.nextQty,
      poolValue: s1.nextValue,
      qtyDelta: Qty6.fromDecimal('-1'),
    });
    const s3 = applyValuationDelta({
      poolQty: s2.nextQty,
      poolValue: s2.nextValue,
      qtyDelta: Qty6.fromDecimal('-2'),
    });
    expect(s3.nextQty.toDecimalString()).toBe('0.000000');
    expect(s3.nextValue.toDecimalString()).toBe('0.0000');
    expect(s3.nextAvgUnitCost.toDecimalString()).toBe('0.000000');
  });

  it('rejects negative resulting pool quantity', () => {
    expect(() =>
      applyValuationDelta({
        poolQty: Qty6.fromDecimal('5'),
        poolValue: Value4.fromDecimal('50'),
        qtyDelta: Qty6.fromDecimal('-6'),
      }),
    ).toThrow(DomainRuleError);
  });

  it('allocates cut / offcut values proportionally with exact remainder conservation (AL-05)', () => {
    // 6m bar worth R$ 60.00 cut into 4m applied + 2m offcut => exact R$ 40.00 + R$ 20.00
    const alloc = allocateCutValues(Value4.fromDecimal('60.0000'), [
      Qty6.fromDecimal('4'),
      Qty6.fromDecimal('2'),
    ]);
    expect(alloc[0]!.toDecimalString()).toBe('40.0000');
    expect(alloc[1]!.toDecimalString()).toBe('20.0000');

    // Non-divisible case: R$ 10.00 split into 1/3 + 1/3 + 1/3 => sum strictly equals R$ 10.0000
    const thirds = allocateCutValues(Value4.fromDecimal('10.0000'), [
      Qty6.fromDecimal('1'),
      Qty6.fromDecimal('1'),
      Qty6.fromDecimal('1'),
    ]);
    const total = thirds.reduce((acc, v) => acc.add(v), Value4.zero());
    expect(total.toDecimalString()).toBe('10.0000');
  });

  it('converts rational unit factors accurately without float drift', () => {
    const qtyBoxes = Qty6.fromDecimal('2.5');
    const converted = qtyBoxes.multiplyFactor(Qty6.fromDecimal('12'), Qty6.fromDecimal('1'));
    expect(converted.toDecimalString()).toBe('30.000000');
    expect(multiplyQtyByUnitCost(converted, UnitCost6.fromDecimal('7.5')).toDecimalString()).toBe('225.0000');
    expect(computeWeightedAverageUnitCost(converted, Value4.fromDecimal('225.0000')).toDecimalString()).toBe('7.500000');
  });
});

import { DomainRuleError, ValidationError } from '@aether/validation';

const QTY_SCALE = 1_000_000n; // 6 decimal places (NUMERIC(18,6))
const COST_SCALE = 1_000_000n; // 6 decimal places for unit cost (NUMERIC(18,6))
const VALUE_SCALE = 10_000n; // 4 decimal places for total monetary value (NUMERIC(18,4))

function parseScaledBigInt(raw: string | number, decimals: number, label: string): bigint {
  const str = String(raw).trim();
  if (!/^-?\d+(?:\.\d+)?$/.test(str)) {
    throw new ValidationError(`${label} inválido: "${raw}"`);
  }
  const negative = str.startsWith('-');
  const unsigned = negative ? str.slice(1) : str;
  const [intPart, fracPart = ''] = unsigned.split('.');
  const paddedFrac = fracPart.padEnd(decimals, '0').slice(0, decimals);
  const combined = BigInt(intPart || '0') * 10n ** BigInt(decimals) + BigInt(paddedFrac || '0');
  return negative ? -combined : combined;
}

function formatScaledBigInt(val: bigint, decimals: number): string {
  const negative = val < 0n;
  const abs = negative ? -val : val;
  const factor = 10n ** BigInt(decimals);
  const intPart = abs / factor;
  const fracPart = (abs % factor).toString().padStart(decimals, '0');
  return `${negative ? '-' : ''}${intPart.toString()}.${fracPart}`;
}

function divRoundHalfUp(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= 0n) {
    throw new DomainRuleError('Denominador inválido em cálculo decimal de estoque');
  }
  if (numerator >= 0n) {
    return (numerator + denominator / 2n) / denominator;
  }
  return -((-numerator + denominator / 2n) / denominator);
}

/** Exact 6-decimal quantity value object (zero IEEE-754 float) */
export class Qty6 {
  private constructor(public readonly scaled: bigint) {}

  static zero(): Qty6 {
    return new Qty6(0n);
  }

  static fromDecimal(val: string | number): Qty6 {
    return new Qty6(parseScaledBigInt(val, 6, 'Quantidade'));
  }

  static fromScaled(scaled: bigint): Qty6 {
    return new Qty6(scaled);
  }

  add(other: Qty6): Qty6 {
    return new Qty6(this.scaled + other.scaled);
  }

  subtract(other: Qty6): Qty6 {
    return new Qty6(this.scaled - other.scaled);
  }

  negate(): Qty6 {
    return new Qty6(-this.scaled);
  }

  isPositive(): boolean {
    return this.scaled > 0n;
  }

  isNegative(): boolean {
    return this.scaled < 0n;
  }

  isZero(): boolean {
    return this.scaled === 0n;
  }

  greaterThan(other: Qty6): boolean {
    return this.scaled > other.scaled;
  }

  equals(other: Qty6): boolean {
    return this.scaled === other.scaled;
  }

  /** Converts quantity by exact rational factor (numerator / denominator) */
  multiplyFactor(numerator: Qty6, denominator: Qty6): Qty6 {
    if (!numerator.isPositive() || !denominator.isPositive()) {
      throw new ValidationError('Fator de conversão de unidade deve ser positivo');
    }
    return new Qty6(divRoundHalfUp(this.scaled * numerator.scaled, denominator.scaled));
  }

  toDecimalString(): string {
    return formatScaledBigInt(this.scaled, 6);
  }
}

/** Exact 6-decimal unit cost value object */
export class UnitCost6 {
  private constructor(public readonly scaled: bigint) {}

  static zero(): UnitCost6 {
    return new UnitCost6(0n);
  }

  static fromDecimal(val: string | number): UnitCost6 {
    return new UnitCost6(parseScaledBigInt(val, 6, 'Custo unitário'));
  }

  static fromScaled(scaled: bigint): UnitCost6 {
    return new UnitCost6(scaled);
  }

  isNegative(): boolean {
    return this.scaled < 0n;
  }

  toDecimalString(): string {
    return formatScaledBigInt(this.scaled, 6);
  }
}

/** Exact 4-decimal total monetary value for inventory valuation */
export class Value4 {
  private constructor(public readonly scaled: bigint) {}

  static zero(): Value4 {
    return new Value4(0n);
  }

  static fromDecimal(val: string | number): Value4 {
    return new Value4(parseScaledBigInt(val, 4, 'Valor financeiro de estoque'));
  }

  static fromScaled(scaled: bigint): Value4 {
    return new Value4(scaled);
  }

  add(other: Value4): Value4 {
    return new Value4(this.scaled + other.scaled);
  }

  subtract(other: Value4): Value4 {
    return new Value4(this.scaled - other.scaled);
  }

  isNegative(): boolean {
    return this.scaled < 0n;
  }

  toDecimalString(): string {
    return formatScaledBigInt(this.scaled, 4);
  }
}

/**
 * Computes exact total value (scale 4) = qty (scale 6) * unitCost (scale 6) / 10^8.
 */
export function multiplyQtyByUnitCost(qty: Qty6, unitCost: UnitCost6): Value4 {
  // qty (1e6) * unitCost (1e6) = 1e12; value is 1e4 => divide by 1e8
  const raw = qty.scaled * unitCost.scaled;
  return Value4.fromScaled(divRoundHalfUp(raw, 100_000_000n));
}

/**
 * Computes weighted moving average unit cost (scale 6) = totalValue (scale 4) * 10^8 / totalQty (scale 6).
 */
export function computeWeightedAverageUnitCost(totalQty: Qty6, totalValue: Value4): UnitCost6 {
  if (!totalQty.isPositive()) {
    return UnitCost6.zero();
  }
  const numerator = totalValue.scaled * 100_000_000n;
  return UnitCost6.fromScaled(divRoundHalfUp(numerator, totalQty.scaled));
}

/**
 * Computes moving average valuation pool transition for inbound (+) or outbound (-) movement.
 * Guarantees zero negative quantity or value and exact conservation on full depletion.
 * Marked provisionally as operational weighted moving average (pending formal accounting homologation).
 */
export function applyValuationDelta(input: {
  poolQty: Qty6;
  poolValue: Value4;
  qtyDelta: Qty6;
  explicitUnitCost?: UnitCost6;
  explicitTotalValue?: Value4;
}): {
  nextQty: Qty6;
  nextValue: Value4;
  nextAvgUnitCost: UnitCost6;
  appliedUnitCost: UnitCost6;
  appliedTotalValue: Value4;
} {
  const { poolQty, poolValue, qtyDelta } = input;
  const nextQty = poolQty.add(qtyDelta);
  if (nextQty.isNegative()) {
    throw new DomainRuleError('Operação resultaria em quantidade negativa no pool de valorização');
  }

  if (qtyDelta.isPositive()) {
    const appliedTotalValue =
      input.explicitTotalValue ??
      multiplyQtyByUnitCost(qtyDelta, input.explicitUnitCost ?? UnitCost6.zero());
    const appliedUnitCost =
      input.explicitUnitCost ?? computeWeightedAverageUnitCost(qtyDelta, appliedTotalValue);
    const nextValue = poolValue.add(appliedTotalValue);
    const nextAvgUnitCost = computeWeightedAverageUnitCost(nextQty, nextValue);
    return {
      nextQty,
      nextValue,
      nextAvgUnitCost,
      appliedUnitCost,
      appliedTotalValue,
    };
  }

  // Outbound (negative delta)
  const absQty = qtyDelta.negate();
  const currentAvg =
    input.explicitUnitCost ?? computeWeightedAverageUnitCost(poolQty, poolValue);

  let appliedTotalValue: Value4;
  if (nextQty.isZero()) {
    // Full depletion absorbs any sub-cent rounding residual so zero qty always equals zero value
    appliedTotalValue = poolValue;
  } else if (input.explicitTotalValue) {
    appliedTotalValue = input.explicitTotalValue;
  } else {
    appliedTotalValue = multiplyQtyByUnitCost(absQty, currentAvg);
    if (appliedTotalValue.scaled > poolValue.scaled) {
      appliedTotalValue = poolValue;
    }
  }

  const nextValue = poolValue.subtract(appliedTotalValue);
  const nextAvgUnitCost = computeWeightedAverageUnitCost(nextQty, nextValue);

  return {
    nextQty,
    nextValue,
    nextAvgUnitCost,
    appliedUnitCost: currentAvg,
    appliedTotalValue: Value4.fromScaled(-appliedTotalValue.scaled),
  };
}

/**
 * Allocates inputTotalValue proportionally across cut outputs (applied + offcuts + scrap)
 * guaranteeing sum(allocatedValues) === inputTotalValue (exact remainder conservation).
 */
export function allocateCutValues(inputTotalValue: Value4, outputQtys: Qty6[]): Value4[] {
  const totalOut = outputQtys.reduce((acc, q) => acc.add(q), Qty6.zero());
  if (!totalOut.isPositive()) {
    throw new ValidationError('Soma das quantidades de saída do corte deve ser positiva');
  }

  const allocated: bigint[] = [];
  let sumAlloc = 0n;
  for (let i = 0; i < outputQtys.length; i++) {
    if (i === outputQtys.length - 1) {
      allocated.push(inputTotalValue.scaled - sumAlloc);
    } else {
      const part = (inputTotalValue.scaled * outputQtys[i]!.scaled) / totalOut.scaled;
      allocated.push(part);
      sumAlloc += part;
    }
  }

  return allocated.map((s) => Value4.fromScaled(s));
}

export { QTY_SCALE, COST_SCALE, VALUE_SCALE };

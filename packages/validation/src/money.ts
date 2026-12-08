/**
 * Exact fixed-point monetary Value Object backed by BigInt scaled to 4 decimal places (DECIMAL(19,4)).
 * Guarantees zero IEEE-754 floating-point drift across payroll, rateios, cash flow, and DRE.
 */
const SCALE = 10_000n;
const SCALE_DIGITS = 4;

export class Money {
  public readonly scaled: bigint;
  public readonly currency: string;

  private constructor(scaled: bigint, currency: string) {
    this.scaled = scaled;
    this.currency = currency.toUpperCase();
  }

  static zero(currency = 'BRL'): Money {
    return new Money(0n, currency);
  }

  static fromScaled(scaled: bigint, currency = 'BRL'): Money {
    return new Money(scaled, currency);
  }

  static fromCents(cents: number | bigint, currency = 'BRL'): Money {
    const big = typeof cents === 'bigint' ? cents : BigInt(Math.round(cents));
    return new Money(big * 100n, currency);
  }

  static fromDecimal(value: string | number, currency = 'BRL'): Money {
    const raw = typeof value === 'number' ? value.toFixed(SCALE_DIGITS) : value.trim();
    const match = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(raw);
    if (!match) {
      throw new Error(`Invalid decimal monetary string: "${value}"`);
    }
    const sign = match[1] === '-' ? -1n : 1n;
    const intPart = BigInt(match[2] ?? '0');
    const fracRaw = (match[3] ?? '').slice(0, SCALE_DIGITS).padEnd(SCALE_DIGITS, '0');
    const fracPart = BigInt(fracRaw || '0');
    return new Money(sign * (intPart * SCALE + fracPart), currency);
  }

  private assertSameCurrency(other: Money): void {
    if (this.currency !== other.currency) {
      throw new Error(`Currency mismatch: ${this.currency} vs ${other.currency}`);
    }
  }

  add(other: Money): Money {
    this.assertSameCurrency(other);
    return new Money(this.scaled + other.scaled, this.currency);
  }

  subtract(other: Money): Money {
    this.assertSameCurrency(other);
    return new Money(this.scaled - other.scaled, this.currency);
  }

  negate(): Money {
    return new Money(-this.scaled, this.currency);
  }

  isZero(): boolean {
    return this.scaled === 0n;
  }

  isPositive(): boolean {
    return this.scaled > 0n;
  }

  isNegative(): boolean {
    return this.scaled < 0n;
  }

  equals(other: Money): boolean {
    return this.currency === other.currency && this.scaled === other.scaled;
  }

  greaterThan(other: Money): boolean {
    this.assertSameCurrency(other);
    return this.scaled > other.scaled;
  }

  /**
   * Exact percentage computation using basis points (1% = 100 bps, 0.01% = 1 bps).
   * Example: 7.5% -> bps = 750. Half-up rounding to 4 decimal places.
   */
  percentageBps(bps: bigint): Money {
    const numerator = this.scaled * bps;
    const denom = 10_000n;
    const half = numerator >= 0n ? denom / 2n : -(denom / 2n);
    return new Money((numerator + half) / denom, this.currency);
  }

  /**
   * Allocates this Money across integer percentage weights (sum must equal 10000 bps = 100.00%).
   * Guarantees the sum of allocated parts equals the exact original amount (penny-accurate).
   */
  allocateByBps(weightsBps: bigint[]): Money[] {
    if (weightsBps.length === 0) {
      throw new Error('At least one allocation weight is required');
    }
    const totalWeight = weightsBps.reduce((acc, w) => acc + w, 0n);
    if (totalWeight !== 10_000n) {
      throw new Error(`Allocation weights must sum to 10000 bps (100%), received ${totalWeight.toString()}`);
    }

    const parts: bigint[] = [];
    let distributed = 0n;
    for (const w of weightsBps) {
      const share = (this.scaled * w) / 10_000n;
      parts.push(share);
      distributed += share;
    }

    let remainder = this.scaled - distributed;
    const step = remainder >= 0n ? 1n : -1n;
    let idx = 0;
    while (remainder !== 0n) {
      parts[idx] = (parts[idx] ?? 0n) + step;
      remainder -= step;
      idx = (idx + 1) % parts.length;
    }

    return parts.map((p) => new Money(p, this.currency));
  }

  toDecimalString(): string {
    const sign = this.scaled < 0n ? '-' : '';
    const abs = this.scaled < 0n ? -this.scaled : this.scaled;
    const intPart = abs / SCALE;
    const fracPart = (abs % SCALE).toString().padStart(SCALE_DIGITS, '0');
    return `${sign}${intPart.toString()}.${fracPart}`;
  }

  toFixed2(): string {
    const sign = this.scaled < 0n ? '-' : '';
    const abs = this.scaled < 0n ? -this.scaled : this.scaled;
    const roundedCents = (abs + 50n) / 100n;
    const intPart = roundedCents / 100n;
    const cents = (roundedCents % 100n).toString().padStart(2, '0');
    return `${sign}${intPart.toString()}.${cents}`;
  }

  toCents(): number {
    return Number((this.scaled + (this.scaled >= 0n ? 50n : -50n)) / 100n);
  }
}

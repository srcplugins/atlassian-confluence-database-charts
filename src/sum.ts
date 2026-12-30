// Exact sums of the numbers a chart adds up: the resolver's groups and totals, and a chart's "Other".

/** A number's shortest form: a sign, digits, a fraction and an exponent ("-2.005", "1e+21"). */
const written = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]\d+))?$/;
const tenTo = (power: number) => 10n ** BigInt(power);

/**
 * A sum kept exact. Each number added is taken as the decimal its shortest form writes
 * (`String(n)`: "2.005", "1e+21", "1.5e-7"), which is the value as it was entered, and the sum is
 * held as a whole number of 10^-`places`. A number itself is a binary fraction, so adding numbers
 * adds their errors: 2.005 - 2 comes to 0.00499999999999989, which would show as 0, not 0.01.
 */
export class ExactSum {
  private units = 0n;
  private places = 0;

  /** Adds a finite number, or another sum. */
  add(value: number | ExactSum): this {
    let units: bigint;
    let places: number;
    if (typeof value === 'number') {
      const [, sign = '', whole, fraction = '', exponent = '0'] = written.exec(String(value)) ?? [];
      if (whole === undefined) throw new RangeError('Only a finite number can be added.');
      // A whole number written with an exponent ("1e+21") has no places: it is that many units.
      const shift = fraction.length - Number(exponent);
      units = BigInt(`${sign}${whole}${fraction}`) * tenTo(Math.max(-shift, 0));
      places = Math.max(shift, 0);
    } else ({ units, places } = value);
    const most = Math.max(this.places, places);
    this.units = this.units * tenTo(most - this.places) + units * tenTo(most - places);
    this.places = most;
    return this;
  }

  /**
   * The sum to two decimals, a half rounded away from zero (0.005 is 0.01, -0.015 is -0.02), as
   * the nearest number: rounded as a decimal first, so the number's own rounding can't move it.
   * Zero is never negative; a sum past what a number holds is `Infinity` or `-Infinity`.
   */
  rounded(): number {
    const size = this.units < 0n ? -this.units : this.units;
    const cent = tenTo(Math.max(this.places - 2, 0));
    const cents = this.places < 2 ? size * tenTo(2 - this.places) : (size + cent / 2n) / cent;
    const sign = this.units < 0n && cents > 0n ? '-' : '';
    return Number(`${sign}${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`);
  }
}

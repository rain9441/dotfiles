/**
 * Seeded random numbers, so every run of a tool draws the same art.
 * (JavaScript's Math.random can't be seeded.)
 */
export class SeededRandom {
  private state: number;

  constructor(seed: number) {
    this.state = seed >>> 0;
  }

  /** A number in [0, 1). */
  next(): number {
    // mulberry32: small, fast, and plenty random for artwork.
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** A number in [min, max). */
  between(min: number, max: number): number {
    return min + (max - min) * this.next();
  }

  /** A whole number in [min, max). */
  integer(min: number, max: number): number {
    return Math.floor(this.between(min, max));
  }

  /** True with the given probability (0..1). */
  chance(probability: number): boolean {
    return this.next() < probability;
  }

  /** One of the given items, each equally likely. */
  pick<T>(...items: T[]): T {
    return items[Math.floor(this.next() * items.length)];
  }

  /** A bell-curve number around `mean`; about 2/3 of results fall within one `spread`. */
  normal(mean: number, spread: number): number {
    // Box-Muller transform.
    const u = 1 - this.next();
    const v = this.next();
    return mean + spread * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }
}

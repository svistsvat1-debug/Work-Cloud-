// An ordered series of ticks for one pair, without duplicates.

/** Every pair ticks about twice a second (longest step measured: 0.73 s), so a longer silence means lost data. */
export const MAX_STEP_MS = 3000;

export class TickSeries {
  /** Everything before this moment may have been forgotten. */
  trimmedTo = -Infinity;

  #keepMs;
  #times = [];
  #prices = [];

  constructor({ keepMs = Infinity } = {}) {
    this.#keepMs = keepMs;
  }

  get length() { return this.#times.length; }
  get last() { return this.length ? [this.#times.at(-1), this.#prices.at(-1)] : undefined; }

  /** Adds one tick. Returns false when that moment is already known. */
  add(t, price) {
    if (this.length === 0 || t > this.#times.at(-1)) {
      this.#times.push(t);
      this.#prices.push(price);
    } else {
      // Crypto ticks sometimes arrive a few milliseconds out of order.
      const i = this.#indexFrom(t);
      if (this.#times[i] === t) return false;
      this.#times.splice(i, 0, t);
      this.#prices.splice(i, 0, price);
    }
    this.#trim();
    return true;
  }

  /** Adds a batch of [time, price] in any order. Returns how many were new. */
  merge(ticks) {
    const before = this.length;
    const all = new Map();
    let oldest = Infinity;
    for (const [t, price] of ticks) {
      all.set(t, price);
      if (t < oldest) oldest = t;
    }
    // Only the part that overlaps the batch has to be sorted again.
    const start = this.#indexFrom(oldest);
    for (let i = start; i < before; i++) all.set(this.#times[i], this.#prices[i]);
    const tail = [...all].sort((a, b) => a[0] - b[0]);
    this.#times.length = this.#prices.length = start;
    for (const [t, price] of tail) {
      this.#times.push(t);
      this.#prices.push(price);
    }
    const added = this.length - before;
    this.#trim();
    return added;
  }

  /** Ticks with from <= time < to, as [time, price]. */
  between(from = -Infinity, to = Infinity) {
    const out = [];
    for (let i = this.#indexFrom(from); i < this.length && this.#times[i] < to; i++) out.push([this.#times[i], this.#prices[i]]);
    return out;
  }

  /** Index of the first tick at or after t. */
  #indexFrom(t) {
    let low = 0, high = this.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (this.#times[mid] < t) low = mid + 1; else high = mid;
    }
    return low;
  }

  /** Forgets old ticks, in blocks so that adding stays cheap. */
  #trim() {
    const cut = this.#indexFrom(this.#times.at(-1) - this.#keepMs);
    if (cut < 1000) return;
    this.#times = this.#times.slice(cut);
    this.#prices = this.#prices.slice(cut);
    this.trimmedTo = this.#times[0];
  }
}

/** Silences longer than `maxStep` in ordered ticks, as { from, to } between the two known ticks. */
export function findGaps(ticks, maxStep = MAX_STEP_MS) {
  const gaps = [];
  for (let i = 1; i < ticks.length; i++) {
    if (ticks[i][0] - ticks[i - 1][0] > maxStep) gaps.push({ from: ticks[i - 1][0], to: ticks[i][0] });
  }
  return gaps;
}

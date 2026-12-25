import type { OneEuroFilterParams } from './types';

const TWO_PI = 2 * Math.PI;
const DEFAULT_MIN_DT = 1e-4;

function computeSmoothingAlpha(cutoffHz: number, dtSec: number): number {
  const safeCutoff = Math.max(1e-4, cutoffHz);
  const tau = 1.0 / (TWO_PI * safeCutoff);
  return 1.0 / (1.0 + tau / dtSec);
}

class LowPassFilter {
  private initialized = false;
  private prevValue = 0;

  filter(value: number, alpha: number): number {
    if (!this.initialized) {
      this.initialized = true;
      this.prevValue = value;
      return value;
    }
    const clampedAlpha = Math.min(1, Math.max(0, alpha));
    const filtered = clampedAlpha * value + (1 - clampedAlpha) * this.prevValue;
    this.prevValue = filtered;
    return filtered;
  }

  get lastValue(): number {
    return this.prevValue;
  }

  get hasValue(): boolean {
    return this.initialized;
  }

  reset(): void {
    this.initialized = false;
    this.prevValue = 0;
  }
}

/**
 * Adaptive 1€ (One-Euro) velocity-based low-pass filter.
 * Suppresses high-frequency tracking jitter at rest while preserving crisp responsiveness
 * during fast head turns, blinks, and speech articulation.
 */
export class OneEuroFilter {
  private minCutoff: number;
  private beta: number;
  private dCutoff: number;
  private readonly xFilter = new LowPassFilter();
  private readonly dxFilter = new LowPassFilter();
  private lastTimestampSec: number | null = null;

  constructor(params: Partial<OneEuroFilterParams> = {}) {
    this.minCutoff = Math.max(0.01, params.minCutoff ?? 1.2);
    this.beta = Math.max(0, params.beta ?? 0.35);
    this.dCutoff = Math.max(0.01, params.dCutoff ?? 1.0);
  }

  setParams(params: Partial<OneEuroFilterParams>): void {
    if (params.minCutoff !== undefined && Number.isFinite(params.minCutoff)) {
      this.minCutoff = Math.max(0.01, params.minCutoff);
    }
    if (params.beta !== undefined && Number.isFinite(params.beta)) {
      this.beta = Math.max(0, params.beta);
    }
    if (params.dCutoff !== undefined && Number.isFinite(params.dCutoff)) {
      this.dCutoff = Math.max(0.01, params.dCutoff);
    }
  }

  getParams(): OneEuroFilterParams {
    return {
      minCutoff: this.minCutoff,
      beta: this.beta,
      dCutoff: this.dCutoff,
    };
  }

  /**
   * Filter a scalar value at a given monotonic timestamp (in seconds).
   */
  filter(value: number, timestampSec: number): number {
    if (!Number.isFinite(value)) {
      return this.xFilter.hasValue ? this.xFilter.lastValue : 0;
    }

    if (this.lastTimestampSec === null || !this.xFilter.hasValue) {
      this.lastTimestampSec = Number.isFinite(timestampSec) ? timestampSec : 0;
      this.dxFilter.filter(0, 1);
      return this.xFilter.filter(value, 1);
    }

    const rawDt = Number.isFinite(timestampSec)
      ? timestampSec - this.lastTimestampSec
      : 0;

    if (rawDt <= 0) {
      // Non-increasing timestamp guard: return last filtered value safely.
      return this.xFilter.lastValue;
    }

    const dt = Math.max(DEFAULT_MIN_DT, rawDt);
    this.lastTimestampSec = timestampSec;

    const derivative = (value - this.xFilter.lastValue) / dt;
    const edValue = this.dxFilter.filter(
      derivative,
      computeSmoothingAlpha(this.dCutoff, dt),
    );
    const adaptiveCutoff = this.minCutoff + this.beta * Math.abs(edValue);
    return this.xFilter.filter(
      value,
      computeSmoothingAlpha(adaptiveCutoff, dt),
    );
  }

  reset(): void {
    this.xFilter.reset();
    this.dxFilter.reset();
    this.lastTimestampSec = null;
  }
}

/**
 * Manages a keyed dictionary of OneEuroFilter instances sharing unified tuning parameters.
 */
export class OneEuroFilterMap<K extends string = string> {
  private readonly filters = new Map<K, OneEuroFilter>();
  private params: OneEuroFilterParams;

  constructor(params: Partial<OneEuroFilterParams> = {}) {
    this.params = {
      minCutoff: Math.max(0.01, params.minCutoff ?? 1.2),
      beta: Math.max(0, params.beta ?? 0.35),
      dCutoff: Math.max(0.01, params.dCutoff ?? 1.0),
    };
  }

  setParams(params: Partial<OneEuroFilterParams>): void {
    this.params = {
      minCutoff:
        params.minCutoff !== undefined && Number.isFinite(params.minCutoff)
          ? Math.max(0.01, params.minCutoff)
          : this.params.minCutoff,
      beta:
        params.beta !== undefined && Number.isFinite(params.beta)
          ? Math.max(0, params.beta)
          : this.params.beta,
      dCutoff:
        params.dCutoff !== undefined && Number.isFinite(params.dCutoff)
          ? Math.max(0.01, params.dCutoff)
          : this.params.dCutoff,
    };
    for (const filter of this.filters.values()) {
      filter.setParams(this.params);
    }
  }

  getParams(): OneEuroFilterParams {
    return { ...this.params };
  }

  filter(key: K, value: number, timestampSec: number): number {
    let channel = this.filters.get(key);
    if (!channel) {
      channel = new OneEuroFilter(this.params);
      this.filters.set(key, channel);
    }
    return channel.filter(value, timestampSec);
  }

  filterRecord<T extends Record<K, number>>(
    record: T,
    timestampSec: number,
  ): T {
    const out = { ...record };
    for (const key of Object.keys(record) as K[]) {
      out[key] = this.filter(key, record[key], timestampSec) as T[K];
    }
    return out;
  }

  reset(key?: K): void {
    if (key !== undefined) {
      this.filters.get(key)?.reset();
      return;
    }
    for (const filter of this.filters.values()) {
      filter.reset();
    }
  }

  clear(): void {
    this.filters.clear();
  }
}

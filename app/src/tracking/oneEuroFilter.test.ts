import { describe, expect, it } from 'vitest';
import {
  OneEuroFilter,
  OneEuroFilterMap,
  Rig25DPoseFilter,
} from './oneEuroFilter';
import { createNeutralRig25DPose } from './types';

describe('OneEuroFilter', () => {
  it('converges toward a constant target value cleanly', () => {
    const filter = new OneEuroFilter({ minCutoff: 1.5, beta: 0.2, dCutoff: 1.0 });
    expect(filter.filter(0, 0)).toBe(0);

    let last = 0;
    for (let i = 1; i <= 120; i++) {
      last = filter.filter(1.0, i / 60);
    }
    expect(last).toBeGreaterThan(0.99);
    expect(last).toBeLessThanOrEqual(1.0001);
  });

  it('suppresses high-frequency jitter around a steady signal', () => {
    const filter = new OneEuroFilter({ minCutoff: 0.8, beta: 0.05, dCutoff: 1.0 });
    const rawValues: number[] = [];
    const filteredValues: number[] = [];

    for (let i = 0; i < 180; i++) {
      const t = i / 60;
      const noise = (i % 2 === 0 ? 1 : -1) * 0.08 + Math.sin(i * 1.9) * 0.04;
      const raw = 0.5 + noise;
      rawValues.push(raw);
      filteredValues.push(filter.filter(raw, t));
    }

    // Measure variance after warm-up (frames 30..179)
    const variance = (arr: number[]): number => {
      const slice = arr.slice(30);
      const mean = slice.reduce((a, b) => a + b, 0) / slice.length;
      return slice.reduce((acc, v) => acc + (v - mean) ** 2, 0) / slice.length;
    };

    const rawVar = variance(rawValues);
    const filteredVar = variance(filteredValues);
    expect(filteredVar).toBeLessThan(rawVar * 0.2);
  });

  it('responds faster to rapid step movements with higher beta', () => {
    const slowFilter = new OneEuroFilter({ minCutoff: 0.6, beta: 0.0, dCutoff: 1.0 });
    const responsiveFilter = new OneEuroFilter({ minCutoff: 0.6, beta: 2.5, dCutoff: 1.0 });

    // Settle at 0
    for (let i = 0; i < 10; i++) {
      const t = i / 60;
      slowFilter.filter(0, t);
      responsiveFilter.filter(0, t);
    }

    // Fast ramp from 0 to 1 over 10 frames
    let slowOut = 0;
    let fastOut = 0;
    for (let i = 10; i < 20; i++) {
      const t = i / 60;
      const target = (i - 9) / 10;
      slowOut = slowFilter.filter(target, t);
      fastOut = responsiveFilter.filter(target, t);
    }

    expect(fastOut).toBeGreaterThan(slowOut + 0.15);
  });

  it('resets internal state cleanly and accepts fresh initial samples', () => {
    const filter = new OneEuroFilter({ minCutoff: 1.0, beta: 0.1 });
    filter.filter(0.8, 1.0);
    filter.filter(0.9, 1.016);

    filter.reset();
    // First value after reset must pass straight through regardless of prior value
    expect(filter.filter(-0.4, 0.0)).toBeCloseTo(-0.4, 6);
  });

  it('guards against zero, negative, or non-finite timestamps and NaN values', () => {
    const filter = new OneEuroFilter({ minCutoff: 1.2, beta: 0.3 });
    expect(filter.filter(0.5, 1.0)).toBe(0.5);
    // Same timestamp (dt === 0) must return previous value without NaN
    expect(filter.filter(1.0, 1.0)).toBe(0.5);
    // Backward timestamp (dt < 0) must return previous value safely
    expect(filter.filter(1.0, 0.5)).toBe(0.5);
    // NaN sample value must not poison filter state
    expect(filter.filter(Number.NaN, 1.02)).toBe(0.5);
    // Subsequent valid timestamp continues working
    const next = filter.filter(0.8, 1.05);
    expect(Number.isFinite(next)).toBe(true);
    expect(next).toBeGreaterThan(0.5);
  });

  it('filters multi-channel records via OneEuroFilterMap', () => {
    const map = new OneEuroFilterMap<'pitch' | 'yaw'>({ minCutoff: 1.0, beta: 0.2 });
    const first = map.filterRecord({ pitch: 0.1, yaw: -0.2 }, 0);
    expect(first).toEqual({ pitch: 0.1, yaw: -0.2 });

    const second = map.filterRecord({ pitch: 0.5, yaw: 0.4 }, 1 / 60);
    expect(second.pitch).toBeGreaterThan(0.1);
    expect(second.pitch).toBeLessThan(0.5);
    expect(second.yaw).toBeGreaterThan(-0.2);
    expect(second.yaw).toBeLessThan(0.4);

    map.setParams({ minCutoff: 2.0, beta: 0.6 });
    expect(map.getParams().minCutoff).toBe(2.0);
    expect(map.getParams().beta).toBe(0.6);

    map.reset();
    expect(map.filter('pitch', -0.7, 0)).toBe(-0.7);
  });

  it('smooths Rig25DPose numeric channels while preserving discrete vowel and expression', () => {
    const poseFilter = new Rig25DPoseFilter({ minCutoff: 1.0, beta: 0.25 });
    const start = createNeutralRig25DPose();
    const first = poseFilter.filter(start, 0);
    expect(first.yaw).toBe(0);

    const next = poseFilter.filter(
      {
        ...start,
        yaw: 25,
        blinkLeft: 1,
        eyeX: 0.8,
        mouthOpen: 0.9,
        vowel: 'a',
        expression: 'surprised',
      },
      1 / 60,
    );
    expect(next.yaw).toBeGreaterThan(0);
    expect(next.yaw).toBeLessThan(25);
    expect(next.blinkLeft).toBeGreaterThan(0);
    expect(next.blinkLeft).toBeLessThan(1);
    expect(next.vowel).toBe('a');
    expect(next.expression).toBe('surprised');
  });
});

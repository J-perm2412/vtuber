import { describe, expect, it } from 'vitest';
import {
  DemoTrackingDriver,
  sampleNaturalBlink,
  sampleOrganicBreathing,
} from './demoDriver';

describe('DemoTrackingDriver (Live2D VTuber Demo Life)', () => {
  it('is purely deterministic for any given elapsedSec', () => {
    const driver = new DemoTrackingDriver({ talkingEnabled: true });
    const a = driver.sampleRig25DPose(4.25, 'gentle_smile');
    const b = driver.sampleRig25DPose(4.25, 'gentle_smile');
    expect(a).toEqual(b);
  });

  it('produces asymmetric ~3.8s organic breathing in [0, 1]', () => {
    const trough = sampleOrganicBreathing(0);
    const peak = sampleOrganicBreathing(3.8 * 0.36);
    const midExhale = sampleOrganicBreathing(3.8 * 0.68);
    const rest = sampleOrganicBreathing(3.8 * 0.95);

    expect(trough).toBeCloseTo(0, 4);
    expect(peak).toBeCloseTo(1, 3);
    expect(midExhale).toBeGreaterThan(0.1);
    expect(midExhale).toBeLessThan(0.8);
    expect(rest).toBe(0);
  });

  it('keeps head yaw/pitch/roll strictly within safe natural 2.5D ranges', () => {
    const driver = new DemoTrackingDriver({ talkingEnabled: true });
    for (let t = 0; t <= 30; t += 0.1) {
      const pose = driver.sampleRig25DPose(t, 'calm');
      expect(Math.abs(pose.yaw)).toBeLessThanOrEqual(12.001);
      expect(Math.abs(pose.pitch)).toBeLessThanOrEqual(7.001);
      expect(Math.abs(pose.roll)).toBeLessThanOrEqual(6.001);
      expect(pose.breathing).toBeGreaterThanOrEqual(0);
      expect(pose.breathing).toBeLessThanOrEqual(1);
    }
  });

  it('produces irregular fast-close / soft-open blinks with valid [0, 1] weights', () => {
    let maxBlink = 0;
    let blinkCount = 0;
    let inBlink = false;

    for (let t = 0; t <= 25; t += 0.01) {
      const b = sampleNaturalBlink(t);
      expect(b).toBeGreaterThanOrEqual(0);
      expect(b).toBeLessThanOrEqual(1);
      if (b > maxBlink) maxBlink = b;
      if (!inBlink && b > 0.7) {
        inBlink = true;
        blinkCount += 1;
      } else if (inBlink && b < 0.05) {
        inBlink = false;
      }
    }

    expect(maxBlink).toBeGreaterThan(0.95);
    expect(blinkCount).toBeGreaterThanOrEqual(4);
    expect(blinkCount).toBeLessThanOrEqual(10);
  });

  it('produces varied conversational vowels with pauses when talking is enabled, and stays closed when disabled', () => {
    const talking = new DemoTrackingDriver({ talkingEnabled: true });
    const silent = new DemoTrackingDriver({ talkingEnabled: false });

    const vowels = new Set<string>();
    let pausedFrames = 0;
    let activeFrames = 0;

    for (let t = 0; t <= 18; t += 0.06) {
      const p = talking.sampleRig25DPose(t, 'calm');
      vowels.add(p.vowel);
      if (p.mouthOpen < 0.02) pausedFrames += 1;
      if (p.mouthOpen > 0.25) activeFrames += 1;

      const s = silent.sampleRig25DPose(t, 'calm');
      expect(s.mouthOpen).toBe(0);
      expect(s.vowel).toBe('neutral');
    }

    expect(pausedFrames).toBeGreaterThan(20);
    expect(activeFrames).toBeGreaterThan(20);
    // Must hit at least 4 distinct vowel shapes plus neutral
    expect(vowels.size).toBeGreaterThanOrEqual(5);
  });
});

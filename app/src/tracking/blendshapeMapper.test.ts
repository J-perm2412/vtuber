import { describe, expect, it } from 'vitest';
import {
  dampExpressionWeights,
  mapARKitToVRM,
  mergeExpressionWithEmotion,
  resolveVrmExpressionEntries,
} from './blendshapeMapper';
import { createNeutralExpressionWeights } from './types';

describe('blendshapeMapper', () => {
  it('maps ARKit eye blink and directional gaze with clamping in [0, 1]', () => {
    const mapped = mapARKitToVRM([
      { categoryName: 'eyeBlinkLeft', score: 0.95 },
      { categoryName: 'eyeBlinkRight', score: 0.25 },
      { categoryName: 'eyeLookUpLeft', score: 0.8 },
      { categoryName: 'eyeLookUpRight', score: 0.6 },
      { categoryName: 'eyeLookOutLeft', score: 0.9 },
      { categoryName: 'eyeLookInRight', score: 0.7 },
      { categoryName: 'eyeLookDownLeft', score: 1.5 }, // out-of-range test
    ]);

    expect(mapped.blinkLeft).toBeGreaterThan(0.95);
    expect(mapped.blinkLeft).toBeLessThanOrEqual(1);
    expect(mapped.blinkRight).toBeGreaterThan(0.2);
    expect(mapped.blinkRight).toBeLessThan(0.5);
    expect(mapped.lookUp).toBeCloseTo(0.7, 4);
    expect(mapped.lookLeft).toBeCloseTo(0.8, 4);
    expect(mapped.lookDown).toBeLessThanOrEqual(1);
  });

  it('maps jawOpen, mouthFunnel, mouthPucker, and mouthStretch to distinct VRM vowels', () => {
    const openAa = mapARKitToVRM({ jawOpen: 0.85 });
    expect(openAa.aa).toBeGreaterThan(0.8);
    expect(openAa.ou).toBe(0);

    const roundedOu = mapARKitToVRM({ mouthPucker: 0.9, mouthFunnel: 0.4 });
    expect(roundedOu.ou).toBeGreaterThan(0.7);
    expect(roundedOu.ee).toBe(0);

    const roundedOh = mapARKitToVRM({ jawOpen: 0.5, mouthFunnel: 0.85 });
    expect(roundedOh.oh).toBeGreaterThan(0.65);

    const stretchedEe = mapARKitToVRM({
      mouthStretchLeft: 0.85,
      mouthStretchRight: 0.85,
      jawOpen: 0.2,
    });
    expect(stretchedEe.ee).toBeGreaterThan(0.55);
  });

  it('merges manual hotkey emotion overlays cleanly and damps smoothly', () => {
    const base = createNeutralExpressionWeights();
    base.aa = 0.5;
    base.blinkLeft = 0.1;

    const gentleSmile = mergeExpressionWithEmotion(base, 'gentleSmile', 1);
    expect(gentleSmile.happy).toBeGreaterThan(0.5);
    expect(gentleSmile.blush).toBeGreaterThan(0.2);
    expect(gentleSmile.aa).toBe(0.5); // lip-sync preserved

    const melancholic = mergeExpressionWithEmotion(base, 'melancholic', 1);
    expect(melancholic.sad).toBeGreaterThan(0.6);

    const softBlush = mergeExpressionWithEmotion(base, 'softBlush', 1);
    expect(softBlush.blush).toBeGreaterThan(0.85);

    const surprised = mergeExpressionWithEmotion(base, 'surprised', 1);
    expect(surprised.surprised).toBeGreaterThan(0.8);

    const closedEyes = mergeExpressionWithEmotion(base, 'closedEyes', 1);
    expect(closedEyes.blinkLeft).toBe(1);
    expect(closedEyes.blinkRight).toBe(1);

    const damped = dampExpressionWeights(base, closedEyes, 0.05, 14);
    expect(damped.blinkLeft).toBeGreaterThan(base.blinkLeft);
    expect(damped.blinkLeft).toBeLessThan(1);
  });

  it('resolves both VRM 1.0 and VRM 0.x expression names seamlessly', () => {
    const weights = createNeutralExpressionWeights();
    weights.aa = 0.7;
    weights.ih = 0.3;
    weights.ou = 0.2;
    weights.ee = 0.1;
    weights.oh = 0.4;
    weights.blinkLeft = 0.8;
    weights.blinkRight = 0.9;
    weights.happy = 0.6;
    weights.sad = 0.2;
    weights.relaxed = 0.5;

    const vrm1Entries = Object.fromEntries(resolveVrmExpressionEntries(weights, '1'));
    expect(vrm1Entries.aa).toBeCloseTo(0.7, 5);
    expect(vrm1Entries.blinkLeft).toBeCloseTo(0.8, 5);
    expect(vrm1Entries.happy).toBeCloseTo(0.6, 5);
    expect(vrm1Entries.sad).toBeCloseTo(0.2, 5);
    expect(vrm1Entries.relaxed).toBeCloseTo(0.5, 5);

    const vrm0Entries = Object.fromEntries(resolveVrmExpressionEntries(weights, '0'));
    expect(vrm0Entries.a).toBeCloseTo(0.7, 5);
    expect(vrm0Entries.i).toBeCloseTo(0.3, 5);
    expect(vrm0Entries.u).toBeCloseTo(0.2, 5);
    expect(vrm0Entries.e).toBeCloseTo(0.1, 5);
    expect(vrm0Entries.o).toBeCloseTo(0.4, 5);
    expect(vrm0Entries.blink_l).toBeCloseTo(0.8, 5);
    expect(vrm0Entries.blink_r).toBeCloseTo(0.9, 5);
    expect(vrm0Entries.joy).toBeCloseTo(0.6, 5);
    expect(vrm0Entries.sorrow).toBeCloseTo(0.2, 5);
    expect(vrm0Entries.fun).toBeCloseTo(0.5, 5);

    // Case-insensitive matching against an actual model's available expression names
    const customModelNames = ['A', 'Blink_L', 'Blink_R', 'Joy', 'Sorrow', 'Blush'];
    weights.blush = 0.88;
    const matched = Object.fromEntries(
      resolveVrmExpressionEntries(weights, '0', customModelNames),
    );
    expect(matched.A).toBeCloseTo(0.7, 5);
    expect(matched.Blink_L).toBeCloseTo(0.8, 5);
    expect(matched.Joy).toBeCloseTo(0.6, 5);
    expect(matched.Blush).toBeCloseTo(0.88, 5);
  });
});

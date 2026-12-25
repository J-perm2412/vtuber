import { describe, expect, it } from 'vitest';
import {
  classifyVowelShape,
  dampExpressionWeights,
  dampRig25DPose,
  headRotationToRig25DDegrees,
  mapARKitToRig25DPose,
  mapARKitToVRM,
  mergeExpressionWithEmotion,
  resolveVrmExpressionEntries,
  trackingFrameToRig25DPose,
} from './blendshapeMapper';
import { DemoTrackingDriver } from './demoDriver';
import {
  createNeutralExpressionWeights,
  createNeutralRig25DPose,
} from './types';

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

  it('classifies ARKit blendshapes into 2.5D Rig25DPose vowels (a/i/u/e/o/neutral)', () => {
    const neutralPose = mapARKitToRig25DPose({});
    expect(neutralPose.vowel).toBe('neutral');
    expect(neutralPose.mouthOpen).toBe(0);

    const poseA = mapARKitToRig25DPose({ jawOpen: 0.85 });
    expect(poseA.vowel).toBe('a');
    expect(poseA.mouthOpen).toBeGreaterThan(0.8);

    const poseI = mapARKitToRig25DPose({
      mouthUpperUpLeft: 0.9,
      mouthUpperUpRight: 0.9,
      mouthShrugUpper: 0.85,
      jawOpen: 0.15,
    });
    expect(poseI.vowel).toBe('i');
    expect(poseI.mouthOpen).toBeGreaterThan(0.5);

    const poseU = mapARKitToRig25DPose({ mouthPucker: 0.92, mouthFunnel: 0.2 });
    expect(poseU.vowel).toBe('u');
    expect(poseU.mouthOpen).toBeGreaterThan(0.7);

    const poseE = mapARKitToRig25DPose({
      mouthStretchLeft: 0.9,
      mouthStretchRight: 0.9,
      mouthSmileLeft: 0.5,
      mouthSmileRight: 0.5,
      jawOpen: 0.2,
    });
    expect(poseE.vowel).toBe('e');
    expect(poseE.mouthOpen).toBeGreaterThan(0.7);

    const poseO = mapARKitToRig25DPose({ jawOpen: 0.45, mouthFunnel: 0.95 });
    expect(poseO.vowel).toBe('o');
    expect(poseO.mouthOpen).toBeGreaterThan(0.65);

    const quiet = classifyVowelShape({ aa: 0.02, ih: 0.01, ou: 0.03, ee: 0.02, oh: 0.01 });
    expect(quiet).toEqual({ mouthOpen: 0, vowel: 'neutral' });
  });

  it('maps eyeX/eyeY gaze, browLift, head rotation degrees, and expressions into Rig25DPose', () => {
    // Looking right + up
    const gazeRightUp = mapARKitToRig25DPose(
      [
        { categoryName: 'eyeLookInLeft', score: 0.8 },
        { categoryName: 'eyeLookOutRight', score: 0.6 },
        { categoryName: 'eyeLookUpLeft', score: 0.5 },
        { categoryName: 'eyeLookUpRight', score: 0.5 },
        { categoryName: 'browInnerUp', score: 0.8 },
        { categoryName: 'eyeWideLeft', score: 0.85 },
        { categoryName: 'eyeWideRight', score: 0.85 },
      ],
      {
        // In HeadRotation radians: negative yaw = turn right, negative pitch = look up, negative roll = clockwise
        headRotation: {
          yaw: -(20 * Math.PI) / 180,
          pitch: -(12 * Math.PI) / 180,
          roll: -(8 * Math.PI) / 180,
        },
        breathing: 0.6,
      },
    );

    expect(gazeRightUp.eyeX).toBeCloseTo(0.7, 4);
    expect(gazeRightUp.eyeY).toBeCloseTo(0.5, 4);
    expect(gazeRightUp.yaw).toBeCloseTo(20, 3);
    expect(gazeRightUp.pitch).toBeCloseTo(12, 3);
    expect(gazeRightUp.roll).toBeCloseTo(8, 3);
    expect(gazeRightUp.browLift).toBeGreaterThan(0.4);
    expect(gazeRightUp.expression).toBe('surprised');
    expect(gazeRightUp.breathing).toBeCloseTo(0.6, 5);

    // Looking left + down + furrowed brow + manual expression override
    const gazeLeftDown = mapARKitToRig25DPose(
      {
        eyeLookOutLeft: 0.7,
        eyeLookInRight: 0.9,
        eyeLookDownLeft: 0.6,
        eyeLookDownRight: 0.4,
        browDownLeft: 0.8,
        browDownRight: 0.8,
      },
      {
        overrideExpression: 'blush',
      },
    );

    expect(gazeLeftDown.eyeX).toBeCloseTo(-0.8, 4);
    expect(gazeLeftDown.eyeY).toBeCloseTo(-0.5, 4);
    expect(gazeLeftDown.browLift).toBeLessThan(-0.5);
    expect(gazeLeftDown.expression).toBe('blush');

    // Extreme head rotation clamping
    const clamped = headRotationToRig25DDegrees({
      yaw: 2.0,
      pitch: -2.0,
      roll: 2.0,
    });
    expect(clamped.yaw).toBe(-35);
    expect(clamped.pitch).toBe(25);
    expect(clamped.roll).toBe(-25);
  });

  it('converts DemoTrackingDriver frames to bounded Rig25DPose and damps smoothly', () => {
    const driver = new DemoTrackingDriver({ talkingEnabled: true });
    const frame = driver.sample(1.6);
    const pose = trackingFrameToRig25DPose(frame, { overrideExpression: 'gentle_smile' });

    expect(Math.abs(pose.yaw)).toBeLessThanOrEqual(35);
    expect(Math.abs(pose.pitch)).toBeLessThanOrEqual(25);
    expect(Math.abs(pose.roll)).toBeLessThanOrEqual(25);
    expect(pose.expression).toBe('gentle_smile');
    expect(['neutral', 'a', 'i', 'u', 'e', 'o']).toContain(pose.vowel);
    expect(pose.breathing).toBeGreaterThanOrEqual(0);
    expect(pose.breathing).toBeLessThanOrEqual(1);

    const start = createNeutralRig25DPose();
    const target: typeof start = {
      ...start,
      yaw: 24,
      pitch: 12,
      mouthOpen: 0.8,
      vowel: 'a',
      expression: 'surprised',
    };
    const mid = dampRig25DPose(start, target, 0.05, 16);
    expect(mid.yaw).toBeGreaterThan(0);
    expect(mid.yaw).toBeLessThan(24);
    expect(mid.vowel).toBe('a');
    expect(mid.expression).toBe('surprised');
  });
});

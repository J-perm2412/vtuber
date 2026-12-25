import { trackingFrameToRig25DPose } from './blendshapeMapper';
import { clamp, computeIdleBreathing } from './headRotation';
import {
  createNeutralExpressionWeights,
  type ExpressionPreset,
  type Rig25DPose,
  type TrackingFrame,
} from './types';

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Deterministic hash in [0, 1) for pseudo-random blink & saccade timing without frame jitter.
 */
function deterministicHash(seed: number): number {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

export interface DemoDriverOptions {
  /** Enable natural conversational vowel lip-sync phrases */
  talkingEnabled: boolean;
}

/**
 * Simulation / Demo Driver Mode (No Webcam).
 * Produces deterministic, organic head movement, eye saccades, natural blinking
 * (including occasional double-blinks), smooth breathing, and vowel-rich talking lip-sync
 * waves so the 2.5D PixiJS Rig + Hair Physics + VFX + OBS pipeline can be previewed
 * smoothly without any camera or microphone hardware.
 */
export class DemoTrackingDriver {
  private talkingEnabled = true;

  constructor(options: Partial<DemoDriverOptions> = {}) {
    this.talkingEnabled = options.talkingEnabled ?? true;
  }

  setTalkingEnabled(enabled: boolean): void {
    this.talkingEnabled = enabled;
  }

  isTalkingEnabled(): boolean {
    return this.talkingEnabled;
  }

  sample(elapsedSec: number): TrackingFrame {
    const t = Number.isFinite(elapsedSec) ? Math.max(0, elapsedSec) : 0;

    // 1. Multi-frequency graceful head sway (calm, composed mature VN poise)
    const yaw =
      0.19 * Math.sin(t * 0.43 + 0.2) +
      0.08 * Math.sin(t * 0.91 + 1.4) +
      0.03 * Math.cos(t * 1.57);

    const pitch =
      0.055 * Math.sin(t * 0.58 + 0.7) +
      0.025 * Math.cos(t * 1.13 + 0.3) -
      0.018;

    const roll =
      0.075 * Math.sin(t * 0.37 + 2.1) +
      0.032 * Math.sin(t * 0.83 + 0.5);

    // 2. Organic blinking with occasional double-blinks (~3.85s average cycle)
    const blinkCycleSec = 3.85;
    const cycleIndex = Math.floor(t / blinkCycleSec);
    const cycleOffset = t - cycleIndex * blinkCycleSec;
    const jitterStart = 0.4 + deterministicHash(cycleIndex + 11) * 1.9;
    const isDoubleBlink = deterministicHash(cycleIndex + 73) > 0.74;

    const blinkPulse = (localTime: number, duration = 0.19): number => {
      if (localTime < 0 || localTime > duration) return 0;
      const half = duration * 0.42;
      if (localTime < half) {
        return smoothstep(0, half, localTime);
      }
      return 1 - smoothstep(half, duration, localTime);
    };

    let blinkAmount = blinkPulse(cycleOffset - jitterStart, 0.19);
    if (isDoubleBlink) {
      blinkAmount = Math.max(
        blinkAmount,
        blinkPulse(cycleOffset - (jitterStart + 0.27), 0.17),
      );
    }

    // 3. Organic eye saccades: fixate for ~2.4s then smoothly shift gaze
    const saccadePeriod = 2.4;
    const saccadeIndex = Math.floor(t / saccadePeriod);
    const saccadeFrac = (t - saccadeIndex * saccadePeriod) / saccadePeriod;
    const transition = smoothstep(0.0, 0.14, saccadeFrac);

    const prevX = (deterministicHash(saccadeIndex * 3 + 1) - 0.5) * 0.75;
    const nextX = (deterministicHash((saccadeIndex + 1) * 3 + 1) - 0.5) * 0.75;
    const prevY = (deterministicHash(saccadeIndex * 5 + 2) - 0.48) * 0.45;
    const nextY = (deterministicHash((saccadeIndex + 1) * 5 + 2) - 0.48) * 0.45;

    // Gentle gaze convergence counteracting head yaw slightly so she keeps eye contact
    const gazeX = clamp(
      prevX + (nextX - prevX) * transition - yaw * 0.45,
      -0.75,
      0.75,
    );
    const gazeY = clamp(
      prevY + (nextY - prevY) * transition - pitch * 0.35,
      -0.5,
      0.5,
    );

    // 4. Breathing cycle in [0, 1]
    const breathPose = computeIdleBreathing(t);
    const breathing = clamp(breathPose.shoulderLift / 0.0045, 0, 1);

    // 5. Conversational vowel lip-sync waves with realistic phrase pauses
    const expressions = createNeutralExpressionWeights();
    expressions.blinkLeft = blinkAmount;
    expressions.blinkRight = blinkAmount;
    expressions.lookLeft = Math.max(0, gazeX);
    expressions.lookRight = Math.max(0, -gazeX);
    expressions.lookUp = Math.max(0, gazeY);
    expressions.lookDown = Math.max(0, -gazeY);

    expressions.relaxed = 0.12 + 0.06 * Math.sin(t * 0.31);
    expressions.blush = 0.12;

    if (this.talkingEnabled) {
      const phraseCycle = t % 5.5;
      const phraseEnvelope =
        smoothstep(0.15, 0.5, phraseCycle) *
        (1 - smoothstep(3.25, 3.7, phraseCycle));

      const syllableGate =
        Math.max(
          0,
          0.55 +
            0.45 * Math.sin(t * 7.8) * Math.cos(t * 2.9 + 0.4) +
            0.2 * Math.sin(t * 13.2),
        ) * phraseEnvelope;

      const vowelPhase = (t * 2.35) % 5;
      const vowelWeight = (center: number): number => {
        const dist = Math.min(
          Math.abs(vowelPhase - center),
          5 - Math.abs(vowelPhase - center),
        );
        return Math.max(0, 1 - dist * 0.92);
      };

      const speechAmp = clamp(syllableGate * 0.78, 0, 0.85);
      expressions.aa = clamp(speechAmp * (0.45 + 0.65 * vowelWeight(0)), 0, 0.82);
      expressions.ih = clamp(speechAmp * 0.62 * vowelWeight(1), 0, 0.65);
      expressions.ou = clamp(speechAmp * 0.68 * vowelWeight(2), 0, 0.68);
      expressions.ee = clamp(speechAmp * 0.58 * vowelWeight(3), 0, 0.62);
      expressions.oh = clamp(speechAmp * 0.72 * vowelWeight(4), 0, 0.74);

      const talkNod = speechAmp * 0.03 * Math.sin(t * 3.1);
      return {
        timestampSec: t,
        headRotation: {
          pitch: pitch + talkNod,
          yaw,
          roll,
        },
        expressions,
        browLift: 0.06 * Math.sin(t * 0.72) + speechAmp * 0.08,
        breathing,
        hasSignal: true,
      };
    }

    return {
      timestampSec: t,
      headRotation: { pitch, yaw, roll },
      expressions,
      browLift: 0.04 * Math.sin(t * 0.52),
      breathing,
      hasSignal: true,
    };
  }

  /**
   * Samples directly into a canonical 2.5D Rig25DPose for PixiJS Rig25DStage.
   */
  sampleRig25DPose(
    elapsedSec: number,
    expression: ExpressionPreset = 'calm',
  ): Rig25DPose {
    const frame = this.sample(elapsedSec);
    return trackingFrameToRig25DPose(frame, {
      overrideExpression: expression,
      breathing: frame.breathing,
      browLift: frame.browLift,
    });
  }
}

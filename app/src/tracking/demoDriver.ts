import { trackingFrameToRig25DPose } from './blendshapeMapper';
import { clamp } from './headRotation';
import {
  createNeutralExpressionWeights,
  type ExpressionPreset,
  type Rig25DPose,
  type TrackingFrame,
} from './types';

const DEG_TO_RAD = Math.PI / 180;

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Deterministic hash in [0, 1) for pseudo-random blink, saccade, and phrase timing
 * without frame-to-frame jitter.
 */
function deterministicHash(seed: number): number {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

/**
 * Asymmetric organic breathing cycle (~3.8s):
 * smooth inhale -> gentle top hold -> relaxed longer exhale -> calm trough.
 * Returns normalized breath value in [0, 1].
 */
export function sampleOrganicBreathing(elapsedSec: number): number {
  const period = 3.8;
  const phase = (((elapsedSec % period) + period) % period) / period;

  if (phase < 0.36) {
    // Smooth inhale (0 -> 1)
    const u = phase / 0.36;
    return 0.5 - 0.5 * Math.cos(Math.PI * smoothstep(0, 1, u));
  }
  if (phase < 0.48) {
    // Gentle poised hold near peak
    const u = (phase - 0.36) / 0.12;
    return 1 - 0.05 * smoothstep(0, 1, u);
  }
  if (phase < 0.9) {
    // Relaxed, longer exhale (0.95 -> 0)
    const u = (phase - 0.48) / 0.42;
    const easeOut = 1 - Math.pow(1 - u, 1.55);
    return 0.95 * (1 - easeOut);
  }
  // Calm resting pause before next inhale
  return 0;
}

/**
 * Realistic fast-close / soft-open blink pulse in [0, 1].
 * Eyelids snap shut rapidly (~55ms), hold briefly (~25ms), then open softly (~130ms).
 */
function evaluateBlinkPulse(localTime: number, duration = 0.21): number {
  if (localTime < 0 || localTime > duration) return 0;
  const closeEnd = duration * 0.26;
  const holdEnd = duration * 0.38;

  if (localTime < closeEnd) {
    const u = localTime / closeEnd;
    // Fast-close ease-out curve (snaps shut quickly)
    return 1 - Math.pow(1 - u, 2.2);
  }
  if (localTime < holdEnd) {
    return 1;
  }
  const u = (localTime - holdEnd) / (duration - holdEnd);
  // Soft-open curve (languid, natural eyelid lift)
  return Math.pow(1 - smoothstep(0, 1, u), 1.35);
}

/**
 * Irregular natural blinking with intervals strictly in [3.0s, 5.2s]
 * plus occasional quick double-blinks (~22% of cycles).
 */
export function sampleNaturalBlink(elapsedSec: number): number {
  const bucketSec = 4.1;
  const baseBucket = Math.floor(elapsedSec / bucketSec);
  let blink = 0;

  for (let offset = -1; offset <= 1; offset += 1) {
    const k = baseBucket + offset;
    if (k < 0) continue;

    // Jitter in [0, 1.1] guarantees consecutive blink intervals in [3.0s, 5.2s]
    const jitter = deterministicHash(k * 17 + 11) * 1.1;
    const startSec = k * bucketSec + 0.5 + jitter;
    const local = elapsedSec - startSec;

    blink = Math.max(blink, evaluateBlinkPulse(local, 0.21));

    // Occasional quick double-blink
    const isDoubleBlink = deterministicHash(k * 31 + 73) > 0.78;
    if (isDoubleBlink) {
      blink = Math.max(blink, evaluateBlinkPulse(local - 0.26, 0.18));
    }
  }

  return clamp(blink, 0, 1);
}

/**
 * Samples the underlying smooth attention target in normalized [-1, 1] coordinates
 * (+x = viewer right, +y = up). Eyes lead this target immediately while the head
 * follows ~150ms later for authentic Live2D eye-lead-head anticipation.
 */
function sampleAttentionTarget(timeSec: number): { x: number; y: number } {
  const t = Math.max(0, timeSec);
  const dwellSec = 2.75;
  const idx = Math.floor(t / dwellSec);
  const frac = (t - idx * dwellSec) / dwellSec;

  const targetForIndex = (i: number): { x: number; y: number } => {
    // Frequently return near center to maintain attentive viewer eye contact
    const centerBias = deterministicHash(i * 19 + 5);
    if (centerBias < 0.42) {
      return {
        x: (deterministicHash(i * 7 + 1) - 0.5) * 0.22,
        y: (deterministicHash(i * 11 + 3) - 0.46) * 0.16,
      };
    }
    return {
      x: (deterministicHash(i * 7 + 1) - 0.5) * 1.15,
      y: (deterministicHash(i * 11 + 3) - 0.48) * 0.72,
    };
  };

  const prev = targetForIndex(Math.max(0, idx - 1));
  const curr = targetForIndex(idx);
  const blend = smoothstep(0.0, 0.22, frac);

  const driftX =
    0.26 * Math.sin(t * 0.37 + 0.4) +
    0.11 * Math.sin(t * 0.79 + 1.9);
  const driftY =
    0.16 * Math.sin(t * 0.49 + 0.8) +
    0.07 * Math.cos(t * 1.07 + 0.2);

  return {
    x: clamp(prev.x + (curr.x - prev.x) * blend + driftX, -1, 1),
    y: clamp(prev.y + (curr.y - prev.y) * blend + driftY, -1, 1),
  };
}

/**
 * Subtle high-speed ocular micro-saccades for lifelike eye presence.
 */
function sampleMicroSaccade(timeSec: number): { x: number; y: number } {
  const period = 1.05;
  const idx = Math.floor(timeSec / period);
  const frac = (timeSec - idx * period) / period;
  const snap = smoothstep(0.0, 0.06, frac);

  const prevX = (deterministicHash(idx * 23 + 9) - 0.5) * 0.14;
  const nextX = (deterministicHash((idx + 1) * 23 + 9) - 0.5) * 0.14;
  const prevY = (deterministicHash(idx * 29 + 13) - 0.5) * 0.09;
  const nextY = (deterministicHash((idx + 1) * 29 + 13) - 0.5) * 0.09;

  return {
    x: prevX + (nextX - prevX) * snap,
    y: prevY + (nextY - prevY) * snap,
  };
}

export interface DemoDriverOptions {
  /** Enable natural conversational vowel lip-sync phrases */
  talkingEnabled: boolean;
}

/**
 * Simulation / Demo Driver Mode (No Webcam).
 * Produces deterministic, authentic Live2D VTuber behavioral dynamics:
 * - Asymmetric organic breathing (~3.8s cycle) with subtle head micro-nod
 * - Natural eye-lead-head anticipation (~150ms eye lead) + ocular micro-saccades
 * - Fast-close / soft-open irregular blinking (~3.0–5.2s) + occasional double-blinks
 * - Graceful head & body sway within safe 2.5D bounds (yaw ±12°, pitch ±7°, roll ±6°)
 * - Expressive conversational lip-sync bursts with brief pauses and varied A/I/U/E/O vowels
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

    // 1. Asymmetric organic breathing (~3.8s cycle) in [0, 1]
    const breathing = sampleOrganicBreathing(t);

    // 2. Eye-lead-head anticipation (~150ms): eyes sample target at t, head follows at t - 0.15s
    const EYE_LEAD_SEC = 0.15;
    const eyeTarget = sampleAttentionTarget(t);
    const headTarget = sampleAttentionTarget(Math.max(0, t - EYE_LEAD_SEC));
    const micro = sampleMicroSaccade(t);

    // Graceful poised head sway within safe natural 2.5D ranges (yaw ±12°, pitch ±7°, roll ±6°)
    const swayYawDeg =
      4.4 * Math.sin(t * 0.34 + 0.25) +
      1.8 * Math.sin(t * 0.73 + 1.55);
    const swayPitchDeg =
      1.6 * Math.sin(t * 0.46 + 0.65) +
      0.7 * Math.cos(t * 0.97 + 0.35);
    const breathMicroNodDeg = (breathing - 0.45) * 1.15;

    const yawDeg = clamp(headTarget.x * 6.8 + swayYawDeg, -12, 12);
    const pitchDeg = clamp(
      headTarget.y * 3.8 + swayPitchDeg + breathMicroNodDeg,
      -7,
      7,
    );
    const rollDeg = clamp(
      2.8 * Math.sin(t * 0.31 + 2.0) +
        1.25 * Math.sin(t * 0.67 + 0.45) +
        headTarget.x * 1.65,
      -6,
      6,
    );

    // Eye gaze leads the head toward eyeTarget, then subtly settles as head follows
    const headFollowX = yawDeg / 16;
    const headFollowY = pitchDeg / 11;
    const eyeX = clamp(
      eyeTarget.x * 0.72 - headFollowX * 0.28 + micro.x,
      -0.8,
      0.8,
    );
    const eyeY = clamp(
      eyeTarget.y * 0.56 - headFollowY * 0.22 + micro.y,
      -0.55,
      0.55,
    );

    // 3. Fast-close / soft-open irregular blinking (~3.0–5.2s + occasional double-blink)
    const blinkAmount = sampleNaturalBlink(t);

    // 4. Assemble VRM expression weights (lookRight -> +eyeX, lookUp -> +eyeY)
    const expressions = createNeutralExpressionWeights();
    expressions.blinkLeft = blinkAmount;
    expressions.blinkRight = blinkAmount;
    expressions.lookRight = Math.max(0, eyeX);
    expressions.lookLeft = Math.max(0, -eyeX);
    expressions.lookUp = Math.max(0, eyeY);
    expressions.lookDown = Math.max(0, -eyeY);

    expressions.relaxed = 0.12 + 0.05 * Math.sin(t * 0.29);
    expressions.blush = 0.1;

    // 5. Expressive conversational lip-sync bursts with brief pauses & varied A/I/U/E/O vowels
    let speechPitchNodDeg = 0;
    let speechBrowBoost = 0;

    if (this.talkingEnabled) {
      const phrasePeriod = 6.2;
      const phraseIdx = Math.floor(t / phrasePeriod);
      const phraseTime = t - phraseIdx * phrasePeriod;
      const activeEnd = 2.6 + deterministicHash(phraseIdx * 13 + 7) * 1.1; // 2.6s–3.7s speaking

      // Smooth phrase envelope with a natural mid-phrase breath/comma dip
      const phraseGate =
        smoothstep(0.18, 0.36, phraseTime) *
        (1 - smoothstep(activeEnd - 0.22, activeEnd, phraseTime));
      const commaCenter = activeEnd * 0.52;
      const commaPause =
        1 -
        0.88 *
          smoothstep(commaCenter - 0.18, commaCenter - 0.04, phraseTime) *
          (1 - smoothstep(commaCenter + 0.06, commaCenter + 0.22, phraseTime));

      const effectivePhrase = phraseGate * commaPause;

      if (effectivePhrase > 0.02) {
        const syllableDur = 0.22;
        const sylIdx = Math.floor(t / syllableDur);
        const sylFrac = (t - sylIdx * syllableDur) / syllableDur;

        // Crisp syllable attack & soft release so consonants briefly close between vowels
        const syllableShape =
          smoothstep(0.0, 0.22, sylFrac) *
          (1 - smoothstep(0.62, 0.96, sylFrac));
        const sylStress = 0.52 + 0.48 * deterministicHash(sylIdx * 41 + 3);
        const speechAmp = clamp(
          effectivePhrase * syllableShape * sylStress * 0.88,
          0,
          0.84,
        );

        // Varied deterministic vowel selection across a / i / u / e / o
        const vowelRoll = deterministicHash(sylIdx * 53 + 17);
        const nextVowelRoll = deterministicHash((sylIdx + 1) * 53 + 17);
        const pickVowel = (r: number): 0 | 1 | 2 | 3 | 4 => {
          if (r < 0.27) return 0; // aa
          if (r < 0.46) return 1; // ih
          if (r < 0.64) return 2; // ou
          if (r < 0.82) return 3; // ee
          return 4; // oh
        };

        const currV = pickVowel(vowelRoll);
        const nextV = pickVowel(nextVowelRoll);
        const coarticulation = smoothstep(0.72, 1.0, sylFrac) * 0.35;
        const vWeights = [0, 0, 0, 0, 0];
        vWeights[currV] += 1 - coarticulation;
        vWeights[nextV] += coarticulation;

        expressions.aa = clamp(speechAmp * vWeights[0] * 0.96, 0, 0.82);
        expressions.ih = clamp(speechAmp * vWeights[1] * 0.72, 0, 0.68);
        expressions.ou = clamp(speechAmp * vWeights[2] * 0.76, 0, 0.7);
        expressions.ee = clamp(speechAmp * vWeights[3] * 0.7, 0, 0.66);
        expressions.oh = clamp(speechAmp * vWeights[4] * 0.84, 0, 0.76);

        speechPitchNodDeg = speechAmp * 1.15 * Math.sin(t * 3.4);
        speechBrowBoost = speechAmp * 0.09;
      }
    }

    const finalPitchDeg = clamp(pitchDeg + speechPitchNodDeg, -7, 7);

    // Convert Rig25D degrees (+yaw=right, +pitch=up, +roll=CW) to HeadRotation radians (negated)
    const headRotation = {
      yaw: -yawDeg * DEG_TO_RAD,
      pitch: -finalPitchDeg * DEG_TO_RAD,
      roll: -rollDeg * DEG_TO_RAD,
    };

    const browLift = clamp(
      0.045 * Math.sin(t * 0.58) +
        (breathing - 0.5) * 0.035 +
        speechBrowBoost -
        blinkAmount * 0.04,
      -1,
      1,
    );

    return {
      timestampSec: t,
      headRotation,
      expressions,
      browLift,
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

/**
 * Authentic Live2D VTuber Motion Clips & Eye-Open Micro-Physics.
 *
 * Provides:
 *  1. `EyeOpenBouncePhysics` — subtle elastic micro-overshoot on eye open & iris scale
 *     after a blink (classic pro Live2D "eye physics" sparkle), strictly 0.0 at neutral.
 *  2. `Live2DMotionPlayer` — 5 playable Live2D gesture clips (`nod_greet`, `shy_tilt`,
 *     `happy_bounce`, `sigh`, `look_around`) with smooth ease-in / ease-out envelopes
 *     so motions blend seamlessly with live tracking or Demo Mode.
 */

import type { MotionPresetId, MotionPresetMeta, Rig25DPose } from './types';

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.max(min, Math.min(max, v));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / Math.max(1e-6, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Smooth bell pulse in [0, 1] peaking at `center` with half-width `radius`.
 */
function bellPulse(t: number, center: number, radius: number): number {
  const dist = Math.abs(t - center) / Math.max(1e-6, radius);
  if (dist >= 1) return 0;
  const x = 1 - dist;
  return x * x * (3 - 2 * x);
}

/**
 * Smooth ease-in / ease-out envelope for a motion clip normalized to u in [0, 1].
 * Guarantees exact 0.0 at u = 0 and u = 1 so motions never pop on start/end.
 */
function motionEnvelope(u: number, fadeIn = 0.14, fadeOut = 0.20): number {
  if (u <= 0 || u >= 1) return 0;
  const ein = smoothstep(0, fadeIn, u);
  const eout = 1 - smoothstep(1 - fadeOut, 1, u);
  return ein * eout;
}

export const MOTION_PRESET_INFO: Record<MotionPresetId, MotionPresetMeta> = {
  nod_greet: {
    id: 'nod_greet',
    label: 'Nod Greet',
    shortLabel: 'Nod',
    durationSec: 1.4,
    description: 'Graceful friendly head nod with gentle smile, blink, and hair bounce',
  },
  shy_tilt: {
    id: 'shy_tilt',
    label: 'Shy Tilt',
    shortLabel: 'Shy',
    durationSec: 2.2,
    description: 'Cute head tilt (+10° roll, -8° yaw) with blush, sidelock swing, and shy upward glance',
  },
  happy_bounce: {
    id: 'happy_bounce',
    label: 'Happy Bounce',
    shortLabel: 'Bounce',
    durationSec: 1.6,
    description: 'Cheerful double micro-bounce with gentle smile and rhythmic hair sway',
  },
  sigh: {
    id: 'sigh',
    label: 'Soft Sigh',
    shortLabel: 'Sigh',
    durationSec: 2.0,
    description: 'Calm exhale with gentle pitch drop, slow blink, melancholic cue, and shoulder relax',
  },
  look_around: {
    id: 'look_around',
    label: 'Look Around',
    shortLabel: 'Look',
    durationSec: 2.6,
    description: 'Curious left-then-right glance with authentic 150ms eye-lead-head anticipation',
  },
};

export const MOTION_PRESET_LIST: MotionPresetMeta[] = [
  MOTION_PRESET_INFO.nod_greet,
  MOTION_PRESET_INFO.shy_tilt,
  MOTION_PRESET_INFO.happy_bounce,
  MOTION_PRESET_INFO.sigh,
  MOTION_PRESET_INFO.look_around,
];

export interface EyeBounceSample {
  /** Subtle elastic overshoot on left iris scale (1.0 at rest, up to ~1.045 on post-blink bounce). */
  irisScaleL: number;
  /** Subtle elastic overshoot on right iris scale (1.0 at rest, up to ~1.045 on post-blink bounce). */
  irisScaleR: number;
  /** Micro vertical highlight bounce in [-0.03, 0.04] on eye open. */
  eyeOpenBounceL: number;
  /** Micro vertical highlight bounce in [-0.03, 0.04] on eye open. */
  eyeOpenBounceR: number;
}

/**
 * Live2D Eye-Open Bounce / Micro-Physics.
 *
 * Detects rapid blink-to-open transitions and excites a lightly damped micro-spring
 * on iris scale and eye openness. Strictly 0.0 offset / 1.0 scale at neutral rest.
 */
export class EyeOpenBouncePhysics {
  private prevOpenL = 1;
  private prevOpenR = 1;
  private wasClosedL = false;
  private wasClosedR = false;
  private dispL = 0;
  private velL = 0;
  private dispR = 0;
  private velR = 0;

  reset(): void {
    this.prevOpenL = 1;
    this.prevOpenR = 1;
    this.wasClosedL = false;
    this.wasClosedR = false;
    this.dispL = 0;
    this.velL = 0;
    this.dispR = 0;
    this.velR = 0;
  }

  step(dt: number, eyeLOpen: number, eyeROpen: number): EyeBounceSample {
    const safeDt = clamp(dt, 0, 0.05);
    if (safeDt <= 0) {
      return this.sample();
    }

    // Track blink closure so we only trigger bounce when opening from an actual blink
    if (eyeLOpen < 0.38) this.wasClosedL = true;
    if (eyeROpen < 0.38) this.wasClosedR = true;

    const dL = (eyeLOpen - this.prevOpenL) / Math.max(safeDt, 1 / 240);
    const dR = (eyeROpen - this.prevOpenR) / Math.max(safeDt, 1 / 240);

    if (this.wasClosedL && eyeLOpen > 0.82 && dL > 1.2) {
      this.velL = clamp(this.velL + Math.min(dL * 0.22, 1.35), -2, 2.2);
      this.wasClosedL = false;
    }
    if (this.wasClosedR && eyeROpen > 0.82 && dR > 1.2) {
      this.velR = clamp(this.velR + Math.min(dR * 0.22, 1.35), -2, 2.2);
      this.wasClosedR = false;
    }

    this.prevOpenL = eyeLOpen;
    this.prevOpenR = eyeROpen;

    // Fast crisp damped harmonic spring (~4.5 Hz, settles cleanly in ~0.25s)
    const stiffness = 620;
    const damping = 26;

    const stepOne = (disp: number, vel: number): [number, number] => {
      if (Math.abs(disp) < 1e-5 && Math.abs(vel) < 1e-4) {
        return [0, 0];
      }
      const accel = -stiffness * disp - damping * vel;
      const nextVel = vel + accel * safeDt;
      const nextDisp = clamp(disp + nextVel * safeDt, -0.05, 0.08);
      if (Math.abs(nextDisp) < 1e-5 && Math.abs(nextVel) < 1e-4) {
        return [0, 0];
      }
      return [nextDisp, nextVel];
    };

    [this.dispL, this.velL] = stepOne(this.dispL, this.velL);
    [this.dispR, this.velR] = stepOne(this.dispR, this.velR);

    return this.sample();
  }

  sample(): EyeBounceSample {
    return {
      irisScaleL: 1.0 + this.dispL * 0.72,
      irisScaleR: 1.0 + this.dispR * 0.72,
      eyeOpenBounceL: this.dispL * 0.65,
      eyeOpenBounceR: this.dispR * 0.65,
    };
  }
}

/**
 * Playable Live2D Gesture / Motion Clip Player.
 *
 * Evaluates smooth procedural Live2D curves over each clip's duration with
 * ease-in / ease-out envelopes so clips blend naturally on top of live tracking
 * or Demo Mode without abrupt snaps.
 */
export class Live2DMotionPlayer {
  private activeId: MotionPresetId | null = null;
  private elapsedSec = 0;

  play(id: MotionPresetId): void {
    this.activeId = id;
    this.elapsedSec = 0;
  }

  stop(): void {
    this.activeId = null;
    this.elapsedSec = 0;
  }

  isPlaying(): boolean {
    return this.activeId !== null;
  }

  getActiveMotion(): MotionPresetId | null {
    return this.activeId;
  }

  getProgress(): number {
    if (!this.activeId) return 0;
    const dur = MOTION_PRESET_INFO[this.activeId].durationSec;
    return clamp(this.elapsedSec / Math.max(0.01, dur), 0, 1);
  }

  /**
   * Advance the active motion clip by `dt` seconds and return a smoothly enveloped
   * `Partial<Rig25DPose>` delta/overlay, or `null` when no motion is active.
   */
  sample(dt: number): Partial<Rig25DPose> | null {
    if (!this.activeId) return null;

    const meta = MOTION_PRESET_INFO[this.activeId];
    const safeDt = Math.max(0, Math.min(dt, 0.1));
    this.elapsedSec += safeDt;

    if (this.elapsedSec >= meta.durationSec) {
      this.activeId = null;
      this.elapsedSec = 0;
      return null;
    }

    const t = this.elapsedSec;
    const dur = meta.durationSec;
    const u = clamp(t / dur, 0, 1);
    const env = motionEnvelope(u, 0.12, 0.20);

    switch (this.activeId) {
      case 'nod_greet': {
        // Graceful friendly head nod: gentle anticipation lift, smooth downward dip, crisp recovery
        const anticipate = bellPulse(u, 0.14, 0.14) * 2.2;
        const nodDip = -bellPulse(u, 0.44, 0.28) * 11.5;
        const rebound = bellPulse(u, 0.74, 0.18) * 1.8;
        const pitch = (anticipate + nodDip + rebound) * env;
        const yaw = Math.sin(u * Math.PI) * 2.5 * env;
        const roll = Math.sin(u * Math.PI * 1.15) * 2.2 * env;
        const blink = bellPulse(u, 0.42, 0.16) * 0.96;
        const breathing = bellPulse(u, 0.52, 0.40) * 0.35 * env;
        return {
          yaw,
          pitch,
          roll,
          blinkLeft: blink,
          blinkRight: blink,
          eyeX: 0,
          eyeY: bellPulse(u, 0.44, 0.26) * 0.15 * env,
          mouthOpen: bellPulse(u, 0.55, 0.22) * 0.06 * env,
          breathing,
          browLift: 0.18 * env,
          expression: env > 0.22 ? 'gentle_smile' : undefined,
        };
      }

      case 'shy_tilt': {
        // Cute head tilt (+10 deg Roll, -8 deg Yaw), blush, sidelock swing, shy upward glance
        const hold = smoothstep(0.08, 0.28, u) * (1 - smoothstep(0.74, 0.96, u));
        const sway = Math.sin(u * Math.PI * 2) * 1.1 * env;
        const roll = (10.0 * hold + sway) * env;
        const yaw = (-8.0 * hold) * env;
        const pitch = (-3.2 * hold) * env;
        // Shy upward + slightly sideways glance toward camera
        const eyeX = 0.28 * hold * env;
        const eyeY = 0.24 * hold * env;
        const blink = bellPulse(u, 0.22, 0.09) * 0.92;
        const breathing = (0.25 + 0.15 * Math.sin(u * Math.PI * 2)) * env;
        return {
          yaw,
          pitch,
          roll,
          blinkLeft: blink,
          blinkRight: blink,
          eyeX,
          eyeY,
          mouthOpen: 0,
          breathing,
          browLift: 0.10 * hold * env,
          expression: hold > 0.2 ? 'blush' : undefined,
        };
      }

      case 'happy_bounce': {
        // Cheerful double micro-bounce: rhythmic breathing + pitch lift + playful roll + smile
        const bounce1 = bellPulse(u, 0.28, 0.18);
        const bounce2 = bellPulse(u, 0.62, 0.20);
        const bounce = bounce1 * 1.0 + bounce2 * 0.85;
        const pitch = bounce * 6.5 * env;
        const roll = (bounce1 * 4.5 - bounce2 * 4.5) * env;
        const yaw = (bounce1 * 3.8 - bounce2 * 3.8) * env;
        const breathing = clamp(bounce * 0.85, 0, 1) * env;
        const blink = bellPulse(u, 0.28, 0.09) * 0.65;
        return {
          yaw,
          pitch,
          roll,
          blinkLeft: blink,
          blinkRight: blink,
          eyeX: (bounce1 * 0.12 - bounce2 * 0.12) * env,
          eyeY: bounce * 0.14 * env,
          mouthOpen: bounce * 0.12 * env,
          vowel: bounce > 0.25 ? 'e' : undefined,
          breathing,
          browLift: 0.28 * bounce * env,
          expression: env > 0.18 ? 'gentle_smile' : undefined,
        };
      }

      case 'sigh': {
        // Soft calm exhale: gentle inhale lift -> slow pitch drop + slow blink + shoulder relax
        const inhale = bellPulse(u, 0.18, 0.16);
        const exhale = smoothstep(0.24, 0.56, u) * (1 - smoothstep(0.76, 0.98, u));
        const pitch = (inhale * 2.5 - exhale * 7.8) * env;
        const yaw = -2.2 * exhale * env;
        const roll = -2.6 * exhale * env;
        const blink = bellPulse(u, 0.48, 0.24) * 0.95;
        // Chest rises on inhale then softly drops on exhale
        const breathing = clamp(inhale * 0.92 + (1 - exhale) * 0.15, 0, 1) * env;
        const mouthOpen = bellPulse(u, 0.50, 0.20) * 0.14 * env;
        return {
          yaw,
          pitch,
          roll,
          blinkLeft: blink,
          blinkRight: blink,
          eyeX: 0,
          eyeY: -0.22 * exhale * env,
          mouthOpen,
          vowel: mouthOpen > 0.04 ? 'o' : undefined,
          breathing,
          browLift: -0.15 * exhale * env,
          expression: exhale > 0.22 ? 'melancholic' : undefined,
        };
      }

      case 'look_around': {
        // Curious left-then-right glance with authentic 150ms eye-lead-head anticipation!
        const leadSec = 0.15;
        const glanceCurve = (timeSec: number): number => {
          const uu = clamp(timeSec / dur, 0, 1);
          // Smooth left glance around u=0.28, smooth right glance around u=0.68
          const left = -bellPulse(uu, 0.28, 0.22);
          const right = bellPulse(uu, 0.68, 0.24);
          return left + right;
        };

        // Eyes sample `leadSec` (150ms) ahead of head yaw!
        const eyeSignal = glanceCurve(t + leadSec);
        const headSignal = glanceCurve(t);

        const yaw = headSignal * 14.5 * env;
        const pitch = (Math.abs(headSignal) * 2.8 - 0.8) * env;
        const roll = headSignal * 3.4 * env;
        const eyeX = clamp(eyeSignal * 0.72, -0.85, 0.85) * env;
        const eyeY = (Math.abs(eyeSignal) * 0.12) * env;
        // Natural transition blink when crossing center between left & right
        const blink = bellPulse(u, 0.48, 0.07) * 0.92;
        const breathing = (0.2 + 0.15 * Math.sin(u * Math.PI * 2)) * env;
        return {
          yaw,
          pitch,
          roll,
          blinkLeft: blink,
          blinkRight: blink,
          eyeX,
          eyeY,
          mouthOpen: 0,
          breathing,
          browLift: Math.abs(headSignal) * 0.12 * env,
        };
      }
    }
  }
}

import type {
  HeadNeckSplit,
  HeadRotation,
  IdleBreathingPose,
} from './types';

export interface HeadRotationExtractOptions {
  /** Clamp limits in radians for pitch (default ±0.65 rad ≈ ±37°) */
  maxPitch?: number;
  /** Clamp limits in radians for yaw (default ±0.85 rad ≈ ±49°) */
  maxYaw?: number;
  /** Clamp limits in radians for roll (default ±0.55 rad ≈ ±32°) */
  maxRoll?: number;
  /** Mirror yaw and roll (typically true for selfie webcam feeds, false for raw math) */
  mirror?: boolean;
  /** Whether the 16-element matrix is column-major (MediaPipe JS & Three.js default = true) */
  columnMajor?: boolean;
}

const DEFAULT_MAX_PITCH = 0.65;
const DEFAULT_MAX_YAW = 0.85;
const DEFAULT_MAX_ROLL = 0.55;
const GIMBAL_EPSILON = 1e-6;

export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(max, Math.max(min, value));
}

/**
 * Extracts Pitch (X), Yaw (Y), and Roll (Z) Euler angles in radians (intrinsic YXZ order)
 * from a 4x4 facial transformation matrix emitted by MediaPipe FaceLandmarker.
 */
export function extractHeadRotationFromMatrix(
  matrix: Float32Array | number[],
  options: HeadRotationExtractOptions = {},
): HeadRotation {
  if (!matrix || matrix.length < 16) {
    return { pitch: 0, yaw: 0, roll: 0 };
  }

  const columnMajor = options.columnMajor ?? true;
  const maxPitch = Math.abs(options.maxPitch ?? DEFAULT_MAX_PITCH);
  const maxYaw = Math.abs(options.maxYaw ?? DEFAULT_MAX_YAW);
  const maxRoll = Math.abs(options.maxRoll ?? DEFAULT_MAX_ROLL);
  const mirror = options.mirror ?? false;

  // Read upper-left 3x3 rotation basis vectors.
  // Column-major: col0 = (m0,m1,m2), col1 = (m4,m5,m6), col2 = (m8,m9,m10)
  // Row-major:    row0 = (m0,m1,m2), row1 = (m4,m5,m6), row2 = (m8,m9,m10)
  let r00 = matrix[0];
  let r10 = columnMajor ? matrix[1] : matrix[4];
  let r20 = columnMajor ? matrix[2] : matrix[8];

  let r01 = columnMajor ? matrix[4] : matrix[1];
  let r11 = matrix[5];
  let r21 = columnMajor ? matrix[6] : matrix[9];

  let r02 = columnMajor ? matrix[8] : matrix[2];
  let r12 = columnMajor ? matrix[9] : matrix[6];
  let r22 = matrix[10];

  // Normalize columns to guard against uniform scaling or slight numerical drift.
  const c0Len = Math.hypot(r00, r10, r20);
  const c1Len = Math.hypot(r01, r11, r21);
  const c2Len = Math.hypot(r02, r12, r22);

  if (c0Len < 1e-8 || c1Len < 1e-8 || c2Len < 1e-8) {
    return { pitch: 0, yaw: 0, roll: 0 };
  }

  r00 /= c0Len;
  r10 /= c0Len;
  r20 /= c0Len;

  r01 /= c1Len;
  r11 /= c1Len;
  r21 /= c1Len;

  r02 /= c2Len;
  r12 /= c2Len;
  r22 /= c2Len;

  // Intrinsic YXZ decomposition:
  // R = Ry(yaw) * Rx(pitch) * Rz(roll)
  // r12 = -sin(pitch)
  const sinPitch = clamp(-r12, -1, 1);
  let pitch = Math.asin(sinPitch);
  let yaw: number;
  let roll: number;

  if (Math.abs(Math.cos(pitch)) > GIMBAL_EPSILON) {
    yaw = Math.atan2(r02, r22);
    roll = Math.atan2(r10, r11);
  } else {
    // Gimbal lock fallback when pitch ≈ ±90°
    yaw = Math.atan2(-r20, r00);
    roll = 0;
  }

  if (mirror) {
    yaw = -yaw;
    roll = -roll;
  }

  pitch = clamp(pitch, -maxPitch, maxPitch);
  yaw = clamp(yaw, -maxYaw, maxYaw);
  roll = clamp(roll, -maxRoll, maxRoll);

  return { pitch, yaw, roll };
}

/**
 * Distributes head rotation naturally across the cervical chain:
 * 30% neck / 70% head by default, avoiding rigid doll-like neck stiffness.
 */
export function distributeHeadNeckRotation(
  rotation: HeadRotation,
  neckWeight = 0.3,
): HeadNeckSplit {
  const safeNeck = clamp(neckWeight, 0, 1);
  const headWeight = 1 - safeNeck;

  return {
    neck: {
      pitch: rotation.pitch * safeNeck,
      yaw: rotation.yaw * safeNeck,
      roll: rotation.roll * safeNeck,
    },
    head: {
      pitch: rotation.pitch * headWeight,
      yaw: rotation.yaw * headWeight,
      roll: rotation.roll * headWeight,
    },
  };
}

/**
 * Computes calm, organic idle breathing and subtle upper-body poise offsets
 * tailored for a poised mature Visual Novel heroine.
 */
export function computeIdleBreathing(elapsedSec: number): IdleBreathingPose {
  const t = Number.isFinite(elapsedSec) ? elapsedSec : 0;

  // Calm resting breath cycle ≈ 4.6 seconds (0.217 Hz)
  const breathPhase = (t * 2 * Math.PI) / 4.6;
  // Slightly asymmetric inhale/exhale contour via soft second harmonic
  const breathWave =
    0.72 * Math.sin(breathPhase) - 0.18 * Math.sin(breathPhase * 2);

  // Very gentle concert-hall sway ≈ 9.2s & 13.4s periods
  const swayPrimary = Math.sin((t * 2 * Math.PI) / 9.2);
  const swaySecondary = Math.sin((t * 2 * Math.PI) / 13.4 + 0.8);

  return {
    chestPitch: breathWave * 0.018,
    spinePitch: breathWave * 0.011,
    spineYaw: swayPrimary * 0.014,
    headPitch: -breathWave * 0.008 + swaySecondary * 0.006,
    headRoll: swayPrimary * 0.012,
    shoulderLift: (breathWave * 0.5 + 0.5) * 0.0045,
  };
}

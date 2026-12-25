import {
  QA_POSE_PRESETS,
  createDefaultRig25DPose,
  type BackgroundMode25D,
  type ExpressionPreset,
  type QaPoseName,
  type Rig25DPose,
  type Rig25DVisualOptions,
  type VowelShape,
} from '../rig25d/types';

export type {
  ExpressionPreset,
  QaPoseName as NamedPosePreset,
  Rig25DPose,
  Rig25DVisualOptions,
  VowelShape,
};

export type TrackingMode = 'demo' | 'pose' | 'webcam' | 'audio';

export type BackgroundMode = BackgroundMode25D;

/**
 * Legacy VRM emotion preset IDs kept for backwards compatibility with
 * VRM blendshape mapping utilities and unit tests.
 */
export type EmotionPresetId =
  | 'neutral'
  | 'gentleSmile'
  | 'melancholic'
  | 'softBlush'
  | 'surprised'
  | 'closedEyes';

export interface HeadRotation {
  /** Pitch in radians (positive = looking down / nodding forward, negative = looking up) */
  pitch: number;
  /** Yaw in radians (positive = turning left, negative = turning right) */
  yaw: number;
  /** Roll in radians (positive = tilting counter-clockwise, negative = clockwise) */
  roll: number;
}

export interface HeadNeckSplit {
  neck: HeadRotation;
  head: HeadRotation;
}

export interface IdleBreathingPose {
  chestPitch: number;
  spinePitch: number;
  spineYaw: number;
  headPitch: number;
  headRoll: number;
  shoulderLift: number;
}

export interface VrmExpressionWeights {
  blinkLeft: number;
  blinkRight: number;
  lookUp: number;
  lookDown: number;
  lookLeft: number;
  lookRight: number;
  aa: number;
  ih: number;
  ou: number;
  ee: number;
  oh: number;
  happy: number;
  sad: number;
  surprised: number;
  relaxed: number;
  angry: number;
  /** Soft visual-novel cheek blush weight (0..1) */
  blush: number;
}

export interface TrackingFrame {
  /** Monotonic timestamp in seconds */
  timestampSec: number;
  /** Raw or smoothed head rotation in radians */
  headRotation: HeadRotation;
  /** Normalized expression weights (0..1) */
  expressions: VrmExpressionWeights;
  /** Optional eyebrow lift cue in [-1, 1] */
  browLift?: number;
  /** Optional breathing phase weight in [0, 1] */
  breathing?: number;
  /** Whether a real face or audio input is currently detected */
  hasSignal: boolean;
}

export interface OneEuroFilterParams {
  /** Minimum cutoff frequency in Hz (lower = smoother when still) */
  minCutoff: number;
  /** Speed coefficient (higher = less lag during rapid movement) */
  beta: number;
  /** Cutoff frequency for derivative in Hz */
  dCutoff: number;
}

export interface CategoryLike {
  categoryName: string;
  score: number;
}

export function createZeroHeadRotation(): HeadRotation {
  return { pitch: 0, yaw: 0, roll: 0 };
}

export function createNeutralExpressionWeights(): VrmExpressionWeights {
  return {
    blinkLeft: 0,
    blinkRight: 0,
    lookUp: 0,
    lookDown: 0,
    lookLeft: 0,
    lookRight: 0,
    aa: 0,
    ih: 0,
    ou: 0,
    ee: 0,
    oh: 0,
    happy: 0,
    sad: 0,
    surprised: 0,
    relaxed: 0,
    angry: 0,
    blush: 0,
  };
}

export function createNeutralRig25DPose(): Rig25DPose {
  return createDefaultRig25DPose();
}

export const NAMED_POSE_PRESETS: Record<QaPoseName, Rig25DPose> = QA_POSE_PRESETS;

export function isNamedPosePreset(value: string): value is QaPoseName {
  return Object.prototype.hasOwnProperty.call(QA_POSE_PRESETS, value);
}

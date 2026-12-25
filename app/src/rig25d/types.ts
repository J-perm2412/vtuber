/**
 * Core types and coordinate/sign conventions for the 2.5D PixiJS v8 VTuber Rig.
 *
 * Sign conventions (strictly obeyed by parallaxSolver, hairPhysics, meshDeformer, Rig25DStage):
 * - yaw:   degrees in [-35, 35]. Negative = look viewer's left (yaw_left), Positive = look viewer's right (yaw_right).
 * - pitch: degrees in [-25, 25]. Positive = look up (pitch_up), Negative = look down.
 * - roll:  degrees in [-25, 25]. Positive = tilt clockwise (crown moves viewer's right).
 * - eyeX:  normalized [-1, 1].   Negative = look viewer's left, Positive = look viewer's right.
 * - eyeY:  normalized [-1, 1].   Positive = look up, Negative = look down.
 * - blinkLeft / blinkRight: [0, 1]. 0 = fully open, 1 = fully closed.
 * - mouthOpen: [0, 1]. 0 = closed, 1 = wide open.
 */

export type VowelShape = 'neutral' | 'a' | 'i' | 'u' | 'e' | 'o';

export type ExpressionPreset =
  | 'calm'
  | 'gentle_smile'
  | 'blush'
  | 'melancholic'
  | 'surprised';

export type BackgroundMode25D = 'transparent' | 'chroma' | 'piano';

export type QaPoseName =
  | 'neutral'
  | 'yaw_left'
  | 'yaw_right'
  | 'pitch_up'
  | 'blink'
  | 'mouth_open';

export interface RigCanvasSize {
  width: number;
  height: number;
}

export interface RigBBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface RigPivot {
  /** Absolute X coordinate in full-canvas pixels */
  x: number;
  /** Absolute Y coordinate in full-canvas pixels */
  y: number;
  /** Normalized X coordinate within layer bbox [0, 1] */
  localX?: number;
  /** Normalized Y coordinate within layer bbox [0, 1] */
  localY?: number;
  /** Optional snake_case alias accepted from pipeline JSON */
  local_x?: number;
  /** Optional snake_case alias accepted from pipeline JSON */
  local_y?: number;
}

export interface RigParallax {
  /** Horizontal translation weight for head yaw */
  yaw_x: number;
  /** Vertical translation weight for head yaw (subtle arc/roll coupling) */
  yaw_y: number;
  /** Horizontal translation weight for head pitch */
  pitch_x: number;
  /** Vertical translation weight for head pitch */
  pitch_y: number;
  /**
   * Relative depth along camera Z axis.
   * Positive (> 0): forward layers (nose, mouth, eyes, bangs) shift with yaw/pitch.
   * Negative (< 0): back layers (ears, bg_hair_back) shift opposite to yaw/pitch.
   */
  depth_z: number;
}

export interface RigMeshGrid {
  cols: number;
  rows: number;
}

export interface RigPhysicsConfig {
  /** Number of spring/pendulum chain joints along the strand (root = 0 .. tip = joints - 1) */
  joints: number;
  /** Restoring spring stiffness */
  stiffness: number;
  /** Velocity damping factor */
  damping: number;
  /** Gravity pull weight */
  gravity: number;
  /** Gentle ambient wind / idle sway multiplier */
  wind_weight: number;
}

export type RigLayerGroup = 'Hair' | 'Head' | 'Eyes' | 'Mouth' | 'Body' | (string & {});

export type RigLayerParent =
  | 'root'
  | 'body'
  | 'neck'
  | 'head'
  | 'eye_l'
  | 'eye_r'
  | (string & {});

export interface RigLayerDef {
  id: string;
  name: string;
  group: RigLayerGroup;
  parent: RigLayerParent;
  z_index: number;
  /** Relative path to transparent PNG (e.g. "layers/head_base.png") */
  file: string;
  bbox: RigBBox;
  pivot: RigPivot;
  parallax: RigParallax;
  /** Optional layer id used as alpha clipping mask (e.g. "eye_white_l" for "iris_l") */
  mask_by: string | null;
  mesh_grid: RigMeshGrid;
  physics: RigPhysicsConfig | null;
  default_opacity?: number;
}

export interface RigData {
  version?: string;
  source_image?: string;
  canvas_size: RigCanvasSize;
  parallax_amplitude_px?: {
    yaw_max_px: number;
    pitch_max_px: number;
  };
  palette?: Record<string, string>;
  landmarks?: Record<string, unknown>;
  layers: RigLayerDef[];
}

export interface Rig25DPose {
  /** Degrees [-35, 35]. Negative = look viewer's left (yaw_left), Positive = viewer's right (yaw_right). */
  yaw: number;
  /** Degrees [-25, 25]. Positive = look up (pitch_up), Negative = look down. */
  pitch: number;
  /** Degrees [-25, 25]. Positive = tilt clockwise. */
  roll: number;
  /** Left eye blink [0, 1], 1 = fully closed. */
  blinkLeft: number;
  /** Right eye blink [0, 1], 1 = fully closed. */
  blinkRight: number;
  /** Horizontal iris gaze [-1, 1], negative = viewer's left, positive = viewer's right. */
  eyeX: number;
  /** Vertical iris gaze [-1, 1], positive = look up, negative = look down. */
  eyeY: number;
  /** Mouth openness [0, 1]. */
  mouthOpen: number;
  /** Mouth vowel shape. */
  vowel: VowelShape;
  /** Expression preset. */
  expression: ExpressionPreset;
  /** Optional brow vertical lift [-1, 1]. */
  browLift?: number;
  /** Optional breathing cycle value [0, 1] for subtle chest/hair rise. */
  breathing?: number;
}

export interface Rig25DVisualOptions {
  backgroundMode: BackgroundMode25D;
  /** Rim light / aura intensity in piano mode [0, 1]. */
  rimIntensity: number;
  /** Enable floating ambient light motes in piano mode (auto-suppressed in chroma/transparent). */
  particlesEnabled: boolean;
  /** Enable real-time spring/Verlet hair physics. */
  physicsEnabled: boolean;
  /** Camera zoom factor (1.0 = full character fitted cleanly to viewport). */
  zoom: number;
  /** Camera horizontal pan in CSS pixels (positive = shift character right). */
  panX: number;
  /** Camera vertical pan in CSS pixels (positive = shift character down). */
  panY: number;
}

export interface SetPoseOptions {
  /**
   * When true, snap directly to target pose without interpolation, settle physics
   * deterministically, update all mesh buffers, and render synchronously.
   */
  immediate?: boolean;
}

export interface Rig25DDebugInfo {
  ready: boolean;
  layerCount: number;
  canvasWidth: number;
  canvasHeight: number;
  pose: Rig25DPose;
  mode: 'rig25d';
}

export interface LayerTransform25D {
  /** Translation in full-canvas pixels */
  tx: number;
  ty: number;
  /** Rotation in radians around (pivotX, pivotY) */
  rotation: number;
  /** Horizontal & vertical scale multipliers around (pivotX, pivotY) */
  scaleX: number;
  scaleY: number;
  /** Pivot X in full-canvas pixels */
  pivotX: number;
  /** Pivot Y in full-canvas pixels */
  pivotY: number;
  /** Opacity multiplier [0, 1] */
  opacity: number;
  /** Normalized yaw [-1.167, 1.167] passed to mesh perspective warp */
  yawNorm: number;
  /** Normalized pitch [-1.25, 1.25] passed to mesh perspective warp */
  pitchNorm: number;
  /** Secondary anchor shift for head-attached neck top edge & back-hair crown lock */
  neckTopTx: number;
  neckTopTy: number;
  neckTopRotation: number;
  /** Exact head_base crown transform used to seal bg_hair_back crown & bangs against head_base */
  headCrownTx: number;
  headCrownTy: number;
  headCrownRotation: number;
}

export interface Point2D {
  x: number;
  y: number;
}

export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function createDefaultRig25DPose(): Rig25DPose {
  return {
    yaw: 0,
    pitch: 0,
    roll: 0,
    blinkLeft: 0,
    blinkRight: 0,
    eyeX: 0,
    eyeY: 0,
    mouthOpen: 0,
    vowel: 'neutral',
    expression: 'calm',
    browLift: 0,
    breathing: 0,
  };
}

export function createDefaultVisualOptions(): Rig25DVisualOptions {
  return {
    backgroundMode: 'piano',
    rimIntensity: 0.65,
    particlesEnabled: true,
    physicsEnabled: true,
    zoom: 1.0,
    panX: 0,
    panY: 0,
  };
}

export function clampRig25DPose(pose: Rig25DPose): Rig25DPose {
  return {
    yaw: clamp(pose.yaw, -35, 35),
    pitch: clamp(pose.pitch, -25, 25),
    roll: clamp(pose.roll, -25, 25),
    blinkLeft: clamp(pose.blinkLeft, 0, 1),
    blinkRight: clamp(pose.blinkRight, 0, 1),
    eyeX: clamp(pose.eyeX, -1, 1),
    eyeY: clamp(pose.eyeY, -1, 1),
    mouthOpen: clamp(pose.mouthOpen, 0, 1),
    vowel: pose.vowel,
    expression: pose.expression,
    browLift: clamp(pose.browLift ?? 0, -1, 1),
    breathing: clamp(pose.breathing ?? 0, 0, 1),
  };
}

export const QA_POSE_PRESETS: Record<QaPoseName, Rig25DPose> = {
  neutral: {
    yaw: 0,
    pitch: 0,
    roll: 0,
    blinkLeft: 0,
    blinkRight: 0,
    eyeX: 0,
    eyeY: 0,
    mouthOpen: 0,
    vowel: 'neutral',
    expression: 'calm',
    browLift: 0,
    breathing: 0,
  },
  yaw_left: {
    yaw: -25,
    pitch: 0,
    roll: -3,
    blinkLeft: 0,
    blinkRight: 0,
    eyeX: -0.25,
    eyeY: 0,
    mouthOpen: 0,
    vowel: 'neutral',
    expression: 'calm',
    browLift: 0,
    breathing: 0,
  },
  yaw_right: {
    yaw: 25,
    pitch: 0,
    roll: 3,
    blinkLeft: 0,
    blinkRight: 0,
    eyeX: 0.25,
    eyeY: 0,
    mouthOpen: 0,
    vowel: 'neutral',
    expression: 'calm',
    browLift: 0,
    breathing: 0,
  },
  pitch_up: {
    yaw: 0,
    pitch: 15,
    roll: 0,
    blinkLeft: 0,
    blinkRight: 0,
    eyeX: 0,
    eyeY: 0.2,
    mouthOpen: 0.12,
    vowel: 'e',
    expression: 'gentle_smile',
    browLift: 0.15,
    breathing: 0,
  },
  blink: {
    yaw: 0,
    pitch: 0,
    roll: 0,
    blinkLeft: 1,
    blinkRight: 1,
    eyeX: 0,
    eyeY: 0,
    mouthOpen: 0,
    vowel: 'neutral',
    expression: 'calm',
    browLift: 0,
    breathing: 0,
  },
  mouth_open: {
    yaw: 0,
    pitch: 0,
    roll: 0,
    blinkLeft: 0,
    blinkRight: 0,
    eyeX: 0.65,
    eyeY: 0.1,
    mouthOpen: 0.92,
    vowel: 'a',
    expression: 'surprised',
    browLift: 0.4,
    breathing: 0,
  },
};

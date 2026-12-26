export type VowelShape = 'neutral' | 'a' | 'i' | 'u' | 'e' | 'o';
export type ExpressionPreset = 'calm' | 'gentle_smile' | 'blush' | 'melancholic' | 'surprised';
export type BackgroundMode = 'transparent' | 'chroma' | 'piano';
export type BackgroundMode25D = BackgroundMode;
export type QaPoseName = 'neutral' | 'yaw_left' | 'yaw_right' | 'pitch_up' | 'blink' | 'mouth_open';
export type MotionPresetId = 'nod_greet' | 'shy_tilt' | 'happy_bounce' | 'sigh' | 'look_around';

export interface MotionPresetMeta {
  id: MotionPresetId;
  label: string;
  shortLabel: string;
  durationSec: number;
  description: string;
}

export interface Vec2 {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface GridSpec {
  cols: number;
  rows: number;
}

export interface PartBinding {
  id: string;
  name: string;
  group: string;
  deformer_parent: 'Root' | 'BodyRotation' | 'BodyWarp' | 'NeckRotation' | 'HeadXYWarp';
  role: string;
  z_index: number;
  file: string;
  bbox: Rect;
  pivot: Vec2;
  mesh_grid: GridSpec;
  depth_z: number;
  default_opacity: number;
  mask_by: string | null;
  physics_param: string | null;
  contact_shadow_alpha?: number;
}

export interface DeformerTreeConfig {
  body_rotation: {
    pivot: Vec2;
    max_angle_deg: number;
  };
  body_warp: {
    bounds: Rect;
    cols: number;
    rows: number;
  };
  neck_rotation: {
    pivot: Vec2;
    head_z_ratio: number;
  };
  head_xy_warp: {
    bounds: Rect;
    cols: number;
    rows: number;
    yaw_max_deg: number;
    pitch_max_deg: number;
    roll_max_deg: number;
    yaw_shift_px: number;
    pitch_shift_px: number;
  };
}

export interface PhysicsChainConfig {
  id: string;
  param: 'ParamHairFront' | 'ParamHairSideL' | 'ParamHairSideR' | 'ParamHairBack';
  segments: number;
  stiffness: number;
  damping: number;
  gravity: number;
  input_scale_x: number;
  input_scale_z: number;
}

export interface BindingsData {
  schema_version: string;
  ingestion_mode: 'psd' | 'expressions' | 'minimal_cut';
  source_image: string;
  upscale_method: string;
  canvas_size: { width: number; height: number };
  face_roi: Rect;
  landmarks: Record<string, Vec2>;
  deformer_tree: DeformerTreeConfig;
  physics: PhysicsChainConfig[];
  parts: PartBinding[];
}

export interface Rig25DPose {
  /** Head yaw in degrees [-30, 30]. Negative = turn left, positive = turn right. */
  yaw: number;
  /** Head pitch in degrees [-30, 30]. Positive = look up, negative = look down. */
  pitch: number;
  /** Head roll in degrees [-30, 30]. Positive = clockwise tilt. */
  roll: number;
  /** Left eye blink [0, 1]. 0 = open, 1 = fully closed. */
  blinkLeft: number;
  /** Right eye blink [0, 1]. 0 = open, 1 = fully closed. */
  blinkRight: number;
  /** Horizontal iris gaze [-1, 1]. */
  eyeX: number;
  /** Vertical iris gaze [-1, 1]. */
  eyeY: number;
  /** Mouth openness [0, 1]. */
  mouthOpen: number;
  vowel: VowelShape;
  expression: ExpressionPreset;
  browLift?: number;
  breathing?: number;
}

export interface Rig25DVisualOptions {
  backgroundMode: BackgroundMode;
  rimIntensity: number;
  particlesEnabled: boolean;
  physicsEnabled: boolean;
  zoom: number;
  panX: number;
  panY: number;
}

export interface SetPoseOptions {
  immediate?: boolean;
}

export interface Rig25DDebugInfo {
  ready: boolean;
  layerCount: number;
  canvasWidth: number;
  canvasHeight: number;
  ingestionMode: string;
  pose: Rig25DPose;
  parameters: Record<string, number>;
  mode: 'rig25d';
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

export function createDefaultVisualOptions(
  backgroundMode: BackgroundMode = 'piano',
): Rig25DVisualOptions {
  return {
    backgroundMode,
    rimIntensity: 0.45,
    particlesEnabled: backgroundMode === 'piano',
    physicsEnabled: true,
    zoom: 1,
    panX: 0,
    panY: 0,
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
    eyeX: -0.22,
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
    eyeX: 0.22,
    eyeY: 0,
    mouthOpen: 0,
    vowel: 'neutral',
    expression: 'calm',
    browLift: 0,
    breathing: 0,
  },
  pitch_up: {
    yaw: 0,
    pitch: 12,
    roll: 0,
    blinkLeft: 0,
    blinkRight: 0,
    eyeX: 0,
    eyeY: 0.16,
    mouthOpen: 0.08,
    vowel: 'e',
    expression: 'gentle_smile',
    browLift: 0.15,
    breathing: 0.15,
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
    browLift: 0.25,
    breathing: 0.1,
  },
};

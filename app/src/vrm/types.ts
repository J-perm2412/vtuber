import type * as THREE from 'three';
import type { EmotionPresetId, TrackingFrame } from '../tracking/types';

export interface RimLightConfig {
  /** Rim light intensity multiplier (0..2.5) */
  intensity: number;
  /** Azimuth angle in degrees (-180..180, 0 = front, -135 = back-left moonlight) */
  azimuthDeg: number;
  /** Elevation angle in degrees (-20..80) */
  elevationDeg: number;
  /** World-space normalized direction toward the rim light source */
  direction: THREE.Vector3;
  /** Hex tint for the Visual Novel rim light (default #7A8CFF) */
  colorHex: string;
}

export interface AvatarUpdateOptions {
  /** Whether SpringBone / hair pendulum physics should run */
  springPhysicsEnabled: boolean;
  /** Total elapsed studio runtime in seconds */
  elapsedSec: number;
  /** Live rim light configuration */
  rimLight: RimLightConfig;
}

export interface AvatarInstance {
  readonly root: THREE.Group;
  readonly kind: 'vrm' | 'placeholder';
  readonly name: string;
  readonly vrmVersion: '0' | '1' | 'stylized';
  readonly blendshapeCount: number;
  update(
    deltaSec: number,
    frame: TrackingFrame,
    emotion: EmotionPresetId,
    options: AvatarUpdateOptions,
  ): void;
  dispose(): void;
}

/**
 * Standard Live2D Cubism Parameter Bus.
 *
 * Centralizes all normalized scalar parameters driving the hierarchical
 * deformer tree, expression overlays, and multi-point pendulum physics.
 */

import type { Rig25DPose } from './types';

export type Live2DParamId =
  | 'ParamAngleX'
  | 'ParamAngleY'
  | 'ParamAngleZ'
  | 'ParamEyeLOpen'
  | 'ParamEyeROpen'
  | 'ParamEyeBallX'
  | 'ParamEyeBallY'
  | 'ParamBrowLY'
  | 'ParamBrowRY'
  | 'ParamMouthOpenY'
  | 'ParamMouthForm'
  | 'ParamBodyAngleX'
  | 'ParamBodyAngleY'
  | 'ParamBodyAngleZ'
  | 'ParamBreath'
  | 'ParamHairFront'
  | 'ParamHairSideL'
  | 'ParamHairSideR'
  | 'ParamHairBack';

export interface ParamSpec {
  id: Live2DParamId;
  min: number;
  max: number;
  defaultValue: number;
}

export const LIVE2D_PARAM_SPECS: Record<Live2DParamId, ParamSpec> = {
  ParamAngleX: { id: 'ParamAngleX', min: -30, max: 30, defaultValue: 0 },
  ParamAngleY: { id: 'ParamAngleY', min: -30, max: 30, defaultValue: 0 },
  ParamAngleZ: { id: 'ParamAngleZ', min: -30, max: 30, defaultValue: 0 },
  ParamEyeLOpen: { id: 'ParamEyeLOpen', min: 0, max: 1, defaultValue: 1 },
  ParamEyeROpen: { id: 'ParamEyeROpen', min: 0, max: 1, defaultValue: 1 },
  ParamEyeBallX: { id: 'ParamEyeBallX', min: -1, max: 1, defaultValue: 0 },
  ParamEyeBallY: { id: 'ParamEyeBallY', min: -1, max: 1, defaultValue: 0 },
  ParamBrowLY: { id: 'ParamBrowLY', min: -1, max: 1, defaultValue: 0 },
  ParamBrowRY: { id: 'ParamBrowRY', min: -1, max: 1, defaultValue: 0 },
  ParamMouthOpenY: { id: 'ParamMouthOpenY', min: 0, max: 1, defaultValue: 0 },
  ParamMouthForm: { id: 'ParamMouthForm', min: -1, max: 1, defaultValue: 0 },
  ParamBodyAngleX: { id: 'ParamBodyAngleX', min: -10, max: 10, defaultValue: 0 },
  ParamBodyAngleY: { id: 'ParamBodyAngleY', min: -10, max: 10, defaultValue: 0 },
  ParamBodyAngleZ: { id: 'ParamBodyAngleZ', min: -10, max: 10, defaultValue: 0 },
  ParamBreath: { id: 'ParamBreath', min: 0, max: 1, defaultValue: 0 },
  ParamHairFront: { id: 'ParamHairFront', min: -1, max: 1, defaultValue: 0 },
  ParamHairSideL: { id: 'ParamHairSideL', min: -1, max: 1, defaultValue: 0 },
  ParamHairSideR: { id: 'ParamHairSideR', min: -1, max: 1, defaultValue: 0 },
  ParamHairBack: { id: 'ParamHairBack', min: -1, max: 1, defaultValue: 0 },
};

export type Live2DParamSnapshot = Record<Live2DParamId, number>;

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.max(min, Math.min(max, v));
}

export class Live2DParameterBus {
  private values: Live2DParamSnapshot;

  constructor(initial?: Partial<Live2DParamSnapshot>) {
    this.values = {} as Live2DParamSnapshot;
    this.reset();
    if (initial) {
      this.setMany(initial);
    }
  }

  reset(): void {
    (Object.keys(LIVE2D_PARAM_SPECS) as Live2DParamId[]).forEach((id) => {
      this.values[id] = LIVE2D_PARAM_SPECS[id].defaultValue;
    });
  }

  get(id: Live2DParamId): number {
    return this.values[id];
  }

  set(id: Live2DParamId, value: number): number {
    const spec = LIVE2D_PARAM_SPECS[id];
    const clamped = clamp(value, spec.min, spec.max);
    this.values[id] = clamped;
    return clamped;
  }

  setMany(partial: Partial<Live2DParamSnapshot>): void {
    for (const [k, v] of Object.entries(partial)) {
      if (v !== undefined && k in LIVE2D_PARAM_SPECS) {
        this.set(k as Live2DParamId, v);
      }
    }
  }

  snapshot(): Live2DParamSnapshot {
    return { ...this.values };
  }

  /**
   * Map a high-level `Rig25DPose` into standard Live2D scalar parameters.
   * Neutral pose maps identically to default zero-displacement parameters.
   */
  applyRig25DPose(pose: Rig25DPose): void {
    this.set('ParamAngleX', pose.yaw);
    this.set('ParamAngleY', pose.pitch);
    this.set('ParamAngleZ', pose.roll);

    // Expressive coupled Live2D body follow-through (identically 0 at neutral)
    this.set('ParamBodyAngleX', pose.yaw * 0.35);
    this.set('ParamBodyAngleY', pose.pitch * 0.28);
    this.set('ParamBodyAngleZ', pose.roll * 0.30);

    this.set('ParamEyeLOpen', 1.0 - clamp(pose.blinkLeft, 0, 1));
    this.set('ParamEyeROpen', 1.0 - clamp(pose.blinkRight, 0, 1));
    this.set('ParamEyeBallX', pose.eyeX);
    this.set('ParamEyeBallY', pose.eyeY);

    let exprBrow = 0;
    if (pose.expression === 'surprised') exprBrow = 0.65;
    else if (pose.expression === 'gentle_smile') exprBrow = 0.22;
    else if (pose.expression === 'blush') exprBrow = 0.10;
    else if (pose.expression === 'melancholic') exprBrow = -0.18;
    const browVal = clamp((pose.browLift ?? 0) + exprBrow, -1, 1);
    this.set('ParamBrowLY', browVal);
    this.set('ParamBrowRY', browVal);

    this.set('ParamMouthOpenY', pose.mouthOpen);

    let mouthForm = 0;
    if (pose.expression === 'gentle_smile') mouthForm = 0.85;
    else if (pose.expression === 'melancholic') mouthForm = -0.65;
    else if (pose.expression === 'blush') mouthForm = 0.25;
    else if (pose.expression === 'surprised') mouthForm = -0.15;
    this.set('ParamMouthForm', mouthForm);

    this.set('ParamBreath', pose.breathing ?? 0);
  }
}

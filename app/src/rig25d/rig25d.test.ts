import { describe, expect, it } from 'vitest';
import {
  Live2DDeformerTree,
  RotationDeformer,
  WarpDeformer,
  evaluateHeadKeyform3x3,
} from './deformerTree';
import { Live2DParameterBus } from './parameters';
import { Live2DPhysicsEngine, PendulumChain } from './physicsEngine';
import {
  QA_POSE_PRESETS,
  createDefaultRig25DPose,
  type DeformerTreeConfig,
  type PhysicsChainConfig,
} from './types';

const SAMPLE_DEFORMER_CONFIG: DeformerTreeConfig = {
  body_rotation: { pivot: { x: 678, y: 1410 }, max_angle_deg: 6 },
  body_warp: { bounds: { x: 0, y: 0, width: 1356, height: 2160 }, cols: 4, rows: 4 },
  neck_rotation: { pivot: { x: 699, y: 618 }, head_z_ratio: 0.3 },
  head_xy_warp: {
    bounds: { x: 300, y: 0, width: 800, height: 740 },
    cols: 4,
    rows: 4,
    yaw_max_deg: 18,
    pitch_max_deg: 12,
    roll_max_deg: 15,
    yaw_shift_px: 44,
    pitch_shift_px: 32,
  },
};

const SAMPLE_PHYSICS_CONFIG: PhysicsChainConfig[] = [
  {
    id: 'HairSideL',
    param: 'ParamHairSideL',
    segments: 3,
    stiffness: 22,
    damping: 4.2,
    gravity: 1.0,
    input_scale_x: 1.15,
    input_scale_z: 0.85,
  },
  {
    id: 'HairSideR',
    param: 'ParamHairSideR',
    segments: 3,
    stiffness: 22,
    damping: 4.2,
    gravity: 1.0,
    input_scale_x: 1.15,
    input_scale_z: 0.85,
  },
  {
    id: 'HairFront',
    param: 'ParamHairFront',
    segments: 2,
    stiffness: 34,
    damping: 5.5,
    gravity: 0.6,
    input_scale_x: 0.55,
    input_scale_z: 0.45,
  },
  {
    id: 'HairBack',
    param: 'ParamHairBack',
    segments: 3,
    stiffness: 16,
    damping: 3.4,
    gravity: 1.2,
    input_scale_x: -0.85,
    input_scale_z: 0.65,
  },
];

describe('Live2DParameterBus', () => {
  it('initializes with canonical Live2D neutral defaults and clamps ranges', () => {
    const bus = new Live2DParameterBus();
    expect(bus.get('ParamAngleX')).toBe(0);
    expect(bus.get('ParamEyeLOpen')).toBe(1);
    expect(bus.get('ParamEyeROpen')).toBe(1);
    expect(bus.get('ParamMouthOpenY')).toBe(0);

    expect(bus.set('ParamAngleX', 99)).toBe(30);
    expect(bus.set('ParamAngleX', -99)).toBe(-30);
    expect(bus.set('ParamEyeLOpen', -0.5)).toBe(0);
    expect(bus.set('ParamEyeROpen', 2.5)).toBe(1);
  });

  it('maps neutral Rig25DPose to exact zero-displacement Live2D parameters', () => {
    const bus = new Live2DParameterBus();
    bus.applyRig25DPose(createDefaultRig25DPose());
    expect(bus.get('ParamAngleX')).toBe(0);
    expect(bus.get('ParamAngleY')).toBe(0);
    expect(bus.get('ParamAngleZ')).toBe(0);
    expect(bus.get('ParamBodyAngleX')).toBe(0);
    expect(bus.get('ParamEyeLOpen')).toBe(1);
    expect(bus.get('ParamEyeROpen')).toBe(1);
    expect(bus.get('ParamMouthOpenY')).toBe(0);
    expect(bus.get('ParamBreath')).toBe(0);
  });
});

describe('Live2DDeformerTree & 3x3 Keyform Corner Synthesis', () => {
  it('guarantees exact 0.0 vertex displacement at neutral pose (Zero-Destruction Neutral)', () => {
    const bus = new Live2DParameterBus();
    bus.applyRig25DPose(QA_POSE_PRESETS.neutral);
    const tree = new Live2DDeformerTree(SAMPLE_DEFORMER_CONFIG);
    tree.update(bus.snapshot());

    const testPts = [
      { x: 699, y: 378 },
      { x: 520, y: 400 },
      { x: 850, y: 650 },
      { x: 400, y: 1200 },
    ];
    for (const parent of ['Root', 'BodyRotation', 'BodyWarp', 'NeckRotation', 'HeadXYWarp'] as const) {
      for (const pt of testPts) {
        const out = tree.transformVertex(pt.x, pt.y, parent, 0.25);
        expect(out.x).toBe(pt.x);
        expect(out.y).toBe(pt.y);
      }
    }
  });

  it('evaluates 3x3 keyform bilinear interpolation symmetrically for yaw left/right and pitch up', () => {
    const zero = evaluateHeadKeyform3x3(0.5, 0.5, 0, 0, 44, 32);
    expect(zero.x).toBe(0);
    expect(zero.y).toBe(0);

    const left = evaluateHeadKeyform3x3(0.5, 0.5, -1, 0, 44, 32);
    const right = evaluateHeadKeyform3x3(0.5, 0.5, 1, 0, 44, 32);
    expect(left.x).toBeLessThan(-20);
    expect(right.x).toBeGreaterThan(20);
    expect(Math.abs(left.x + right.x)).toBeLessThan(1e-5);

    const up = evaluateHeadKeyform3x3(0.5, 0.5, 0, 1, 44, 32);
    expect(up.y).toBeLessThan(-15); // upward pitch lifts facial features (-Y in canvas coords)
  });

  it('warps HeadXYWarp children cohesively and counter-shifts BackHair on yaw', () => {
    const bus = new Live2DParameterBus();
    bus.applyRig25DPose(QA_POSE_PRESETS.yaw_right);
    const tree = new Live2DDeformerTree(SAMPLE_DEFORMER_CONFIG);
    tree.update(bus.snapshot());

    const faceCenter = tree.transformVertex(699, 400, 'HeadXYWarp', 0.12);
    expect(faceCenter.x).toBeGreaterThan(715);

    const backHairMid = tree.transformVertex(699, 950, 'BodyWarp', -0.45);
    expect(backHairMid.x).toBeLessThan(699); // opposite counter-parallax for 2.5D depth
  });

  it('rotates points accurately in RotationDeformer and smoothly in >=4x4 WarpDeformer', () => {
    const rot = new RotationDeformer('test', { x: 100, y: 100 });
    rot.setAngleDeg(90);
    const r = rot.transformPoint(200, 100);
    expect(r.x).toBeCloseTo(100, 4);
    expect(r.y).toBeCloseTo(200, 4);

    const warp = new WarpDeformer('warp', { x: 0, y: 0, width: 100, height: 100 }, 4, 4);
    expect(warp.isIdentity()).toBe(true);
    warp.setControlOffset(2, 2, 10, -5);
    const center = warp.transformPoint(50, 50);
    expect(center.x).toBeCloseTo(60, 4);
    expect(center.y).toBeCloseTo(45, 4);
  });
});

describe('Live2DPhysicsEngine (Multi-Point Damped Pendulum)', () => {
  it('converges to zero at neutral rest and produces damped follow-through on head impulse', () => {
    const bus = new Live2DParameterBus();
    const engine = new Live2DPhysicsEngine(SAMPLE_PHYSICS_CONFIG);

    // Neutral settle -> identically 0
    bus.applyRig25DPose(QA_POSE_PRESETS.neutral);
    engine.settle(bus, true);
    expect(bus.get('ParamHairSideL')).toBe(0);
    expect(bus.get('ParamHairSideR')).toBe(0);
    expect(bus.get('ParamHairBack')).toBe(0);

    // Apply sudden yaw turn -> pendulum excites smoothly
    engine.step(1 / 60, bus, true);
    bus.set('ParamAngleX', 18);
    for (let i = 0; i < 8; i++) {
      engine.step(1 / 60, bus, true);
    }
    const peakSideL = Math.abs(bus.get('ParamHairSideL'));
    expect(peakSideL).toBeGreaterThan(0.05);

    // Return to neutral and verify damped convergence
    bus.set('ParamAngleX', 0);
    for (let i = 0; i < 180; i++) {
      engine.step(1 / 60, bus, true);
    }
    expect(Math.abs(bus.get('ParamHairSideL'))).toBeLessThan(0.02);
  });

  it('pins root v=0 strictly to 0 while bending tips smoothly', () => {
    const chain = new PendulumChain(SAMPLE_PHYSICS_CONFIG[0]);
    for (let i = 0; i < 15; i++) {
      chain.step(1 / 60, 4.0, 0.25);
    }
    expect(chain.sampleBend(0)).toBe(0);
    expect(Math.abs(chain.sampleBend(1))).toBeGreaterThan(Math.abs(chain.sampleBend(0.25)));
  });
});

import { describe, expect, it } from 'vitest';
import {
  Live2DDeformerTree,
  RotationDeformer,
  WarpDeformer,
  evaluateHeadKeyform3x3,
} from './deformerTree';
import {
  EyeOpenBouncePhysics,
  Live2DMotionPlayer,
  MOTION_PRESET_INFO,
} from './idleAnimator';
import { Live2DParameterBus } from './parameters';
import { Live2DPhysicsEngine, PendulumChain } from './physicsEngine';
import {
  QA_POSE_PRESETS,
  createDefaultRig25DPose,
  type DeformerTreeConfig,
  type MotionPresetId,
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

describe('Live2D 2.5D Volume & Anti-Artifact Deformers', () => {
  const SAMPLE_LANDMARKS = {
    head_center: { x: 699, y: 378 },
    neck_pivot: { x: 699, y: 618 },
    chin: { x: 699, y: 591 },
  };

  it('locks upper BackHair crown 100% to HeadXYWarp while counter-shifting lower hanging hair', () => {
    const bus = new Live2DParameterBus();
    bus.applyRig25DPose(QA_POSE_PRESETS.yaw_left);
    const tree = new Live2DDeformerTree(SAMPLE_DEFORMER_CONFIG, SAMPLE_LANDMARKS);
    tree.update(bus.snapshot());

    // Crown vertices (y <= chin.y = 591) must match HeadUnified (depth_z = 0.12) identically!
    const crownHead = tree.transformVertex(699, 220, 'HeadXYWarp', 0.12);
    const crownBack = tree.transformVertex(699, 220, 'BodyWarp', -0.45);
    expect(crownBack.x).toBeCloseTo(crownHead.x, 4);
    expect(crownBack.y).toBeCloseTo(crownHead.y, 4);

    // Temple / jawline boundary (y = 580 <= 591) also locked with zero split
    const jawHead = tree.transformVertex(860, 580, 'HeadXYWarp', 0.12);
    const jawBack = tree.transformVertex(860, 580, 'BodyWarp', -0.45);
    expect(jawBack.x).toBeCloseTo(jawHead.x, 4);
    expect(jawBack.y).toBeCloseTo(jawHead.y, 4);

    // Lower hanging hair behind shoulders (y = 950 > chin.y + 180) shifts opposite to yaw for 2.5D depth
    const lowerBack = tree.transformVertex(699, 950, 'BodyWarp', -0.45);
    expect(lowerBack.x).toBeGreaterThan(699); // yaw_left (-25 deg) -> lower back hair counter-shifts right (+X)
  });

  it('produces 3D cylindrical dome perspective foreshortening on HeadXYWarp (far side compresses more than near side)', () => {
    const bus = new Live2DParameterBus();
    bus.applyRig25DPose(QA_POSE_PRESETS.yaw_left);
    const tree = new Live2DDeformerTree(SAMPLE_DEFORMER_CONFIG, SAMPLE_LANDMARKS);
    expect(tree.headXYWarp.cols).toBeGreaterThanOrEqual(6);
    expect(tree.headXYWarp.rows).toBeGreaterThanOrEqual(6);
    tree.update(bus.snapshot());

    // Sample left cheek (far side on yaw_left), nose center, and right cheek (near side on yaw_left)
    const cx = 700;
    const span = 220;
    const y = 400;
    const leftPt = tree.transformVertex(cx - span, y, 'HeadXYWarp', 0.12);
    const midPt = tree.transformVertex(cx, y, 'HeadXYWarp', 0.12);
    const rightPt = tree.transformVertex(cx + span, y, 'HeadXYWarp', 0.12);

    const farWidth = midPt.x - leftPt.x;
    const nearWidth = rightPt.x - midPt.x;
    // Far side compresses noticeably compared to near side on 3D cylindrical yaw
    expect(farWidth).toBeLessThan(span - 3);
    expect(nearWidth).toBeGreaterThan(farWidth + 5);
  });

  it('applies seamless neck-glue follow on BodyTorso near neck_pivot while keeping shoulders/waist anchored', () => {
    const bus = new Live2DParameterBus();
    bus.applyRig25DPose(QA_POSE_PRESETS.yaw_right);
    const tree = new Live2DDeformerTree(SAMPLE_DEFORMER_CONFIG, SAMPLE_LANDMARKS);
    tree.update(bus.snapshot());

    // Vertex right on upper neck follows HeadXYWarp + NeckRotation smoothly
    const neckPt = tree.transformVertex(699, 600, 'BodyWarp', 0.0);
    const pureBodyAtNeck = tree.bodyRotation.transformPoint(
      tree.bodyWarp.transformPoint(699, 600).x,
      tree.bodyWarp.transformPoint(699, 600).y,
    );
    expect(neckPt.x - pureBodyAtNeck.x).toBeGreaterThan(5);

    // Shoulder/waist vertex far from neck_pivot stays pure BodyWarp -> BodyRotation
    const waistPt = tree.transformVertex(699, 1200, 'BodyWarp', 0.0);
    const pureBodyAtWaist = tree.bodyRotation.transformPoint(
      tree.bodyWarp.transformPoint(699, 1200).x,
      tree.bodyWarp.transformPoint(699, 1200).y,
    );
    expect(waistPt.x).toBeCloseTo(pureBodyAtWaist.x, 4);
    expect(waistPt.y).toBeCloseTo(pureBodyAtWaist.y, 4);
  });
});

describe('Live2DMotionPlayer & EyeOpenBouncePhysics', () => {
  const ALL_MOTIONS: MotionPresetId[] = [
    'nod_greet',
    'shy_tilt',
    'happy_bounce',
    'sigh',
    'look_around',
  ];

  it('plays all 5 Live2D motion clips with smooth ease-in/out envelope and clean completion', () => {
    const player = new Live2DMotionPlayer();
    expect(player.isPlaying()).toBe(false);
    expect(player.getActiveMotion()).toBeNull();
    expect(player.sample(1 / 60)).toBeNull();

    for (const id of ALL_MOTIONS) {
      const meta = MOTION_PRESET_INFO[id];
      player.play(id);
      expect(player.isPlaying()).toBe(true);
      expect(player.getActiveMotion()).toBe(id);

      // Very start of clip has near-zero displacement (smooth ease-in)
      const first = player.sample(0.005);
      expect(first).not.toBeNull();
      expect(Math.abs(first!.yaw ?? 0)).toBeLessThan(1.5);
      expect(Math.abs(first!.pitch ?? 0)).toBeLessThan(1.5);

      // Step through clip and verify meaningful motion occurs mid-clip
      let maxMotion = 0;
      const steps = Math.ceil((meta.durationSec + 0.1) * 60);
      for (let i = 0; i < steps; i++) {
        const s = player.sample(1 / 60);
        if (s) {
          maxMotion = Math.max(
            maxMotion,
            Math.abs(s.yaw ?? 0),
            Math.abs(s.pitch ?? 0),
            Math.abs(s.roll ?? 0),
          );
        }
      }
      expect(maxMotion).toBeGreaterThan(4);
      // Clip finishes cleanly and returns to idle
      expect(player.isPlaying()).toBe(false);
      expect(player.getActiveMotion()).toBeNull();
    }
  });

  it('implements authentic eye-lead-head anticipation in look_around', () => {
    const player = new Live2DMotionPlayer();
    player.play('look_around');
    // At t = 0.22s (early into left glance), eyeX should already be shifting left ahead of head yaw
    let eyeAtEarly = 0;
    let yawAtEarly = 0;
    for (let i = 0; i < 14; i++) {
      const s = player.sample(1 / 60);
      if (s) {
        eyeAtEarly = s.eyeX ?? 0;
        yawAtEarly = s.yaw ?? 0;
      }
    }
    expect(eyeAtEarly).toBeLessThan(-0.08);
    expect(Math.abs(eyeAtEarly)).toBeGreaterThan(Math.abs(yawAtEarly) / 20);

    player.stop();
    expect(player.isPlaying()).toBe(false);
  });

  it('keeps EyeOpenBouncePhysics at exact 1.0 iris scale at neutral and triggers micro-overshoot after blink', () => {
    const bounce = new EyeOpenBouncePhysics();
    expect(bounce.sample().irisScaleL).toBe(1.0);
    expect(bounce.sample().irisScaleR).toBe(1.0);

    // Steady open at neutral -> stays identically 1.0
    for (let i = 0; i < 10; i++) {
      const s = bounce.step(1 / 60, 1.0, 1.0);
      expect(s.irisScaleL).toBe(1.0);
      expect(s.irisScaleR).toBe(1.0);
    }

    // Close eyes (blink), then open rapidly -> triggers subtle elastic iris scale overshoot
    bounce.step(1 / 60, 0.1, 0.1);
    bounce.step(1 / 60, 0.0, 0.0);
    bounce.step(1 / 60, 0.5, 0.5);
    const onOpen = bounce.step(1 / 60, 1.0, 1.0);
    expect(onOpen.irisScaleL).toBeGreaterThan(1.0);
    expect(onOpen.irisScaleL).toBeLessThan(1.08);

    // Settles cleanly back to 1.0
    for (let i = 0; i < 45; i++) {
      bounce.step(1 / 60, 1.0, 1.0);
    }
    expect(bounce.sample().irisScaleL).toBeCloseTo(1.0, 3);
  });
});

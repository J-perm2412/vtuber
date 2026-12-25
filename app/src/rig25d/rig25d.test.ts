import { describe, expect, it } from 'vitest';
import { HairPhysicsChain, HairPhysicsSystem } from './hairPhysics';
import {
  buildSharedDeformAnchors,
  computeEyeOpenFactor,
  createGridMeshBuffers,
  deformLayerMesh,
  sampleHairChainOffset,
} from './meshDeformer';
import { buildParallaxContext, solveLayerTransform } from './parallaxSolver';
import {
  QA_POSE_PRESETS,
  createDefaultRig25DPose,
  type Point2D,
  type Rig25DPose,
  type RigData,
  type RigLayerDef,
  type VowelShape,
} from './types';

function makeTestRigData(): RigData {
  const layers: RigLayerDef[] = [
    {
      id: 'bg_hair_back',
      name: 'Back Hair',
      group: 'Hair',
      parent: 'head',
      z_index: 10,
      file: 'layers/bg_hair_back.png',
      bbox: { x: 180, y: 0, width: 1320, height: 2196 },
      pivot: { x: 774, y: 192, localX: 0.45, localY: 0.09 },
      parallax: { yaw_x: -0.45, yaw_y: 0, pitch_x: 0, pitch_y: -0.45, depth_z: -0.45 },
      mask_by: null,
      mesh_grid: { cols: 10, rows: 16 },
      physics: { joints: 5, stiffness: 0.32, damping: 0.86, gravity: 1.0, wind_weight: 0.65 },
      default_opacity: 1,
    },
    {
      id: 'body_torso',
      name: 'Body Torso',
      group: 'Body',
      parent: 'root',
      z_index: 30,
      file: 'layers/body_torso.png',
      bbox: { x: 320, y: 740, width: 880, height: 1648 },
      pivot: { x: 768, y: 2130 },
      parallax: { yaw_x: 0.04, yaw_y: 0, pitch_x: 0, pitch_y: 0.04, depth_z: -0.05 },
      mask_by: null,
      mesh_grid: { cols: 10, rows: 14 },
      physics: null,
      default_opacity: 1,
    },
    {
      id: 'neck',
      name: 'Neck',
      group: 'Body',
      parent: 'body',
      z_index: 40,
      file: 'layers/neck.png',
      bbox: { x: 672, y: 600, width: 198, height: 216 },
      pivot: { x: 771, y: 768 },
      parallax: { yaw_x: 0.08, yaw_y: 0, pitch_x: 0, pitch_y: 0.05, depth_z: 0 },
      mask_by: null,
      mesh_grid: { cols: 6, rows: 8 },
      physics: null,
      default_opacity: 1,
    },
    {
      id: 'ear_l',
      name: 'Left Ear',
      group: 'Head',
      parent: 'head',
      z_index: 45,
      file: 'layers/ear_l.png',
      bbox: { x: 474, y: 414, width: 72, height: 96 },
      pivot: { x: 522, y: 456 },
      parallax: { yaw_x: -0.22, yaw_y: 0.03, pitch_x: 0.02, pitch_y: -0.18, depth_z: -0.22 },
      mask_by: null,
      mesh_grid: { cols: 4, rows: 6 },
      physics: null,
      default_opacity: 1,
    },
    {
      id: 'ear_r',
      name: 'Right Ear',
      group: 'Head',
      parent: 'head',
      z_index: 46,
      file: 'layers/ear_r.png',
      bbox: { x: 1002, y: 426, width: 78, height: 96 },
      pivot: { x: 1026, y: 474 },
      parallax: { yaw_x: -0.22, yaw_y: -0.03, pitch_x: -0.02, pitch_y: -0.18, depth_z: -0.22 },
      mask_by: null,
      mesh_grid: { cols: 4, rows: 6 },
      physics: null,
      default_opacity: 1,
    },
    {
      id: 'head_base',
      name: 'Head Base',
      group: 'Head',
      parent: 'neck',
      z_index: 50,
      file: 'layers/head_base.png',
      bbox: { x: 564, y: 204, width: 432, height: 492 },
      pivot: { x: 771, y: 666 },
      parallax: { yaw_x: 0.16, yaw_y: 0, pitch_x: 0, pitch_y: 0.14, depth_z: 0.1 },
      mask_by: null,
      mesh_grid: { cols: 12, rows: 14 },
      physics: null,
      default_opacity: 1,
    },
    {
      id: 'blush_overlay',
      name: 'Cheek Blush',
      group: 'Head',
      parent: 'head',
      z_index: 55,
      file: 'layers/blush_overlay.png',
      bbox: { x: 588, y: 486, width: 378, height: 78 },
      pivot: { x: 771, y: 525 },
      parallax: { yaw_x: 0.42, yaw_y: 0, pitch_x: 0, pitch_y: 0.38, depth_z: 0.38 },
      mask_by: null,
      mesh_grid: { cols: 8, rows: 4 },
      physics: null,
      default_opacity: 0,
    },
    {
      id: 'nose',
      name: 'Nose',
      group: 'Head',
      parent: 'head',
      z_index: 58,
      file: 'layers/nose.png',
      bbox: { x: 744, y: 492, width: 48, height: 84 },
      pivot: { x: 768, y: 540 },
      parallax: { yaw_x: 0.75, yaw_y: 0, pitch_x: 0, pitch_y: 0.72, depth_z: 0.75 },
      mask_by: null,
      mesh_grid: { cols: 4, rows: 6 },
      physics: null,
      default_opacity: 1,
    },
    {
      id: 'eye_white_l',
      name: 'Left Sclera',
      group: 'Eyes',
      parent: 'eye_l',
      z_index: 60,
      file: 'layers/eye_white_l.png',
      bbox: { x: 594, y: 396, width: 132, height: 96 },
      pivot: { x: 657, y: 444 },
      parallax: { yaw_x: 0.48, yaw_y: 0.03, pitch_x: 0.02, pitch_y: 0.48, depth_z: 0.48 },
      mask_by: null,
      mesh_grid: { cols: 8, rows: 6 },
      physics: null,
      default_opacity: 1,
    },
    {
      id: 'eye_white_r',
      name: 'Right Sclera',
      group: 'Eyes',
      parent: 'eye_r',
      z_index: 61,
      file: 'layers/eye_white_r.png',
      bbox: { x: 840, y: 408, width: 132, height: 102 },
      pivot: { x: 903, y: 459 },
      parallax: { yaw_x: 0.48, yaw_y: -0.03, pitch_x: -0.02, pitch_y: 0.48, depth_z: 0.48 },
      mask_by: null,
      mesh_grid: { cols: 8, rows: 6 },
      physics: null,
      default_opacity: 1,
    },
    {
      id: 'iris_l',
      name: 'Left Iris',
      group: 'Eyes',
      parent: 'eye_l',
      z_index: 62,
      file: 'layers/iris_l.png',
      bbox: { x: 624, y: 396, width: 84, height: 90 },
      pivot: { x: 666, y: 441 },
      parallax: { yaw_x: 0.55, yaw_y: 0.03, pitch_x: 0.02, pitch_y: 0.55, depth_z: 0.55 },
      mask_by: 'eye_white_l',
      mesh_grid: { cols: 6, rows: 6 },
      physics: null,
      default_opacity: 1,
    },
    {
      id: 'eyelid_lower_l',
      name: 'Left Lower Eyelid',
      group: 'Eyes',
      parent: 'eye_l',
      z_index: 64,
      file: 'layers/eyelid_lower_l.png',
      bbox: { x: 612, y: 474, width: 96, height: 36 },
      pivot: { x: 657, y: 489 },
      parallax: { yaw_x: 0.52, yaw_y: 0.03, pitch_x: 0.02, pitch_y: 0.52, depth_z: 0.52 },
      mask_by: null,
      mesh_grid: { cols: 8, rows: 4 },
      physics: null,
      default_opacity: 1,
    },
    {
      id: 'eyelash_upper_l',
      name: 'Left Upper Eyelash',
      group: 'Eyes',
      parent: 'eye_l',
      z_index: 66,
      file: 'layers/eyelash_upper_l.png',
      bbox: { x: 576, y: 378, width: 150, height: 66 },
      pivot: { x: 657, y: 402 },
      parallax: { yaw_x: 0.58, yaw_y: 0.03, pitch_x: 0.02, pitch_y: 0.58, depth_z: 0.58 },
      mask_by: null,
      mesh_grid: { cols: 10, rows: 6 },
      physics: null,
      default_opacity: 1,
    },
    {
      id: 'eyebrow_l',
      name: 'Left Eyebrow',
      group: 'Head',
      parent: 'head',
      z_index: 70,
      file: 'layers/eyebrow_l.png',
      bbox: { x: 594, y: 366, width: 138, height: 42 },
      pivot: { x: 666, y: 387 },
      parallax: { yaw_x: 0.54, yaw_y: 0.02, pitch_x: 0.01, pitch_y: 0.54, depth_z: 0.54 },
      mask_by: null,
      mesh_grid: { cols: 8, rows: 4 },
      physics: null,
      default_opacity: 1,
    },
    {
      id: 'eyebrow_r',
      name: 'Right Eyebrow',
      group: 'Head',
      parent: 'head',
      z_index: 71,
      file: 'layers/eyebrow_r.png',
      bbox: { x: 822, y: 384, width: 144, height: 42 },
      pivot: { x: 894, y: 405 },
      parallax: { yaw_x: 0.54, yaw_y: -0.02, pitch_x: -0.01, pitch_y: 0.54, depth_z: 0.54 },
      mask_by: null,
      mesh_grid: { cols: 8, rows: 4 },
      physics: null,
      default_opacity: 1,
    },
    {
      id: 'mouth_inside',
      name: 'Mouth Inside',
      group: 'Mouth',
      parent: 'head',
      z_index: 72,
      file: 'layers/mouth_inside.png',
      bbox: { x: 726, y: 594, width: 84, height: 54 },
      pivot: { x: 765, y: 612 },
      parallax: { yaw_x: 0.58, yaw_y: 0, pitch_x: 0, pitch_y: 0.58, depth_z: 0.58 },
      mask_by: null,
      mesh_grid: { cols: 6, rows: 6 },
      physics: null,
      default_opacity: 0,
    },
    {
      id: 'mouth_lower_lip',
      name: 'Mouth Lower Lip',
      group: 'Mouth',
      parent: 'head',
      z_index: 73,
      file: 'layers/mouth_lower_lip.png',
      bbox: { x: 720, y: 600, width: 96, height: 48 },
      pivot: { x: 765, y: 612 },
      parallax: { yaw_x: 0.62, yaw_y: 0, pitch_x: 0, pitch_y: 0.62, depth_z: 0.62 },
      mask_by: null,
      mesh_grid: { cols: 8, rows: 4 },
      physics: null,
      default_opacity: 1,
    },
    {
      id: 'mouth_upper_lip',
      name: 'Mouth Upper Lip',
      group: 'Mouth',
      parent: 'head',
      z_index: 74,
      file: 'layers/mouth_upper_lip.png',
      bbox: { x: 720, y: 588, width: 96, height: 36 },
      pivot: { x: 765, y: 603 },
      parallax: { yaw_x: 0.64, yaw_y: 0, pitch_x: 0, pitch_y: 0.64, depth_z: 0.64 },
      mask_by: null,
      mesh_grid: { cols: 8, rows: 4 },
      physics: null,
      default_opacity: 1,
    },
    {
      id: 'hair_sidelock_l',
      name: 'Left Sidelock',
      group: 'Hair',
      parent: 'head',
      z_index: 80,
      file: 'layers/hair_sidelock_l.png',
      bbox: { x: 444, y: 372, width: 138, height: 1140 },
      pivot: { x: 546, y: 396 },
      parallax: { yaw_x: 0.34, yaw_y: 0.02, pitch_x: 0, pitch_y: 0.3, depth_z: 0.34 },
      mask_by: null,
      mesh_grid: { cols: 6, rows: 16 },
      physics: { joints: 5, stiffness: 0.42, damping: 0.84, gravity: 1.0, wind_weight: 0.9 },
      default_opacity: 1,
    },
    {
      id: 'hair_bangs_center',
      name: 'Center Bangs',
      group: 'Hair',
      parent: 'head',
      z_index: 88,
      file: 'layers/hair_bangs_center.png',
      bbox: { x: 576, y: 72, width: 408, height: 366 },
      pivot: { x: 780, y: 108 },
      parallax: { yaw_x: 0.42, yaw_y: 0, pitch_x: 0, pitch_y: 0.42, depth_z: 0.42 },
      mask_by: null,
      mesh_grid: { cols: 10, rows: 10 },
      physics: { joints: 3, stiffness: 0.68, damping: 0.84, gravity: 0.7, wind_weight: 0.5 },
      default_opacity: 1,
    },
  ];

  return {
    canvas_size: { width: 1500, height: 2388 },
    parallax_amplitude_px: { yaw_max_px: 54, pitch_max_px: 38 },
    layers,
  };
}

function getLayer(rig: RigData, id: string): RigLayerDef {
  const found = rig.layers.find((l) => l.id === id);
  if (!found) throw new Error(`Missing test layer ${id}`);
  return found;
}

describe('parallaxSolver', () => {
  const rig = makeTestRigData();
  const ctx = buildParallaxContext(rig);

  it('produces exact zero transform in neutral pose', () => {
    const pose = createDefaultRig25DPose();
    const nose = getLayer(rig, 'nose');
    const tr = solveLayerTransform(pose, nose, rig.canvas_size, ctx);

    expect(tr.tx).toBeCloseTo(0, 6);
    expect(tr.ty).toBeCloseTo(0, 6);
    expect(tr.rotation).toBeCloseTo(0, 6);
    expect(tr.scaleX).toBeCloseTo(1, 6);
    expect(tr.scaleY).toBeCloseTo(1, 6);
  });

  it('applies opposite yaw parallax for front features vs back hair and mirrors left/right cleanly', () => {
    const nose = getLayer(rig, 'nose');
    const backHair = getLayer(rig, 'bg_hair_back');

    const noseLeft = solveLayerTransform(QA_POSE_PRESETS.yaw_left, nose, rig.canvas_size, ctx);
    const noseRight = solveLayerTransform(QA_POSE_PRESETS.yaw_right, nose, rig.canvas_size, ctx);
    const backLeft = solveLayerTransform(QA_POSE_PRESETS.yaw_left, backHair, rig.canvas_size, ctx);
    const backRight = solveLayerTransform(QA_POSE_PRESETS.yaw_right, backHair, rig.canvas_size, ctx);

    // yaw_left (yaw = -25) -> nose shifts LEFT (tx < 0), bg_hair_back shifts RIGHT (tx > 0)
    expect(noseLeft.tx).toBeLessThan(-25);
    expect(backLeft.tx).toBeGreaterThan(10);

    // yaw_right (yaw = +25) -> nose shifts RIGHT (tx > 0), bg_hair_back shifts LEFT (tx < 0)
    expect(noseRight.tx).toBeGreaterThan(25);
    expect(backRight.tx).toBeLessThan(-10);

    // Magnitude is symmetric across left and right
    expect(Math.abs(noseLeft.tx)).toBeCloseTo(Math.abs(noseRight.tx), 2);
    expect(Math.abs(backLeft.tx)).toBeCloseTo(Math.abs(backRight.tx), 2);
  });

  it('foreshortens far eye on yaw and moves front features UP while back hair moves DOWN on pitch_up', () => {
    const eyeL = getLayer(rig, 'eye_white_l');
    const eyeR = getLayer(rig, 'eye_white_r');
    const nose = getLayer(rig, 'nose');
    const backHair = getLayer(rig, 'bg_hair_back');

    const eyeLRightYaw = solveLayerTransform(QA_POSE_PRESETS.yaw_right, eyeL, rig.canvas_size, ctx);
    const eyeRRightYaw = solveLayerTransform(QA_POSE_PRESETS.yaw_right, eyeR, rig.canvas_size, ctx);

    // Turning right (+25°) makes viewer-right eye the far eye -> narrower scaleX
    expect(eyeRRightYaw.scaleX).toBeLessThan(0.95);
    expect(eyeLRightYaw.scaleX).toBeGreaterThanOrEqual(1.0);

    // Looking up (pitch = +15°) shifts nose UP (ty < 0) and back hair DOWN (ty > 0)
    const noseUp = solveLayerTransform(QA_POSE_PRESETS.pitch_up, nose, rig.canvas_size, ctx);
    const backUp = solveLayerTransform(QA_POSE_PRESETS.pitch_up, backHair, rig.canvas_size, ctx);
    expect(noseUp.ty).toBeLessThan(-15);
    expect(backUp.ty).toBeGreaterThan(5);
  });

  it('splits roll smoothly across body (~5%), neck (~35%), and head (100%)', () => {
    const pose: Rig25DPose = { ...createDefaultRig25DPose(), roll: 20 };
    const bodyTr = solveLayerTransform(pose, getLayer(rig, 'body_torso'), rig.canvas_size, ctx);
    const neckTr = solveLayerTransform(pose, getLayer(rig, 'neck'), rig.canvas_size, ctx);
    const headTr = solveLayerTransform(pose, getLayer(rig, 'head_base'), rig.canvas_size, ctx);

    const fullRad = (20 * Math.PI) / 180;
    expect(bodyTr.rotation).toBeCloseTo(fullRad * 0.05, 4);
    expect(neckTr.rotation).toBeCloseTo(fullRad * 0.35, 4);
    expect(headTr.rotation).toBeCloseTo(fullRad, 4);
  });

  it('drives blush opacity and brow expression transforms cleanly', () => {
    const blushLayer = getLayer(rig, 'blush_overlay');
    const browL = getLayer(rig, 'eyebrow_l');
    const browR = getLayer(rig, 'eyebrow_r');

    const calmBlush = solveLayerTransform(QA_POSE_PRESETS.neutral, blushLayer, rig.canvas_size, ctx);
    const activeBlush = solveLayerTransform(
      { ...createDefaultRig25DPose(), expression: 'blush' },
      blushLayer,
      rig.canvas_size,
      ctx,
    );
    expect(calmBlush.opacity).toBe(0);
    expect(activeBlush.opacity).toBeGreaterThan(0.75);

    const sadPose: Rig25DPose = { ...createDefaultRig25DPose(), expression: 'melancholic' };
    const sadL = solveLayerTransform(sadPose, browL, rig.canvas_size, ctx);
    const sadR = solveLayerTransform(sadPose, browR, rig.canvas_size, ctx);
    // Symmetric inward sad tilt: left brow CCW (< 0), right brow CW (> 0)
    expect(sadL.rotation).toBeLessThan(-0.05);
    expect(sadR.rotation).toBeGreaterThan(0.05);
  });
});

describe('hairPhysics', () => {
  it('keeps root strictly pinned at (0, 0), displaces tip on head impulse, and settles with damping', () => {
    const chain = new HairPhysicsChain(
      'hair_sidelock_l',
      { joints: 5, stiffness: 0.42, damping: 0.84, gravity: 1.0, wind_weight: 0.0 },
      1100,
    );

    // Apply strong rightward velocity impulse for 0.12s -> hair should lag to the left (x < 0)
    let peakTipX = 0;
    for (let i = 0; i < 8; i++) {
      const offsets = chain.step(
        1 / 60,
        { x: 546, y: 396 },
        { vx: 1200, vy: 0, omega: 0, headRollRad: 0, yawNorm: 0 },
        i * 0.02,
      );
      expect(offsets[0].x).toBe(0);
      expect(offsets[0].y).toBe(0);
      if (Math.abs(offsets[4].x) > Math.abs(peakTipX)) {
        peakTipX = offsets[4].x;
      }
    }
    expect(peakTipX).toBeLessThan(-10);

    // Now stop head motion and allow damping to settle back toward 0
    for (let i = 0; i < 180; i++) {
      chain.step(
        1 / 60,
        { x: 546, y: 396 },
        { vx: 0, vy: 0, omega: 0, headRollRad: 0, yawNorm: 0 },
        0,
      );
    }
    const settled = chain.getOffsets();
    expect(settled[0].x).toBe(0);
    expect(settled[0].y).toBe(0);
    expect(Math.abs(settled[4].x)).toBeLessThan(Math.abs(peakTipX) * 0.1);
  });

  it('produces deterministic gravity-draped equilibrium in settle() and never outputs NaN on extreme dt', () => {
    const chain = new HairPhysicsChain(
      'hair_sidelock_l',
      { joints: 5, stiffness: 0.42, damping: 0.84, gravity: 1.0, wind_weight: 0.9 },
      1100,
    );

    // Edge cases: dt=0, negative dt, NaN dt, huge dt=25s
    chain.step(0, { x: 0, y: 0 }, { vx: 500, vy: 0, omega: 5 }, 0);
    chain.step(-0.5, { x: 0, y: 0 }, { vx: 500, vy: 0, omega: 5 }, 0);
    chain.step(Number.NaN, { x: Number.NaN, y: Number.NaN }, { vx: Number.NaN, vy: 0, omega: 0 }, Number.NaN);
    chain.step(25.0, { x: 100, y: 200 }, { vx: 99999, vy: -99999, omega: 100 }, 1.2);

    for (const pt of chain.getOffsets()) {
      expect(Number.isFinite(pt.x)).toBe(true);
      expect(Number.isFinite(pt.y)).toBe(true);
    }

    const tiltedPose: Rig25DPose = { ...createDefaultRig25DPose(), roll: 15 };
    const eq1 = chain.settle(tiltedPose).map((p) => ({ ...p }));
    const eq2 = chain.settle(tiltedPose).map((p) => ({ ...p }));

    expect(eq1[0]).toEqual({ x: 0, y: 0 });
    expect(eq1).toEqual(eq2);
    // Clockwise roll (+15°) drapes long sidelock toward negative head-local X (downward under gravity)
    expect(eq1[4].x).toBeLessThan(-5);
  });

  it('initializes chains for all physics layers via HairPhysicsSystem', () => {
    const rig = makeTestRigData();
    const sys = new HairPhysicsSystem(rig);

    expect(sys.hasChain('bg_hair_back')).toBe(true);
    expect(sys.hasChain('hair_sidelock_l')).toBe(true);
    expect(sys.hasChain('hair_bangs_center')).toBe(true);
    expect(sys.hasChain('head_base')).toBe(false);

    sys.settleAll(QA_POSE_PRESETS.yaw_right);
    const sidelockOffsets = sys.getOffsets('hair_sidelock_l');
    expect(sidelockOffsets).not.toBeNull();
    expect(sidelockOffsets![0]).toEqual({ x: 0, y: 0 });
  });
});

describe('meshDeformer', () => {
  const rig = makeTestRigData();
  const ctx = buildParallaxContext(rig);
  const anchors = buildSharedDeformAnchors(rig);

  it('creates exact vertex, UV, and triangle index counts for a subdivided grid', () => {
    const bbox = { x: 100, y: 200, width: 300, height: 400 };
    const buffers = createGridMeshBuffers(bbox, 8, 6);

    expect(buffers.vertexCount).toBe(9 * 7);
    expect(buffers.indexCount).toBe(8 * 6 * 6);
    expect(buffers.positions.length).toBe(buffers.vertexCount * 2);
    expect(buffers.uvs.length).toBe(buffers.vertexCount * 2);
    expect(buffers.indices.length).toBe(buffers.indexCount);

    // Top-left corner
    expect(buffers.positions[0]).toBeCloseTo(100, 5);
    expect(buffers.positions[1]).toBeCloseTo(200, 5);
    expect(buffers.uvs[0]).toBe(0);
    expect(buffers.uvs[1]).toBe(0);

    // Bottom-right corner
    const last = (buffers.vertexCount - 1) * 2;
    expect(buffers.positions[last]).toBeCloseTo(400, 5);
    expect(buffers.positions[last + 1]).toBeCloseTo(600, 5);
    expect(buffers.uvs[last]).toBe(1);
    expect(buffers.uvs[last + 1]).toBe(1);
  });

  it('preserves exact rest pixel positions in neutral pose', () => {
    const pose = QA_POSE_PRESETS.neutral;
    for (const id of ['head_base', 'eye_white_l', 'eyelash_upper_l', 'iris_l', 'mouth_upper_lip', 'neck']) {
      const layer = getLayer(rig, id);
      const buffers = createGridMeshBuffers(layer.bbox, layer.mesh_grid.cols, layer.mesh_grid.rows);
      const tr = solveLayerTransform(pose, layer, rig.canvas_size, ctx);
      deformLayerMesh(layer, buffers, pose, tr, anchors, null);

      for (let i = 0; i < buffers.positions.length; i++) {
        expect(buffers.positions[i]).toBeCloseTo(buffers.basePositions[i], 4);
      }
    }
  });

  it('collapses eye_white cleanly and lowers eyelash_upper smoothly on blink=1 (zero ghosting)', () => {
    expect(computeEyeOpenFactor(0)).toBeCloseTo(1, 5);
    expect(computeEyeOpenFactor(0.95)).toBe(0);
    expect(computeEyeOpenFactor(1)).toBe(0);

    const eyeWhite = getLayer(rig, 'eye_white_l');
    const lash = getLayer(rig, 'eyelash_upper_l');
    const ewBuf = createGridMeshBuffers(eyeWhite.bbox, eyeWhite.mesh_grid.cols, eyeWhite.mesh_grid.rows);
    const lashBuf = createGridMeshBuffers(lash.bbox, lash.mesh_grid.cols, lash.mesh_grid.rows);

    const blinkPose = QA_POSE_PRESETS.blink;
    deformLayerMesh(
      eyeWhite,
      ewBuf,
      blinkPose,
      solveLayerTransform(blinkPose, eyeWhite, rig.canvas_size, ctx),
      anchors,
      null,
    );
    deformLayerMesh(
      lash,
      lashBuf,
      blinkPose,
      solveLayerTransform(blinkPose, lash, rig.canvas_size, ctx),
      anchors,
      null,
    );

    // At blink=1, for every column ix of eye_white_l, top row y === bottom row y (0 aperture height!)
    const cols = ewBuf.cols + 1;
    const rows = ewBuf.rows + 1;
    for (let ix = 0; ix < cols; ix++) {
      const topY = ewBuf.positions[ix * 2 + 1];
      const botY = ewBuf.positions[((rows - 1) * cols + ix) * 2 + 1];
      expect(Math.abs(botY - topY)).toBeLessThan(0.01);
    }

    // Center of upper eyelash descended significantly toward closeY (~465px vs rest center ~402px)
    const lashCols = lashBuf.cols + 1;
    const midCol = Math.floor(lashCols / 2);
    const midRow = Math.floor((lashBuf.rows + 1) / 2);
    const midIdx = (midRow * lashCols + midCol) * 2;
    const restMidY = lashBuf.basePositions[midIdx + 1];
    const closedMidY = lashBuf.positions[midIdx + 1];
    expect(closedMidY - restMidY).toBeGreaterThan(45);
  });

  it('pins v=0 hair root strictly and bends v=1 tip along physics chain', () => {
    const sidelock = getLayer(rig, 'hair_sidelock_l');
    const buf = createGridMeshBuffers(sidelock.bbox, sidelock.mesh_grid.cols, sidelock.mesh_grid.rows);
    const pose = QA_POSE_PRESETS.neutral;
    const tr = solveLayerTransform(pose, sidelock, rig.canvas_size, ctx);

    const fakeJoints: Point2D[] = [
      { x: 0, y: 0 },
      { x: 8, y: -0.5 },
      { x: 24, y: -2.0 },
      { x: 46, y: -4.5 },
      { x: 72, y: -8.0 },
    ];

    const sampleRoot: Point2D = { x: 99, y: 99 };
    sampleHairChainOffset(fakeJoints, 0, sampleRoot);
    expect(sampleRoot).toEqual({ x: 0, y: 0 });

    deformLayerMesh(sidelock, buf, pose, tr, anchors, fakeJoints);

    const cols = buf.cols + 1;
    const rows = buf.rows + 1;

    // Top row (v=0) stays strictly pinned at rest coordinates
    for (let ix = 0; ix < cols; ix++) {
      expect(buf.positions[ix * 2]).toBeCloseTo(buf.basePositions[ix * 2], 4);
      expect(buf.positions[ix * 2 + 1]).toBeCloseTo(buf.basePositions[ix * 2 + 1], 4);
    }

    // Bottom center tip (v=1) bends right by ~72px
    const tipCenterIdx = ((rows - 1) * cols + Math.floor(cols / 2)) * 2;
    expect(buf.positions[tipCenterIdx] - buf.basePositions[tipCenterIdx]).toBeCloseTo(72, 1);
  });

  it('produces distinct mouth geometry across vowels A / I / U / E / O without crossing chin tip', () => {
    const mouthInside = getLayer(rig, 'mouth_inside');
    const mouthLower = getLayer(rig, 'mouth_lower_lip');
    const metrics: Record<VowelShape, { width: number; height: number; bottomY: number }> = {
      neutral: { width: 0, height: 0, bottomY: 0 },
      a: { width: 0, height: 0, bottomY: 0 },
      i: { width: 0, height: 0, bottomY: 0 },
      u: { width: 0, height: 0, bottomY: 0 },
      e: { width: 0, height: 0, bottomY: 0 },
      o: { width: 0, height: 0, bottomY: 0 },
    };

    for (const vowel of ['a', 'i', 'u', 'e', 'o'] as VowelShape[]) {
      const pose: Rig25DPose = {
        ...createDefaultRig25DPose(),
        mouthOpen: 0.92,
        vowel,
      };
      const buf = createGridMeshBuffers(
        mouthInside.bbox,
        mouthInside.mesh_grid.cols,
        mouthInside.mesh_grid.rows,
      );
      deformLayerMesh(
        mouthInside,
        buf,
        pose,
        solveLayerTransform(pose, mouthInside, rig.canvas_size, ctx),
        anchors,
        null,
      );

      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (let i = 0; i < buf.vertexCount; i++) {
        const x = buf.positions[i * 2];
        const y = buf.positions[i * 2 + 1];
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      metrics[vowel] = { width: maxX - minX, height: maxY - minY, bottomY: maxY };

      // Check lower lip stays cleanly above chin_tip (y=684)
      const lowerBuf = createGridMeshBuffers(
        mouthLower.bbox,
        mouthLower.mesh_grid.cols,
        mouthLower.mesh_grid.rows,
      );
      deformLayerMesh(
        mouthLower,
        lowerBuf,
        pose,
        solveLayerTransform(pose, mouthLower, rig.canvas_size, ctx),
        anchors,
        null,
      );
      const midLowerIdx = ((lowerBuf.rows) * (lowerBuf.cols + 1) + Math.floor((lowerBuf.cols + 1) / 2)) * 2;
      expect(lowerBuf.positions[midLowerIdx + 1]).toBeLessThan(684);
    }

    // Distinct shapes: I widest, U narrowest, A tallest, O taller than I, E wider than O
    expect(metrics.i.width).toBeGreaterThan(metrics.a.width);
    expect(metrics.a.width).toBeGreaterThan(metrics.o.width);
    expect(metrics.o.width).toBeGreaterThan(metrics.u.width);
    expect(metrics.a.height).toBeGreaterThan(metrics.o.height);
    expect(metrics.o.height).toBeGreaterThan(metrics.e.height);
    expect(metrics.e.height).toBeGreaterThan(metrics.i.height);
    expect(metrics.a.bottomY).toBeLessThan(670);
  });

  it('bridges neck smoothly from head base (v=0) to collar (v=1) under strong roll & yaw', () => {
    const neck = getLayer(rig, 'neck');
    const buf = createGridMeshBuffers(neck.bbox, neck.mesh_grid.cols, neck.mesh_grid.rows);
    const pose: Rig25DPose = { ...createDefaultRig25DPose(), yaw: 25, roll: 18 };
    const tr = solveLayerTransform(pose, neck, rig.canvas_size, ctx);

    deformLayerMesh(neck, buf, pose, tr, anchors, null);

    const cols = buf.cols + 1;
    const rows = buf.rows + 1;
    const midCol = Math.floor(cols / 2);

    // Top row moves more horizontally with head roll than bottom row anchored inside collar
    const topDx = buf.positions[midCol * 2] - buf.basePositions[midCol * 2];
    const botIdx = ((rows - 1) * cols + midCol) * 2;
    const botDx = buf.positions[botIdx] - buf.basePositions[botIdx];
    expect(Math.abs(topDx)).toBeGreaterThan(Math.abs(botDx));
  });

  it('translates iris cleanly with (eyeX, eyeY) gaze bounded inside sclera', () => {
    const iris = getLayer(rig, 'iris_l');
    const eyeWhite = getLayer(rig, 'eye_white_l');
    const buf = createGridMeshBuffers(iris.bbox, iris.mesh_grid.cols, iris.mesh_grid.rows);
    const gazePose: Rig25DPose = { ...createDefaultRig25DPose(), eyeX: 1.0, eyeY: 1.0 };
    const tr = solveLayerTransform(gazePose, iris, rig.canvas_size, ctx);

    deformLayerMesh(iris, buf, gazePose, tr, anchors, null);

    const centerIdx = (Math.floor((buf.rows + 1) / 2) * (buf.cols + 1) + Math.floor((buf.cols + 1) / 2)) * 2;
    const dx = buf.positions[centerIdx] - buf.basePositions[centerIdx];
    const dy = buf.positions[centerIdx + 1] - buf.basePositions[centerIdx + 1];

    // eyeX > 0 moves right (+X), eyeY > 0 moves up (-Y), bounded within sclera half-span
    expect(dx).toBeGreaterThan(10);
    expect(dx).toBeLessThan(eyeWhite.bbox.width * 0.25);
    expect(dy).toBeLessThan(-8);
    expect(Math.abs(dy)).toBeLessThan(eyeWhite.bbox.height * 0.25);
  });

  it('keeps hair_bangs_center crown sealed to head_base while tips swing forward on yaw', () => {
    const bangs = getLayer(rig, 'hair_bangs_center');
    const head = getLayer(rig, 'head_base');
    const bangsBuf = createGridMeshBuffers(bangs.bbox, bangs.mesh_grid.cols, bangs.mesh_grid.rows);
    const yawPose: Rig25DPose = { ...createDefaultRig25DPose(), yaw: 25 };

    const bangsTr = solveLayerTransform(yawPose, bangs, rig.canvas_size, ctx);
    const headTr = solveLayerTransform(yawPose, head, rig.canvas_size, ctx);
    deformLayerMesh(bangs, bangsBuf, yawPose, bangsTr, anchors, null);

    const cols = bangsBuf.cols + 1;
    const rows = bangsBuf.rows + 1;
    const midCol = Math.floor(cols / 2);

    const crownDx = bangsBuf.positions[midCol * 2] - bangsBuf.basePositions[midCol * 2];
    const tipIdx = ((rows - 1) * cols + midCol) * 2;
    const tipDx = bangsBuf.positions[tipIdx] - bangsBuf.basePositions[tipIdx];

    // Crown tracks head_base closely; tips advance further forward in yaw direction
    expect(Math.abs(crownDx - headTr.tx)).toBeLessThan(2.0);
    expect(tipDx).toBeGreaterThan(crownDx + 8);
  });

  it('locks bg_hair_back crown (v=0) to head_base on yaw/roll while keeping opposite parallax on lower back hair', () => {
    const backHair = getLayer(rig, 'bg_hair_back');
    const head = getLayer(rig, 'head_base');
    const backBuf = createGridMeshBuffers(backHair.bbox, backHair.mesh_grid.cols, backHair.mesh_grid.rows);
    const pose = QA_POSE_PRESETS.yaw_right;

    const backTr = solveLayerTransform(pose, backHair, rig.canvas_size, ctx);
    const headTr = solveLayerTransform(pose, head, rig.canvas_size, ctx);
    deformLayerMesh(backHair, backBuf, pose, backTr, anchors, null);

    const cols = backBuf.cols + 1;
    const rows = backBuf.rows + 1;
    const midCol = Math.floor(cols / 2);

    // Top crown row (v=0) moves WITH head_base crown (same sign + same rotation), zero step!
    const topBaseX = backBuf.basePositions[midCol * 2];
    const topBaseY = backBuf.basePositions[midCol * 2 + 1];
    const cosH = Math.cos(headTr.rotation);
    const sinH = Math.sin(headTr.rotation);
    const expectedCrownX =
      headTr.pivotX + ((topBaseX - headTr.pivotX) * cosH - (topBaseY - headTr.pivotY) * sinH) + headTr.tx;
    expect(backBuf.positions[midCol * 2]).toBeCloseTo(expectedCrownX, 2);

    // Lower back hair row (v=0.625, row 10 of 16) moves OPPOSITE to yaw_right (negative dx)
    const lowerRow = Math.floor(rows * 0.6);
    const lowerIdx = (lowerRow * cols + midCol) * 2;
    const lowerDx = backBuf.positions[lowerIdx] - backBuf.basePositions[lowerIdx];
    expect(lowerDx).toBeLessThan(-10);
  });

  it('curves gentle_smile into a parabolic smile arc without flat = dashes and lifts pitch_up clearly', () => {
    const pose = QA_POSE_PRESETS.pitch_up;
    const mouthInside = getLayer(rig, 'mouth_inside');
    const mouthUpper = getLayer(rig, 'mouth_upper_lip');
    const nose = getLayer(rig, 'nose');

    // mouth_inside stays hidden for subtle gentle_smile (mouthOpen=0.12)
    const insideTr = solveLayerTransform(pose, mouthInside, rig.canvas_size, ctx);
    expect(insideTr.opacity).toBe(0);

    // mouth_upper_lip outer corners lift higher (smaller Y) than center -> parabolic smile arc!
    const upperBuf = createGridMeshBuffers(mouthUpper.bbox, mouthUpper.mesh_grid.cols, mouthUpper.mesh_grid.rows);
    const upperTr = solveLayerTransform(pose, mouthUpper, rig.canvas_size, ctx);
    deformLayerMesh(mouthUpper, upperBuf, pose, upperTr, anchors, null);

    const cols = upperBuf.cols + 1;
    const midRow = Math.floor((upperBuf.rows + 1) / 2);
    const leftCornerY = upperBuf.positions[(midRow * cols + 0) * 2 + 1];
    const centerY = upperBuf.positions[(midRow * cols + Math.floor(cols / 2)) * 2 + 1];
    const rightCornerY = upperBuf.positions[(midRow * cols + (cols - 1)) * 2 + 1];
    expect(centerY - leftCornerY).toBeGreaterThan(8);
    expect(centerY - rightCornerY).toBeGreaterThan(8);

    // pitch_up (+15°) clearly lifts nose upward
    const noseTr = solveLayerTransform(pose, nose, rig.canvas_size, ctx);
    expect(noseTr.ty).toBeLessThan(-25);
  });

  it('fades eyelid_lower_l completely to 0 opacity at blink=1', () => {
    const lowerLid = getLayer(rig, 'eyelid_lower_l');
    const openTr = solveLayerTransform(QA_POSE_PRESETS.neutral, lowerLid, rig.canvas_size, ctx);
    const blinkTr = solveLayerTransform(QA_POSE_PRESETS.blink, lowerLid, rig.canvas_size, ctx);

    expect(openTr.opacity).toBeCloseTo(1, 5);
    expect(blinkTr.opacity).toBe(0);
  });
});

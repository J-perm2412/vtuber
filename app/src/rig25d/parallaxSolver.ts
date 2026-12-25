import {
  clamp,
  type LayerTransform25D,
  type Point2D,
  type Rig25DPose,
  type RigCanvasSize,
  type RigData,
  type RigLayerDef,
} from './types';

export interface ParallaxRigContext {
  bodyPivot: Point2D;
  neckPivot: Point2D;
  headPivot: Point2D;
  yawMaxPx: number;
  pitchMaxPx: number;
  /** Map from layer id to its side relative to head center (-1 = viewer's left, +1 = viewer's right, 0 = center) */
  sideSignById: Record<string, -1 | 0 | 1>;
}

const DEG_TO_RAD = Math.PI / 180;

/**
 * Derive shared skeletal pivots (body, neck, head), parallax amplitudes, and geometric
 * left/right side signs directly from rig_data.json layer bboxes and pivots.
 */
export function buildParallaxContext(rigData: RigData): ParallaxRigContext {
  const { width, height } = rigData.canvas_size;
  const byId = new Map<string, RigLayerDef>();
  for (const layer of rigData.layers) {
    byId.set(layer.id, layer);
  }

  const headLayer = byId.get('head_base');
  const neckLayer = byId.get('neck');
  const bodyLayer = byId.get('body_torso');

  const bodyPivot: Point2D = bodyLayer
    ? {
        x: bodyLayer.pivot.x,
        y: bodyLayer.pivot.y,
      }
    : { x: width * 0.5, y: height * 0.89 };

  const neckPivot: Point2D = neckLayer
    ? {
        x: neckLayer.pivot.x,
        y: neckLayer.pivot.y,
      }
    : { x: width * 0.514, y: height * 0.322 };

  const headPivot: Point2D = headLayer
    ? {
        x: headLayer.pivot.x,
        y: headLayer.pivot.y,
      }
    : { x: width * 0.514, y: height * 0.279 };

  const yawMaxPx = rigData.parallax_amplitude_px?.yaw_max_px ?? width * 0.036;
  const pitchMaxPx = rigData.parallax_amplitude_px?.pitch_max_px ?? height * 0.016;

  const sideSignById: Record<string, -1 | 0 | 1> = {};
  const centerTolerance = width * 0.015;
  for (const layer of rigData.layers) {
    const cx = layer.bbox.x + layer.bbox.width * 0.5;
    const dx = cx - headPivot.x;
    if (Math.abs(dx) <= centerTolerance) {
      sideSignById[layer.id] = 0;
    } else {
      sideSignById[layer.id] = dx < 0 ? -1 : 1;
    }
  }

  return {
    bodyPivot,
    neckPivot,
    headPivot,
    yawMaxPx,
    pitchMaxPx,
    sideSignById,
  };
}

function getFallbackContext(canvasSize: RigCanvasSize): ParallaxRigContext {
  return {
    bodyPivot: { x: canvasSize.width * 0.512, y: canvasSize.height * 0.892 },
    neckPivot: { x: canvasSize.width * 0.514, y: canvasSize.height * 0.322 },
    headPivot: { x: canvasSize.width * 0.514, y: canvasSize.height * 0.279 },
    yawMaxPx: canvasSize.width * 0.036,
    pitchMaxPx: canvasSize.height * 0.016,
    sideSignById: {},
  };
}

function getLayerSideSign(
  layer: RigLayerDef,
  ctx: ParallaxRigContext,
  canvasSize: RigCanvasSize,
): -1 | 0 | 1 {
  const cached = ctx.sideSignById[layer.id];
  if (cached !== undefined) return cached;
  const cx = layer.bbox.x + layer.bbox.width * 0.5;
  const dx = cx - ctx.headPivot.x;
  if (Math.abs(dx) <= canvasSize.width * 0.015) return 0;
  return dx < 0 ? -1 : 1;
}

/**
 * Convert a manifest parallax weight into canvas pixels at full normalized angle (= 1.0).
 * Matches layer_manifest.json convention:
 *   dx = (yaw/30) * yaw_max_px * yaw_x + (pitch/20) * pitch_max_px * pitch_x
 *   dy = (yaw/30) * yaw_max_px * yaw_y - (pitch/20) * pitch_max_px * pitch_y
 */
function resolveParallaxPixels(
  weight: number,
  depthZ: number,
  amplitudePx: number,
  maxAbsPx: number,
  allowDepthFallback: boolean,
): number {
  let px: number;
  const absW = Math.abs(weight);
  if (absW > 3.0) {
    px = weight;
  } else if (absW < 0.0001 && allowDepthFallback) {
    px = depthZ * amplitudePx;
  } else {
    px = weight * amplitudePx;
  }
  return clamp(px, -maxAbsPx, maxAbsPx);
}

function isBodyLayer(layer: RigLayerDef): boolean {
  return (
    layer.id === 'body_torso' ||
    layer.id === 'arm_l' ||
    layer.id === 'arm_r' ||
    (layer.group === 'Body' && layer.id !== 'neck')
  );
}

function isBackHairLayer(layer: RigLayerDef): boolean {
  return layer.id === 'bg_hair_back';
}

function isEarLayer(layer: RigLayerDef): boolean {
  return layer.id === 'ear_l' || layer.id === 'ear_r';
}

function isEyeFamilyLayer(layer: RigLayerDef): boolean {
  return (
    layer.group === 'Eyes' ||
    layer.id.startsWith('eye_') ||
    layer.id.startsWith('iris_') ||
    layer.id.startsWith('eyelid_') ||
    layer.id.startsWith('eyelash_')
  );
}

function isEyebrowLayer(layer: RigLayerDef): boolean {
  return layer.id === 'eyebrow_l' || layer.id === 'eyebrow_r';
}

function isBangsLayer(layer: RigLayerDef): boolean {
  return layer.id.startsWith('hair_bangs');
}

function isSidelockLayer(layer: RigLayerDef): boolean {
  return layer.id.startsWith('hair_sidelock');
}

function getBlinkForSide(pose: Rig25DPose, sideSign: -1 | 0 | 1, layerId: string): number {
  if (sideSign < 0) return clamp(pose.blinkLeft, 0, 1);
  if (sideSign > 0) return clamp(pose.blinkRight, 0, 1);
  if (layerId.endsWith('_l')) return clamp(pose.blinkLeft, 0, 1);
  if (layerId.endsWith('_r')) return clamp(pose.blinkRight, 0, 1);
  return clamp((pose.blinkLeft + pose.blinkRight) * 0.5, 0, 1);
}

/**
 * Pure 2.5D XYZ pseudo-3D parallax and skeletal transform solver.
 *
 * Coordinate system (viewer_space):
 * - Screen/canvas +X right, +Y down.
 * - pose.yaw < 0 -> turn toward viewer's left; pose.yaw > 0 -> turn toward viewer's right.
 * - pose.pitch > 0 -> look up (front features shift -Y up, back hair/ears shift +Y down).
 * - pose.roll > 0 -> tilt clockwise around neck/head pivot.
 */
export function solveLayerTransform(
  pose: Rig25DPose,
  layer: RigLayerDef,
  canvasSize: RigCanvasSize,
  context?: ParallaxRigContext,
): LayerTransform25D {
  const ctx = context ?? getFallbackContext(canvasSize);
  const { width, height } = canvasSize;

  const yawDeg = clamp(pose.yaw, -35, 35);
  const pitchDeg = clamp(pose.pitch, -25, 25);
  const rollDeg = clamp(pose.roll, -25, 25);

  const yawNorm = yawDeg / 30; // ±1.0 at ±30°
  const pitchNorm = pitchDeg / 20; // ±1.0 at ±20°
  const rollRad = rollDeg * DEG_TO_RAD;
  const breathing = clamp(pose.breathing ?? 0, 0, 1);
  const browLiftInput = clamp(pose.browLift ?? 0, -1, 1);
  const sideSign = getLayerSideSign(layer, ctx, canvasSize);

  // 1. Body base motion (subtle ~5% roll lean + manifest-consistent 0.04 yaw weight + breathing rise)
  const bodyTx = yawNorm * ctx.yawMaxPx * 0.04;
  const bodyTy = -breathing * height * 0.0045;
  const bodyRot = rollRad * 0.05;

  // 2. Neck kinematic bridge (35% roll split, keeps head seated smoothly on collar)
  const neckRot = rollRad * 0.35;
  const neckDxFromBody = ctx.neckPivot.x - ctx.bodyPivot.x;
  const neckDyFromBody = ctx.neckPivot.y - ctx.bodyPivot.y;
  const cosBody = Math.cos(bodyRot);
  const sinBody = Math.sin(bodyRot);
  const neckAnchorTx =
    bodyTx + (neckDxFromBody * cosBody - neckDyFromBody * sinBody - neckDxFromBody);
  const neckAnchorTy =
    bodyTy + (neckDxFromBody * sinBody + neckDyFromBody * cosBody - neckDyFromBody);

  // Head pivot rides on top of the tilted neck arc so chin never tears from neck
  const headDxFromNeck = ctx.headPivot.x - ctx.neckPivot.x;
  const headDyFromNeck = ctx.headPivot.y - ctx.neckPivot.y;
  const cosNeck = Math.cos(neckRot);
  const sinNeck = Math.sin(neckRot);
  const headOriginTx =
    neckAnchorTx + (headDxFromNeck * cosNeck - headDyFromNeck * sinNeck - headDxFromNeck);
  const headOriginTy =
    neckAnchorTy + (headDxFromNeck * sinNeck + headDyFromNeck * cosNeck - headDyFromNeck);

  const headTotalRot = rollRad;

  // Unified crown transform shared by head_base, bangs crown (v=0), bg_hair_back crown (v=0..0.16),
  // and neck top bridge (v=0) so ZERO crown steps or neck/forehead seams can ever appear!
  const yawMaxPx = ctx.yawMaxPx;
  const effectivePitchMaxPx = ctx.pitchMaxPx * 1.48;
  const headCrownTx = headOriginTx + clamp(0.16 * yawMaxPx * yawNorm, -width * 0.01, width * 0.01);
  const headCrownTy =
    headOriginTy + clamp(-0.22 * effectivePitchMaxPx * pitchNorm, -height * 0.012, height * 0.012);
  const headCrownRotation = headTotalRot;

  // Base opacity from layer definition
  let opacity = layer.default_opacity ?? 1;

  // --- BODY LAYERS ---
  if (isBodyLayer(layer)) {
    let tx = bodyTx;
    let ty = bodyTy;
    let rot = bodyRot;
    let scaleX = 1;
    let scaleY = 1 + breathing * 0.004;

    if (layer.id === 'arm_l' || layer.id === 'arm_r') {
      tx += yawNorm * width * 0.002;
      rot = rollRad * 0.08 + yawNorm * 0.01;
      if (sideSign !== 0) {
        scaleX = 1 - sideSign * yawNorm * 0.022;
      }
    }

    return {
      tx,
      ty,
      rotation: rot,
      scaleX,
      scaleY,
      pivotX: layer.id === 'body_torso' ? ctx.bodyPivot.x : layer.pivot.x,
      pivotY: layer.id === 'body_torso' ? ctx.bodyPivot.y : layer.pivot.y,
      opacity,
      yawNorm,
      pitchNorm,
      neckTopTx: headCrownTx,
      neckTopTy: headCrownTy,
      neckTopRotation: headCrownRotation,
      headCrownTx,
      headCrownTy,
      headCrownRotation,
    };
  }

  // --- NECK LAYER ---
  if (layer.id === 'neck') {
    return {
      tx: neckAnchorTx,
      ty: neckAnchorTy,
      rotation: neckRot,
      scaleX: 1,
      scaleY: 1,
      pivotX: ctx.neckPivot.x,
      pivotY: ctx.neckPivot.y,
      opacity,
      yawNorm,
      pitchNorm,
      neckTopTx: headCrownTx,
      neckTopTy: headCrownTy,
      neckTopRotation: headCrownRotation,
      headCrownTx,
      headCrownTy,
      headCrownRotation,
    };
  }

  // --- HEAD / FACE / EYES / MOUTH / HAIR LAYERS ---
  const maxYawPx = width * 0.045;
  const maxPitchPx = height * 0.032;

  const p = layer.parallax;
  const dxFromYaw = resolveParallaxPixels(p.yaw_x, p.depth_z, yawMaxPx, maxYawPx, true) * yawNorm;
  const dxFromPitch =
    resolveParallaxPixels(p.pitch_x, 0, effectivePitchMaxPx, maxPitchPx, false) * pitchNorm;
  let parallaxDx = dxFromYaw + dxFromPitch;

  // Enforce negative yaw parallax sign for back layers (depth_z < 0)
  if (p.depth_z < -0.05 && Math.sign(dxFromYaw) === Math.sign(yawNorm) && yawNorm !== 0) {
    parallaxDx = -Math.abs(dxFromYaw) * Math.sign(yawNorm) + dxFromPitch;
  }

  // Manifest formula: dy = (yaw/30)*yaw_max_px*yaw_y - (pitch/20)*effectivePitchMaxPx*pitch_y
  const dyFromYaw = resolveParallaxPixels(p.yaw_y, 0, yawMaxPx, maxPitchPx, false) * yawNorm;
  const pitchYWeight =
    Math.abs(p.pitch_y) > 0.0001
      ? resolveParallaxPixels(p.pitch_y, p.depth_z, effectivePitchMaxPx, maxPitchPx, true)
      : p.depth_z * effectivePitchMaxPx;
  let parallaxDy = dyFromYaw - pitchYWeight * pitchNorm;

  // Ensure positive pitch moves front layers UP (-Y) and back layers DOWN (+Y)
  if (p.depth_z < -0.05 && pitchNorm !== 0 && Math.sign(-pitchYWeight * pitchNorm) !== Math.sign(pitchNorm)) {
    parallaxDy = dyFromYaw + Math.abs(pitchYWeight) * pitchNorm;
  }

  let tx = headOriginTx + parallaxDx;
  let ty = headOriginTy + parallaxDy;
  let rotation = headTotalRot;
  let scaleX = 1;
  let scaleY = 1;

  // Head group rotates around headPivot
  let pivotX = ctx.headPivot.x;
  let pivotY = ctx.headPivot.y;

  // Layer-specific 2.5D refinements
  if (isBackHairLayer(layer)) {
    // Mid/lower back hair shifts clearly opposite to yaw/pitch while top crown (v=0..0.16)
    // locks smoothly to headCrownTx/Ty/Rotation in meshDeformer so zero crown step ever appears!
    const minOppositeYawPx = yawMaxPx * 0.45;
    if (Math.abs(parallaxDx) < minOppositeYawPx * Math.abs(yawNorm) && yawNorm !== 0) {
      parallaxDx = -Math.sign(yawNorm) * minOppositeYawPx * Math.abs(yawNorm);
    }
    tx = headOriginTx + clamp(parallaxDx, -width * 0.032, width * 0.032);
    ty = headOriginTy + clamp(parallaxDy, -height * 0.022, height * 0.022);
    rotation = headTotalRot * 0.72;
    pivotX = ctx.headPivot.x;
    pivotY = ctx.headPivot.y;
  } else if (isEarLayer(layer)) {
    // Far ear tucks smoothly behind head contour during yaw; near ear reveals slightly
    const farFactor = sideSign * yawNorm;
    if (farFactor > 0) {
      scaleX = 1 - clamp(farFactor * 0.34, 0, 0.42);
      tx -= sideSign * farFactor * width * 0.007;
    } else {
      scaleX = 1 + clamp(-farFactor * 0.08, 0, 0.1);
    }
    pivotX = ctx.headPivot.x;
    pivotY = ctx.headPivot.y;
  } else if (layer.id === 'head_base') {
    tx = headCrownTx;
    ty = headCrownTy;
  } else if (layer.id === 'blush_overlay') {
    switch (pose.expression) {
      case 'blush':
        opacity = 0.85;
        break;
      case 'gentle_smile':
        opacity = 0.28;
        break;
      case 'surprised':
        opacity = 0.16;
        break;
      case 'melancholic':
        opacity = 0.08;
        break;
      case 'calm':
      default:
        opacity = 0.0;
        break;
    }
  } else if (isEyeFamilyLayer(layer)) {
    const farFactor = sideSign * yawNorm;
    if (farFactor > 0) {
      scaleX = 1 - clamp(farFactor * 0.11, 0, 0.14);
      tx -= sideSign * farFactor * width * 0.0025;
    } else if (farFactor < 0) {
      scaleX = 1 + clamp(-farFactor * 0.02, 0, 0.03);
    }
    scaleY = 1 - Math.abs(pitchNorm) * 0.035;

    const eyeBlink = getBlinkForSide(pose, sideSign, layer.id);
    if (pose.expression === 'surprised' && eyeBlink < 0.25) {
      scaleY += (1 - eyeBlink / 0.25) * 0.06;
    }
    if (layer.id.startsWith('eyelid_lower_')) {
      // Smoothly fade lower eyelid line/shadow completely to 0 as eye closes (blink > 0.45 -> 0 by 0.85)
      // so closed upper eyelash sits over spotless VN skin with zero gray fuzz!
      const lowerVis = eyeBlink <= 0.45 ? 1 : clamp((0.85 - eyeBlink) / 0.4, 0, 1);
      opacity = (layer.default_opacity ?? 1) * lowerVis;
    }
    pivotX = ctx.headPivot.x;
    pivotY = ctx.headPivot.y;
  } else if (isEyebrowLayer(layer)) {
    const farFactor = sideSign * yawNorm;
    if (farFactor > 0) {
      scaleX = 1 - clamp(farFactor * 0.1, 0, 0.13);
      tx -= sideSign * farFactor * width * 0.0025;
    }

    const eyeBlink = getBlinkForSide(pose, sideSign, layer.id);
    let exprLift = 0;
    let exprTiltRad = 0;
    switch (pose.expression) {
      case 'surprised':
        exprLift = 0.55;
        exprTiltRad = -sideSign * 0.035;
        break;
      case 'gentle_smile':
        exprLift = 0.18;
        exprTiltRad = -sideSign * 0.025;
        break;
      case 'blush':
        exprLift = -0.04;
        exprTiltRad = sideSign * 0.055;
        break;
      case 'melancholic':
        exprLift = 0.1;
        exprTiltRad = sideSign * 0.11;
        break;
      case 'calm':
      default:
        break;
    }

    const totalLift = clamp(browLiftInput + exprLift - eyeBlink * 0.28, -1, 1.2);
    ty -= totalLift * height * 0.0065;
    rotation = headTotalRot + exprTiltRad;
    pivotX = ctx.headPivot.x;
    pivotY = ctx.headPivot.y;
  } else if (layer.id === 'nose') {
    scaleY = 1 - pitchNorm * 0.06;
  } else if (layer.group === 'Mouth' || layer.id.startsWith('mouth_')) {
    scaleX = 1 - Math.abs(yawNorm) * 0.07;
    const open = clamp(pose.mouthOpen, 0, 1);
    if (layer.id === 'mouth_inside') {
      // Keep gentle_smile closed/delicate for small mouthOpen (<= 0.18) so lips never form flat '=' dashes
      const openFloor = pose.expression === 'gentle_smile' ? 0.18 : 0.025;
      opacity = open <= openFloor ? 0 : clamp((open - openFloor) / 0.14, 0, 1);
    } else if (layer.id === 'mouth_lower_lip' && pose.expression === 'gentle_smile' && open <= 0.2) {
      // Soften lower lip shadow on subtle gentle_smile so the curved smile line reads cohesively
      opacity = (layer.default_opacity ?? 1) * 0.42;
    }
  } else if (isBangsLayer(layer)) {
    // Anchor crown identically to head_base; extra tip parallax is applied along v in meshDeformer
    tx = headCrownTx;
    ty = headCrownTy;
  } else if (isSidelockLayer(layer)) {
    const farFactor = sideSign * yawNorm;
    if (farFactor > 0) {
      scaleX = 1 - clamp(farFactor * 0.08, 0, 0.12);
    }
    tx = headOriginTx + clamp(parallaxDx * 0.72, -width * 0.014, width * 0.014);
    ty = headCrownTy + clamp((parallaxDy - (headCrownTy - headOriginTy)) * 0.45, -height * 0.008, height * 0.008);
  }

  return {
    tx,
    ty,
    rotation,
    scaleX,
    scaleY,
    pivotX,
    pivotY,
    opacity: clamp(opacity, 0, 1),
    yawNorm,
    pitchNorm,
    neckTopTx: headCrownTx,
    neckTopTy: headCrownTy,
    neckTopRotation: headCrownRotation,
    headCrownTx,
    headCrownTy,
    headCrownRotation,
  };
}

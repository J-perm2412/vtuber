import {
  clamp,
  lerp,
  type LayerTransform25D,
  type Point2D,
  type Rig25DPose,
  type RigBBox,
  type RigData,
  type RigLayerDef,
  type VowelShape,
} from './types';

export interface LayerMeshBuffers {
  readonly cols: number;
  readonly rows: number;
  readonly vertexCount: number;
  readonly indexCount: number;
  /** Immutable rest-pose vertex positions in full-canvas pixels (interleaved x, y) */
  readonly basePositions: Float32Array;
  /** Mutable deformed vertex positions in full-canvas pixels (interleaved x, y) */
  readonly positions: Float32Array;
  /** Normalized texture UV coordinates [0..1] (interleaved u, v) */
  readonly uvs: Float32Array;
  /** Triangle list vertex indices */
  readonly indices: Uint32Array;
}

export interface SharedDeformAnchors {
  eyeWhiteLeft?: RigBBox;
  eyeWhiteRight?: RigBBox;
  mouthAnchor?: RigBBox;
  headBBox?: RigBBox;
  neckBBox?: RigBBox;
  canvasWidth: number;
  canvasHeight: number;
}

export interface VowelDeformProfile {
  widthScale: number;
  heightScale: number;
  upperLift: number;
  lowerDrop: number;
  cornerLift: number;
}

export const VOWEL_PROFILES: Record<VowelShape, VowelDeformProfile> = {
  neutral: {
    widthScale: 0.96,
    heightScale: 0.7,
    upperLift: 0.12,
    lowerDrop: 0.42,
    cornerLift: 0.0,
  },
  a: {
    widthScale: 1.16,
    heightScale: 1.12,
    upperLift: 0.2,
    lowerDrop: 0.64,
    cornerLift: 0.04,
  },
  i: {
    widthScale: 1.34,
    heightScale: 0.48,
    upperLift: 0.1,
    lowerDrop: 0.3,
    cornerLift: 0.24,
  },
  u: {
    widthScale: 0.58,
    heightScale: 0.64,
    upperLift: 0.14,
    lowerDrop: 0.4,
    cornerLift: -0.06,
  },
  e: {
    widthScale: 1.12,
    heightScale: 0.76,
    upperLift: 0.16,
    lowerDrop: 0.48,
    cornerLift: 0.16,
  },
  o: {
    widthScale: 0.74,
    heightScale: 1.02,
    upperLift: 0.18,
    lowerDrop: 0.58,
    cornerLift: -0.04,
  },
};

/**
 * Extract shared anatomical reference bboxes (eyes, mouth, head, neck) from RigData
 * so coupled layers (sclera + iris + lashes, upper/lower lips + mouth cavity) deform in exact lockstep.
 */
export function buildSharedDeformAnchors(rigData: RigData): SharedDeformAnchors {
  const byId = new Map<string, RigLayerDef>();
  for (const l of rigData.layers) {
    byId.set(l.id, l);
  }

  const eyeWhiteL = byId.get('eye_white_l')?.bbox;
  const eyeWhiteR = byId.get('eye_white_r')?.bbox;
  const headLayer = byId.get('head_base');
  const headCenterX = headLayer
    ? headLayer.bbox.x + headLayer.bbox.width * 0.5
    : rigData.canvas_size.width * 0.5;

  // Map geometric viewer-left / viewer-right eye bboxes cleanly regardless of _l/_r naming convention
  let eyeWhiteLeft = eyeWhiteL;
  let eyeWhiteRight = eyeWhiteR;
  if (eyeWhiteL && eyeWhiteR) {
    const cxL = eyeWhiteL.x + eyeWhiteL.width * 0.5;
    const cxR = eyeWhiteR.x + eyeWhiteR.width * 0.5;
    if (cxL > cxR) {
      eyeWhiteLeft = eyeWhiteR;
      eyeWhiteRight = eyeWhiteL;
    }
  } else if (eyeWhiteL && !eyeWhiteR) {
    if (eyeWhiteL.x + eyeWhiteL.width * 0.5 > headCenterX) {
      eyeWhiteRight = eyeWhiteL;
      eyeWhiteLeft = undefined;
    }
  }

  const mouthInside = byId.get('mouth_inside')?.bbox;
  const mouthUpper = byId.get('mouth_upper_lip')?.bbox;
  const mouthLower = byId.get('mouth_lower_lip')?.bbox;

  let mouthAnchor: RigBBox | undefined = mouthInside ?? mouthUpper ?? mouthLower;
  if (mouthInside && mouthUpper) {
    const minX = Math.min(mouthInside.x, mouthUpper.x, mouthLower?.x ?? mouthUpper.x);
    const minY = Math.min(mouthInside.y, mouthUpper.y, mouthLower?.y ?? mouthUpper.y);
    const maxX = Math.max(
      mouthInside.x + mouthInside.width,
      mouthUpper.x + mouthUpper.width,
      mouthLower ? mouthLower.x + mouthLower.width : mouthUpper.x + mouthUpper.width,
    );
    const maxY = Math.max(
      mouthInside.y + mouthInside.height,
      mouthUpper.y + mouthUpper.height,
      mouthLower ? mouthLower.y + mouthLower.height : mouthUpper.y + mouthUpper.height,
    );
    mouthAnchor = {
      x: minX,
      y: minY,
      width: Math.max(1, maxX - minX),
      height: Math.max(1, maxY - minY),
    };
  }

  return {
    eyeWhiteLeft,
    eyeWhiteRight,
    mouthAnchor,
    headBBox: headLayer?.bbox,
    neckBBox: byId.get('neck')?.bbox,
    canvasWidth: rigData.canvas_size.width,
    canvasHeight: rigData.canvas_size.height,
  };
}

/**
 * Create a subdivided triangulated grid mesh for a layer's bbox and (cols, rows) subdivisions.
 * Allocates all typed arrays once; subsequent deformation mutates `positions` in place.
 */
export function createGridMeshBuffers(bbox: RigBBox, cols: number, rows: number): LayerMeshBuffers {
  const safeCols = Math.max(1, Math.round(cols));
  const safeRows = Math.max(1, Math.round(rows));
  const vertCols = safeCols + 1;
  const vertRows = safeRows + 1;
  const vertexCount = vertCols * vertRows;
  const indexCount = safeCols * safeRows * 6;

  const basePositions = new Float32Array(vertexCount * 2);
  const positions = new Float32Array(vertexCount * 2);
  const uvs = new Float32Array(vertexCount * 2);
  const indices = new Uint32Array(indexCount);

  let vi = 0;
  for (let iy = 0; iy < vertRows; iy++) {
    const v = iy / safeRows;
    const py = bbox.y + v * bbox.height;
    for (let ix = 0; ix < vertCols; ix++) {
      const u = ix / safeCols;
      const px = bbox.x + u * bbox.width;
      const offset = vi * 2;
      basePositions[offset] = px;
      basePositions[offset + 1] = py;
      positions[offset] = px;
      positions[offset + 1] = py;
      uvs[offset] = u;
      uvs[offset + 1] = v;
      vi++;
    }
  }

  let ii = 0;
  for (let iy = 0; iy < safeRows; iy++) {
    for (let ix = 0; ix < safeCols; ix++) {
      const tl = iy * vertCols + ix;
      const tr = tl + 1;
      const bl = (iy + 1) * vertCols + ix;
      const br = bl + 1;

      indices[ii++] = tl;
      indices[ii++] = tr;
      indices[ii++] = br;
      indices[ii++] = tl;
      indices[ii++] = br;
      indices[ii++] = bl;
    }
  }

  return {
    cols: safeCols,
    rows: safeRows,
    vertexCount,
    indexCount,
    basePositions,
    positions,
    uvs,
    indices,
  };
}

/**
 * Smooth Catmull-Rom evaluation along a physics joint offset chain for normalized t in [0, 1].
 * Strictly returns (0, 0) at t = 0 when jointOffsets[0] = (0, 0).
 */
export function sampleHairChainOffset(
  jointOffsets: readonly Point2D[],
  t: number,
  out: Point2D,
): void {
  const n = jointOffsets.length;
  if (n === 0 || t <= 0) {
    out.x = 0;
    out.y = 0;
    return;
  }
  if (n === 1) {
    out.x = jointOffsets[0].x * clamp(t, 0, 1);
    out.y = jointOffsets[0].y * clamp(t, 0, 1);
    return;
  }

  const clampedT = clamp(t, 0, 1);
  if (clampedT >= 1) {
    out.x = jointOffsets[n - 1].x;
    out.y = jointOffsets[n - 1].y;
    return;
  }

  const scaled = clampedT * (n - 1);
  const seg = Math.min(n - 2, Math.floor(scaled));
  const f = scaled - seg;

  const p0 = jointOffsets[Math.max(0, seg - 1)];
  const p1 = jointOffsets[seg];
  const p2 = jointOffsets[Math.min(n - 1, seg + 1)];
  const p3 = jointOffsets[Math.min(n - 1, seg + 2)];

  const f2 = f * f;
  const f3 = f2 * f;

  // Standard centripetal-like Catmull-Rom spline (exact at control knots p1, p2)
  out.x =
    0.5 *
    (2 * p1.x +
      (-p0.x + p2.x) * f +
      (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * f2 +
      (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * f3);
  out.y =
    0.5 *
    (2 * p1.y +
      (-p0.y + p2.y) * f +
      (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * f2 +
      (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * f3);
}

/**
 * Compute smooth open factor [0..1] for eye sclera / iris given blink [0..1].
 * Reaches exact 0 for blink >= 0.95 so zero eye ghosting can occur.
 */
export function computeEyeOpenFactor(blink: number): number {
  const b = clamp(blink, 0, 1);
  if (b >= 0.95) return 0;
  const normalized = b / 0.95;
  return clamp(1 - Math.pow(normalized, 0.88), 0, 1);
}

function resolveSideEyeContext(
  layer: RigLayerDef,
  pose: Rig25DPose,
  anchors: SharedDeformAnchors,
): { blink: number; eyeWhiteBBox: RigBBox; sideSign: -1 | 1 } {
  const headCenterX = anchors.headBBox
    ? anchors.headBBox.x + anchors.headBBox.width * 0.5
    : anchors.canvasWidth * 0.5;
  const cx = layer.bbox.x + layer.bbox.width * 0.5;
  const isViewerLeft = cx < headCenterX;
  const sideSign: -1 | 1 = isViewerLeft ? -1 : 1;
  const blink = isViewerLeft ? clamp(pose.blinkLeft, 0, 1) : clamp(pose.blinkRight, 0, 1);
  const eyeWhiteBBox =
    (isViewerLeft ? anchors.eyeWhiteLeft : anchors.eyeWhiteRight) ?? layer.bbox;

  return { blink, eyeWhiteBBox, sideSign };
}

const tempHairOffset: Point2D = { x: 0, y: 0 };
const tempHairPrev: Point2D = { x: 0, y: 0 };
const tempHairNext: Point2D = { x: 0, y: 0 };

/**
 * Mutate `buffers.positions` in-place to apply:
 * 1. Layer-specific anatomical mesh deformation (blink, iris gaze, mouth vowels,
 *    face perspective warp, hair physics spline bend, neck-to-head seam bridge, breathing).
 * 2. Hierarchical 2.5D rigid + parallax transform from `parallaxSolver`.
 */
export function deformLayerMesh(
  layer: RigLayerDef,
  buffers: LayerMeshBuffers,
  pose: Rig25DPose,
  transform: LayerTransform25D,
  anchors: SharedDeformAnchors,
  hairJointOffsets?: readonly Point2D[] | null,
): void {
  const { basePositions, positions, uvs, vertexCount } = buffers;
  const bbox = layer.bbox;
  const id = layer.id;

  const isEyeWhite = id === 'eye_white_l' || id === 'eye_white_r';
  const isIris = id === 'iris_l' || id === 'iris_r';
  const isEyelashUpper = id === 'eyelash_upper_l' || id === 'eyelash_upper_r';
  const isEyelidLower = id === 'eyelid_lower_l' || id === 'eyelid_lower_r';
  const isEyeFamily = isEyeWhite || isIris || isEyelashUpper || isEyelidLower;
  const isMouthInside = id === 'mouth_inside';
  const isMouthUpper = id === 'mouth_upper_lip';
  const isMouthLower = id === 'mouth_lower_lip';
  const isMouthFamily = isMouthInside || isMouthUpper || isMouthLower;
  const isHeadBase = id === 'head_base';
  const isBlush = id === 'blush_overlay';
  const isBangs = id.startsWith('hair_bangs');
  const isSidelock = id.startsWith('hair_sidelock');
  const isBackHair = id === 'bg_hair_back';
  const isNeck = id === 'neck';
  const isBodyTorso = id === 'body_torso';

  const yawNorm = transform.yawNorm;
  const pitchNorm = transform.pitchNorm;
  const mouthOpen = clamp(pose.mouthOpen, 0, 1);
  const breathing = clamp(pose.breathing ?? 0, 0, 1);

  // Precompute eye-family shared metrics
  const eyeCtx = isEyeFamily ? resolveSideEyeContext(layer, pose, anchors) : null;
  const eyeCloseY = eyeCtx ? eyeCtx.eyeWhiteBBox.y + eyeCtx.eyeWhiteBBox.height * 0.72 : 0;
  const eyeOpenFactor = eyeCtx ? computeEyeOpenFactor(eyeCtx.blink) : 1;

  // Precompute mouth-family shared metrics
  const vowelProfile = VOWEL_PROFILES[pose.vowel] ?? VOWEL_PROFILES.neutral;
  const mouthAnchor = anchors.mouthAnchor ?? bbox;
  const mouthCenterX = mouthAnchor.x + mouthAnchor.width * 0.5;
  const mouthSeamY = mouthAnchor.y + mouthAnchor.height * 0.28;
  const mouthRefH = Math.max(mouthAnchor.height, anchors.canvasHeight * 0.017);

  let exprMouthCorner = 0;
  if (pose.expression === 'gentle_smile') exprMouthCorner = 0.2;
  else if (pose.expression === 'blush') exprMouthCorner = 0.08;
  else if (pose.expression === 'melancholic') exprMouthCorner = -0.14;

  // Precompute local scale pivot for coupled facial features
  let localScalePivotX = bbox.x + bbox.width * 0.5;
  let localScalePivotY = bbox.y + bbox.height * 0.5;
  if (eyeCtx) {
    localScalePivotX = eyeCtx.eyeWhiteBBox.x + eyeCtx.eyeWhiteBBox.width * 0.5;
    localScalePivotY = eyeCtx.eyeWhiteBBox.y + eyeCtx.eyeWhiteBBox.height * 0.5;
  } else if (isMouthFamily) {
    localScalePivotX = mouthCenterX;
    localScalePivotY = mouthSeamY;
  } else if (isSidelock || isBangs) {
    localScalePivotX = layer.pivot.x;
    localScalePivotY = layer.pivot.y;
  }

  // Rotation matrices for standard rigid transform, neck-top blend, and back-hair crown lock
  const cosR = Math.cos(transform.rotation);
  const sinR = Math.sin(transform.rotation);
  const cosTopR = isNeck ? Math.cos(transform.neckTopRotation) : cosR;
  const sinTopR = isNeck ? Math.sin(transform.neckTopRotation) : sinR;
  const cosCrownR = isBackHair ? Math.cos(transform.headCrownRotation) : cosR;
  const sinCrownR = isBackHair ? Math.sin(transform.headCrownRotation) : sinR;

  const hasHairPhysics = Boolean(hairJointOffsets && hairJointOffsets.length >= 2);
  const hairVStart = isBackHair ? 0.2 : 0.0;

  for (let i = 0; i < vertexCount; i++) {
    const idx = i * 2;
    let x = basePositions[idx];
    let y = basePositions[idx + 1];
    const u = uvs[idx];
    const v = uvs[idx + 1];

    // --- 1. LOCAL ANATOMICAL MESH DEFORMATIONS ---

    if (isHeadBase || isBlush) {
      // Subtle 2.5D cylindrical/trapezoid face perspective preserving mature V-line chin
      const cx = bbox.x + bbox.width * 0.5;
      const cy = bbox.y + bbox.height * 0.5;
      const nx = (u - 0.5) * 2; // [-1, 1]
      const ny = (v - 0.5) * 2; // [-1, 1]

      // Far cheek narrows slightly, near cheek fills slightly; chin V-line stays sharp!
      const cheekWeight = 1 - Math.abs(ny) * 0.35;
      const yawShift = yawNorm * bbox.width * 0.032 * (1 - nx * nx * 0.65) * cheekWeight;
      const farSideCompress = -yawNorm * nx * Math.abs(nx) * bbox.width * 0.018;
      x += yawShift + farSideCompress;

      // Subtle vertical perspective taper across left/right under yaw
      const yawPerspY = (y - cy) * (-yawNorm * nx * 0.025);
      // Pitch up: forehead foreshortens slightly while chin/jaw lifts cleanly for unmistakable upward tilt
      const pitchVert =
        -pitchNorm * bbox.height * (0.048 * Math.max(0, v - 0.22) - 0.016 * (1 - v));
      // Subtle jaw drop when mouth opens wide (localized near chin tip v > 0.72)
      const chinFactor = clamp((v - 0.72) / 0.28, 0, 1);
      const jawDrop = mouthOpen * bbox.height * 0.014 * chinFactor * (1 - Math.abs(nx) * 0.4);
      // Slight forehead/jaw width modulation on pitch
      const pitchWidth = (x - cx) * (-pitchNorm * (0.5 - v) * 0.032);

      x += pitchWidth;
      y += yawPerspY + pitchVert + jawDrop;
    } else if (isEyeWhite && eyeCtx) {
      const ew = eyeCtx.eyeWhiteBBox;
      const arch = Math.sin(Math.PI * u);
      const blink = eyeCtx.blink;
      const targetCloseY = eyeCloseY + arch * ew.height * 0.055 * blink;
      y = targetCloseY + (y - eyeCloseY) * eyeOpenFactor;

      // Subtle expression shaping when open
      if (eyeOpenFactor > 0.2) {
        if (pose.expression === 'gentle_smile' && v > 0.55) {
          const lowerW = (v - 0.55) / 0.45;
          y -= ew.height * 0.09 * lowerW * arch * eyeOpenFactor;
        } else if (pose.expression === 'melancholic' && v < 0.45) {
          const upperW = (0.45 - v) / 0.45;
          y += ew.height * 0.1 * upperW * arch * eyeOpenFactor;
        }
      }
    } else if (isIris && eyeCtx) {
      const ew = eyeCtx.eyeWhiteBBox;
      const irisCx = bbox.x + bbox.width * 0.5;
      const irisCy = bbox.y + bbox.height * 0.5;

      // Crisp surprised pupil/iris micro-contraction
      const irisScale = pose.expression === 'surprised' ? 0.93 : 1.0;
      x = irisCx + (x - irisCx) * irisScale;
      y = irisCy + (y - irisCy) * irisScale;

      // Gaze translation bounded cleanly inside sclera
      const gazeX = clamp(pose.eyeX, -1, 1) * ew.width * 0.165;
      const gazeY = -clamp(pose.eyeY, -1, 1) * ew.height * 0.13;
      const blinkFollowY = eyeCtx.blink * ew.height * 0.11;
      x += gazeX;
      y += gazeY + blinkFollowY;
    } else if (isEyelashUpper && eyeCtx) {
      const ew = eyeCtx.eyeWhiteBBox;
      const blink = eyeCtx.blink;
      const arch = Math.sin(Math.PI * u);

      // Model open lash arch centerline (higher in center, lower at corners)
      // and interpolate smoothly into serene closed-eye downward curve
      const openCenterY = bbox.y + bbox.height * (0.76 - 0.5 * arch);
      const closedCenterY = eyeCloseY - ew.height * 0.03 + ew.height * 0.105 * arch;

      // Melancholic softens/lowers upper lid slightly even at blink=0
      const melancholicDrop =
        pose.expression === 'melancholic' ? ew.height * 0.09 * arch * (1 - blink) : 0;

      const localOffset = y - openCenterY;
      const targetCenterY = lerp(openCenterY, closedCenterY, blink) + melancholicDrop;
      const thicknessScale = 1 - 0.18 * blink;
      y = targetCenterY + localOffset * thicknessScale;
    } else if (isEyelidLower && eyeCtx) {
      const ew = eyeCtx.eyeWhiteBBox;
      const blink = eyeCtx.blink;
      const arch = Math.sin(Math.PI * u);
      const smileLift = pose.expression === 'gentle_smile' ? ew.height * 0.075 * arch : 0;
      y -= (ew.height * 0.08 * blink + smileLift) * arch;
    } else if (isMouthInside) {
      const open = mouthOpen;
      const nx = (u - 0.5) * 2;
      const isGentleSmile = pose.expression === 'gentle_smile';
      const wScale = lerp(0.62, vowelProfile.widthScale, open) * (isGentleSmile ? 1.12 : 1.0);
      const hScale = open <= 0.02 ? 0 : vowelProfile.heightScale * open;
      x = mouthCenterX + (x - mouthCenterX) * wScale;
      // Anchor top of mouth interior near mouthSeamY and expand downward cleanly
      const relY = y - mouthSeamY;
      const upperPull = -mouthRefH * vowelProfile.upperLift * 0.45 * open * Math.sin(Math.PI * u);
      const smileParabola = isGentleSmile ? -mouthRefH * 0.18 * (nx * nx - 0.3) : 0;
      y = mouthSeamY + relY * hScale + upperPull + smileParabola;
    } else if (isMouthUpper) {
      const open = mouthOpen;
      const nx = (u - 0.5) * 2;
      const arch = Math.sin(Math.PI * u);
      const isGentleSmile = pose.expression === 'gentle_smile';
      const isSubtleSmile = isGentleSmile && open <= 0.22;

      const smileWidthBoost = isGentleSmile ? 1.16 : 1.0;
      const wScale = lerp(1.0, vowelProfile.widthScale, open * 0.52) * smileWidthBoost;
      x = mouthCenterX + (x - mouthCenterX) * wScale;

      // Parabolic smile curve: center dips subtly while outer corners curl gracefully upward
      let parabolaCurveY = 0;
      if (isGentleSmile) {
        parabolaCurveY = -mouthRefH * 0.28 * (nx * nx - 0.32);
      } else if (exprMouthCorner !== 0) {
        parabolaCurveY = -mouthRefH * exprMouthCorner * 0.85 * (nx * nx - 0.3);
      }

      const openLiftWeight = isSubtleSmile ? 0.3 : 1.0;
      const openLiftY = -mouthRefH * vowelProfile.upperLift * open * openLiftWeight * arch;
      const vowelCornerY = -mouthRefH * vowelProfile.cornerLift * open * 0.45 * (nx * nx);
      y += openLiftY + parabolaCurveY + vowelCornerY;
    } else if (isMouthLower) {
      const open = mouthOpen;
      const nx = (u - 0.5) * 2;
      const arch = Math.sin(Math.PI * u);
      const isGentleSmile = pose.expression === 'gentle_smile';
      const isSubtleSmile = isGentleSmile && open <= 0.22;

      const smileWidthBoost = isGentleSmile ? 1.16 : 1.0;
      const wScale = lerp(1.0, vowelProfile.widthScale, open * 0.52) * smileWidthBoost;
      x = mouthCenterX + (x - mouthCenterX) * wScale;

      let parabolaCurveY = 0;
      if (isGentleSmile) {
        parabolaCurveY = -mouthRefH * 0.24 * (nx * nx - 0.32);
      } else if (exprMouthCorner !== 0) {
        parabolaCurveY = -mouthRefH * exprMouthCorner * 0.65 * (nx * nx - 0.3);
      }

      // Keep lips delicately joined/curved on gentle_smile at small mouthOpen (<= 0.22)
      const dropWeight = isSubtleSmile ? 0.25 : 1.0;
      const dropY = mouthRefH * vowelProfile.lowerDrop * open * dropWeight * (0.28 + 0.72 * arch);
      y += dropY + parabolaCurveY;
    } else if (isBangs) {
      // Crown (v = 0) stays strictly sealed to head_base; tips (v -> 1) swing forward
      // by the manifest's excess depth differential (e.g. 0.42 - 0.16 for center bangs)
      const nx = (u - 0.5) * 2;
      const tipWeight = v * v;
      const yawMaxPx = anchors.canvasWidth * 0.036;
      const pitchMaxPx = anchors.canvasHeight * 0.016 * 1.48;
      const extraYaw = Math.max(0.05, layer.parallax.yaw_x - 0.16) * yawMaxPx;
      const extraPitch = Math.max(0.04, layer.parallax.pitch_y - 0.22) * pitchMaxPx;
      x += yawNorm * extraYaw * tipWeight;
      y -= pitchNorm * extraPitch * tipWeight;
      // Subtle crown curve alignment with head_base
      x += -yawNorm * nx * Math.abs(nx) * bbox.width * 0.012 * (1 - v * 0.5);
    } else if (isBodyTorso) {
      // Gentle upper-chest breathing expansion (peaks around chest v ~ 0.25)
      const chestBell = Math.sin(clamp(v / 0.65, 0, 1) * Math.PI);
      y -= breathing * bbox.height * 0.006 * chestBell;
    }

    // --- 2. HAIR PHYSICS CHAIN SPLINE BENDING (v=0 STRICTLY PINNED!) ---
    if (hasHairPhysics && hairJointOffsets) {
      const tNorm = clamp((v - hairVStart) / (1 - hairVStart), 0, 1);
      if (tNorm > 0) {
        sampleHairChainOffset(hairJointOffsets, tNorm, tempHairOffset);

        // Preserve strand cross-sectional width gently along local curve tangent
        const eps = 0.04;
        sampleHairChainOffset(hairJointOffsets, Math.max(0, tNorm - eps), tempHairPrev);
        sampleHairChainOffset(hairJointOffsets, Math.min(1, tNorm + eps), tempHairNext);
        const strandSpanY = Math.max(20, bbox.height * (1 - hairVStart));
        const dOx = tempHairNext.x - tempHairPrev.x;
        const dOy = 2 * eps * strandSpanY + (tempHairNext.y - tempHairPrev.y);
        const tangentAngle = clamp(Math.atan2(dOx, Math.max(1, dOy)), -0.45, 0.45);

        const strandCenterX = bbox.x + bbox.width * 0.5;
        const localHalfX = x - strandCenterX;
        const crossRotateX = localHalfX * (Math.cos(tangentAngle) - 1);
        const crossRotateY = -localHalfX * Math.sin(tangentAngle) * 0.45;

        // Sidelocks & bangs get full cross-section rotation; wide back hair uses softer shear
        const crossWeight = isBackHair ? 0.15 : 0.75;
        x += tempHairOffset.x + crossRotateX * crossWeight;
        y += tempHairOffset.y + crossRotateY * crossWeight;
      }
    }

    // --- 3. HIERARCHICAL 2.5D RIGID + PARALLAX TRANSFORM ---
    if (isNeck) {
      // Seamless bridge: v=0 (top under chin) follows head crown & rotation;
      // v=1 (bottom tucked inside shirt collar) follows neck base / body!
      const headWeight = 1 - v;
      const bodyWeight = v;

      // Transform as body-anchored base
      const bdx = x - transform.pivotX;
      const bdy = y - transform.pivotY;
      const bx = transform.pivotX + (bdx * cosR - bdy * sinR) + transform.tx;
      const by = transform.pivotY + (bdx * sinR + bdy * cosR) + transform.ty;

      // Transform as head-anchored top
      const hdx = x - transform.pivotX;
      const hdy = y - transform.pivotY;
      const hx = transform.pivotX + (hdx * cosTopR - hdy * sinTopR) + transform.neckTopTx;
      const hy = transform.pivotY + (hdx * sinTopR + hdy * cosTopR) + transform.neckTopTy;

      positions[idx] = bx * bodyWeight + hx * headWeight;
      positions[idx + 1] = by * bodyWeight + hy * headWeight;
    } else if (isBackHair) {
      // Lock top crown dome (v <= 0.16) identically to head_base/bangs so top edge NEVER steps
      // or juts out on yaw/roll, then smoothstep (0.16 -> 0.34) into full opposite 2.5D parallax
      // on mid/lower back hair behind neck and shoulders!
      const rawBlend = clamp((v - 0.16) / (0.34 - 0.16), 0, 1);
      const backWeight = rawBlend * rawBlend * (3 - 2 * rawBlend);
      const crownWeight = 1 - backWeight;

      const dx = x - transform.pivotX;
      const dy = y - transform.pivotY;

      // Crown-locked position (matches head_base + hair_bangs crown exactly)
      const cxPos = transform.pivotX + (dx * cosCrownR - dy * sinCrownR) + transform.headCrownTx;
      const cyPos = transform.pivotY + (dx * sinCrownR + dy * cosCrownR) + transform.headCrownTy;

      // Full opposite-parallax back-hair position
      const bxPos = transform.pivotX + (dx * cosR - dy * sinR) + transform.tx;
      const byPos = transform.pivotY + (dx * sinR + dy * cosR) + transform.ty;

      positions[idx] = cxPos * crownWeight + bxPos * backWeight;
      positions[idx + 1] = cyPos * crownWeight + byPos * backWeight;
    } else {
      // Apply local scale around feature anchor (keeps eyes/mouth/sidelocks locked together)
      if (transform.scaleX !== 1 || transform.scaleY !== 1) {
        x = localScalePivotX + (x - localScalePivotX) * transform.scaleX;
        y = localScalePivotY + (y - localScalePivotY) * transform.scaleY;
      }

      // Rotate around skeletal pivot (headPivot / bodyPivot / ear pivot) then translate
      const dx = x - transform.pivotX;
      const dy = y - transform.pivotY;
      const rx = transform.pivotX + (dx * cosR - dy * sinR) + transform.tx;
      const ry = transform.pivotY + (dx * sinR + dy * cosR) + transform.ty;

      positions[idx] = rx;
      positions[idx + 1] = ry;
    }
  }
}

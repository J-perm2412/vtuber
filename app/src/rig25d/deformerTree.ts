/**
 * Live2D-style Hierarchical Deformer Tree (`RotationDeformer` + `WarpDeformer`).
 *
 * Implements the canonical VTuber deformer hierarchy:
 *   Root
 *     -> BodyRotation (pivot rotation)
 *       -> BodyWarp (4x4 grid: breathing + body XYZ)
 *         -> NeckRotation (30% head Z around neck pivot)
 *           -> HeadXYWarpDeformer (4x4 shared warp grid with 3x3 Keyform bilinear corner synthesis)
 *             -> Child Art Meshes (`HeadUnified`, `Eyes`, `Mouth`, `SideHairL/R`, etc.)
 *
 * Guarantees Zero-Destruction Neutral:
 *   At default neutral parameters (angles = 0, breathing = 0), every deformer evaluates
 *   to the exact identity transform (0.0 vertex displacement).
 */

import type { Live2DParamSnapshot } from './parameters';
import type { DeformerTreeConfig, Rect, Vec2 } from './types';

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / Math.max(1e-6, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * 2D Pivot Rotation Deformer.
 */
export class RotationDeformer {
  readonly id: string;
  readonly pivot: Vec2;
  angleRad = 0;

  constructor(id: string, pivot: Vec2) {
    this.id = id;
    this.pivot = { ...pivot };
  }

  setAngleDeg(deg: number): void {
    this.angleRad = degToRad(deg);
  }

  transformPoint(x: number, y: number): Vec2 {
    if (Math.abs(this.angleRad) < 1e-8) {
      return { x, y };
    }
    const c = Math.cos(this.angleRad);
    const s = Math.sin(this.angleRad);
    const dx = x - this.pivot.x;
    const dy = y - this.pivot.y;
    return {
      x: this.pivot.x + dx * c - dy * s,
      y: this.pivot.y + dx * s + dy * c,
    };
  }
}

/**
 * Dense >= 4x4 Control-Point Warp Deformer.
 *
 * Stores per-control-point displacement offsets `(dx, dy)` on a `(cols+1) x (rows+1)`
 * lattice over `bounds`. Points inside (or gently outside) `bounds` are warped smoothly
 * via C1 cubic Hermite / smoothstep-blended bilinear grid evaluation.
 *
 * When all control offsets are 0, `transformPoint(x, y)` returns exact `(x, y)`.
 */
export class WarpDeformer {
  readonly id: string;
  readonly bounds: Rect;
  readonly cols: number;
  readonly rows: number;
  readonly dx: Float32Array;
  readonly dy: Float32Array;
  private active = false;

  constructor(id: string, bounds: Rect, cols = 4, rows = 4) {
    this.id = id;
    this.bounds = { ...bounds };
    this.cols = Math.max(4, cols);
    this.rows = Math.max(4, rows);
    const count = (this.cols + 1) * (this.rows + 1);
    this.dx = new Float32Array(count);
    this.dy = new Float32Array(count);
  }

  reset(): void {
    this.dx.fill(0);
    this.dy.fill(0);
    this.active = false;
  }

  setControlOffset(ix: number, iy: number, offsetX: number, offsetY: number): void {
    const idx = iy * (this.cols + 1) + ix;
    this.dx[idx] = offsetX;
    this.dy[idx] = offsetY;
    if (Math.abs(offsetX) > 1e-7 || Math.abs(offsetY) > 1e-7) {
      this.active = true;
    }
  }

  getControlOffset(ix: number, iy: number): Vec2 {
    const idx = iy * (this.cols + 1) + ix;
    return { x: this.dx[idx], y: this.dy[idx] };
  }

  isIdentity(): boolean {
    return !this.active;
  }

  /**
   * Evaluate the smooth warp field at `(x, y)` in canvas space.
   * Uses cubic smoothstep cell blending for C1-continuous, fold-free 2.5D warping.
   */
  transformPoint(x: number, y: number, influence = 1.0): Vec2 {
    if (!this.active || Math.abs(influence) < 1e-8) {
      return { x, y };
    }
    const uNorm = clamp((x - this.bounds.x) / Math.max(1, this.bounds.width), 0, 1);
    const vNorm = clamp((y - this.bounds.y) / Math.max(1, this.bounds.height), 0, 1);

    const gx = uNorm * this.cols;
    const gy = vNorm * this.rows;
    const ix0 = Math.min(this.cols - 1, Math.floor(gx));
    const iy0 = Math.min(this.rows - 1, Math.floor(gy));
    const ix1 = ix0 + 1;
    const iy1 = iy0 + 1;

    const txRaw = gx - ix0;
    const tyRaw = gy - iy0;
    // Cubic Hermite smoothstep for C1 continuity across grid cells
    const tx = txRaw * txRaw * (3 - 2 * txRaw);
    const ty = tyRaw * tyRaw * (3 - 2 * tyRaw);

    const stride = this.cols + 1;
    const i00 = iy0 * stride + ix0;
    const i10 = iy0 * stride + ix1;
    const i01 = iy1 * stride + ix0;
    const i11 = iy1 * stride + ix1;

    const ox0 = this.dx[i00] * (1 - tx) + this.dx[i10] * tx;
    const ox1 = this.dx[i01] * (1 - tx) + this.dx[i11] * tx;
    const oy0 = this.dy[i00] * (1 - tx) + this.dy[i10] * tx;
    const oy1 = this.dy[i01] * (1 - tx) + this.dy[i11] * tx;

    const offX = (ox0 * (1 - ty) + ox1 * ty) * influence;
    const offY = (oy0 * (1 - ty) + oy1 * ty) * influence;
    return { x: x + offX, y: y + offY };
  }
}

/**
 * Keyform 3x3 grid offsets for a single control point `(u, v) in [0, 1]^2`
 * across `(kx, ky) in {-1, 0, +1} x {-1, 0, +1}`.
 *
 * Implements genuine 3D spherical head dome projection per Live2D Cubism standards:
 *   - Strong Inner-Face vs Outer-Contour Parallax (~2.2x depth ratio) so eyes, nose,
 *     and mouth sweep dramatically across the 3D sphere while the jaw/cheek curves
 *     gracefully into a 3/4 anime profile (~18% far-side foreshortening).
 *   - Opposite 3D Ear Counter-Motion on Pitch & Yaw: outer ear zones (`|u-0.5| > 0.28`,
 *     `v in [0.42, 0.70]`) drop DOWN when looking UP (and rise UP when looking DOWN),
 *     and tuck behind the cheek on Yaw!
 */
export function evaluateHeadKeyform3x3(
  u: number,
  v: number,
  nx: number,
  ny: number,
  yawShiftPx: number,
  pitchShiftPx: number,
): Vec2 {
  if (Math.abs(nx) < 1e-7 && Math.abs(ny) < 1e-7) {
    return { x: 0, y: 0 };
  }

  // Evaluate a single canonical corner keyform (kx, ky) in {-1, 0, +1}^2
  const corner = (kx: number, ky: number): Vec2 => {
    if (kx === 0 && ky === 0) return { x: 0, y: 0 };
    const cx = u - 0.5; // [-0.5, +0.5]
    const cy = v - 0.48; // centered on mid-face (eyes/nose)

    // Strong Inner-Face vs Outer-Contour Parallax (~2.2x depth ratio):
    // Central facial zone (u in [0.30, 0.70], v in [0.32, 0.74]) sits forward on the 3D sphere
    const horizFaceBell = Math.exp(-Math.pow(cx / 0.24, 2));
    const vertFaceBell = Math.exp(-Math.pow((v - 0.50) / 0.24, 2));
    const faceFront = horizFaceBell * vertFaceBell;
    const depthParallax = 0.46 + 0.56 * faceFront; // 1.02 at center vs 0.46 at outer contour (~2.22x)

    // Outer ear zone mask: |u - 0.5| > 0.28, v in [0.42, 0.70]
    const earHoriz = smoothstep(0.24, 0.36, Math.abs(cx));
    const earVert = smoothstep(0.36, 0.44, v) * (1 - smoothstep(0.68, 0.78, v));
    const earMask = earHoriz * earVert;

    // 1. 3D Spherical Yaw Projection (kx in {-1, 0, +1}):
    let yawDx = 0;
    let yawDy = 0;
    if (kx !== 0) {
      const alpha = cx * 1.90;
      const deltaX = kx * 0.44;
      const cylX = (Math.sin(alpha + deltaX) - Math.sin(alpha)) / Math.sin(0.44);

      const farSide = smoothstep(0.06, 0.42, kx * cx);
      const nearSide = smoothstep(0.06, 0.42, -kx * cx);

      // Far cheek/jaw compresses horizontally (~18% foreshortening), near cheek stays full
      // Far ear tucks neatly behind the cheek contour
      const farForeshorten = -kx * farSide * yawShiftPx * 0.24;
      const nearCurve = kx * nearSide * yawShiftPx * 0.06;
      const farEarTuck = -kx * farSide * earMask * yawShiftPx * 0.26;

      yawDx = cylX * yawShiftPx * depthParallax + farForeshorten + nearCurve + farEarTuck;
      yawDy = kx * cx * (cy + 0.06) * yawShiftPx * 0.14;
    }

    // 2. 3D Spherical Pitch Curvature + Opposite 3D Ear Counter-Motion (ky > 0 = look up):
    let pitchDx = 0;
    let pitchDy = 0;
    if (ky !== 0) {
      const beta = (v - 0.48) * 1.65;
      const deltaY = -ky * 0.34;
      const cylY = (Math.sin(beta + deltaY) - Math.sin(beta)) / Math.sin(0.34);

      const horizDome = 0.42 + 0.60 * horizFaceBell;
      const basePitchDy = cylY * pitchShiftPx * horizDome;

      // Opposite 3D ear counter-motion: looking UP (ky > 0) drops ears DOWN (+Y);
      // looking DOWN (ky < 0) raises ears UP (-Y)!
      const earCounterDy = ky * earMask * pitchShiftPx * 0.68;
      pitchDy = basePitchDy * (1 - earMask * 0.88) + earCounterDy;

      // Subtle vertical perspective taper (forehead narrows slightly on look up, jaw softens)
      pitchDx = ky * cx * (v - 0.48) * pitchShiftPx * 0.22;
    }

    // 3. Diagonal corner interaction (yaw + pitch): keep 3/4 cheek/chin silhouette cohesive
    const diagDx = kx * ky * cy * yawShiftPx * 0.12;
    const diagDy = -kx * ky * cx * pitchShiftPx * 0.10;

    return {
      x: yawDx + pitchDx + diagDx,
      y: yawDy + pitchDy + diagDy,
    };
  };

  // Bilinear interpolation across the active quadrant of the 3x3 keyform lattice
  const sx = nx >= 0 ? 1 : -1;
  const sy = ny >= 0 ? 1 : -1;
  const ax = Math.abs(clamp(nx, -1, 1));
  const ay = Math.abs(clamp(ny, -1, 1));

  const k00 = corner(0, 0);
  const k10 = corner(sx, 0);
  const k01 = corner(0, sy);
  const k11 = corner(sx, sy);

  const topX = k00.x * (1 - ax) + k10.x * ax;
  const botX = k01.x * (1 - ax) + k11.x * ax;
  const topY = k00.y * (1 - ax) + k10.y * ax;
  const botY = k01.y * (1 - ax) + k11.y * ax;

  return {
    x: topX * (1 - ay) + botX * ay,
    y: topY * (1 - ay) + botY * ay,
  };
}

/**
 * Full Hierarchical Live2D Deformer Tree.
 *
 * Evaluates all deformers in canonical parent-to-child order:
 *   BodyRotation -> BodyWarp (6x6 3D arc shoulder twist) -> NeckRotation (shear + stretch + 35% Z)
 *     -> HeadRoll -> HeadXYWarp (8x8 3D spherical dome lattice + 3D neck lever arm)
 *
 * Includes:
 *   - Crown-locked `BackHair` (100% locked to HeadXYWarp+HeadRoll+NeckRotation for y <= chin.y,
 *     smoothly blending over neck-to-shoulder into BodyWarp + 2.5D counter-parallax).
 *   - Expressive dedicated `Neck` (`NeckRotation` with horizontal shear & vertical pitch stretch,
 *     strictly pinned 0% at collar base `v = 1`).
 *   - Seamless Live2D Neck-to-Head Glue on `BodyTorso` near `neck_pivot`.
 */
export class Live2DDeformerTree {
  readonly config: DeformerTreeConfig;
  readonly bodyRotation: RotationDeformer;
  readonly bodyWarp: WarpDeformer;
  readonly neckRotation: RotationDeformer;
  readonly headRoll: RotationDeformer;
  readonly headXYWarp: WarpDeformer;
  readonly chinY: number;

  private lastNx = 0;
  private lastNy = 0;
  private isNeutralState = true;

  constructor(config: DeformerTreeConfig, landmarks?: Record<string, Vec2>) {
    this.config = config;
    this.chinY = landmarks?.chin?.y ?? (config.neck_rotation.pivot.y - 27);
    this.bodyRotation = new RotationDeformer('BodyRotation', config.body_rotation.pivot);
    // Dense >=6x6 BodyWarp lattice for silky 3D arc shoulder twist
    this.bodyWarp = new WarpDeformer(
      'BodyWarp',
      config.body_warp.bounds,
      Math.max(6, config.body_warp.cols),
      Math.max(6, config.body_warp.rows),
    );
    this.neckRotation = new RotationDeformer('NeckRotation', config.neck_rotation.pivot);
    this.headRoll = new RotationDeformer('HeadRoll', config.neck_rotation.pivot);
    // Dense >=8x8 HeadXYWarp lattice for true 3D spherical dome curvature + opposite ear motion
    this.headXYWarp = new WarpDeformer(
      'HeadXYWarp',
      config.head_xy_warp.bounds,
      Math.max(8, config.head_xy_warp.cols),
      Math.max(8, config.head_xy_warp.rows),
    );
  }

  getChinY(): number {
    return this.chinY;
  }

  /**
   * Update all deformer control lattices and rotation angles from the Parameter Bus.
   */
  update(params: Live2DParamSnapshot): void {
    const yawMax = this.config.head_xy_warp.yaw_max_deg || 26;
    const pitchMax = this.config.head_xy_warp.pitch_max_deg || 20;
    const rollMax = this.config.head_xy_warp.roll_max_deg || 18;

    const clampedYaw = clamp(params.ParamAngleX, -yawMax, yawMax);
    const clampedPitch = clamp(params.ParamAngleY, -pitchMax, pitchMax);
    const clampedRoll = clamp(params.ParamAngleZ, -rollMax, rollMax);

    const nx = clampedYaw / yawMax;
    const ny = clampedPitch / pitchMax;
    this.lastNx = nx;
    this.lastNy = ny;

    const bodyAngleX = clamp(params.ParamBodyAngleX, -10, 10);
    const bodyAngleY = clamp(params.ParamBodyAngleY, -10, 10);
    const bodyAngleZ = clamp(params.ParamBodyAngleZ, -10, 10);
    const breath = clamp(params.ParamBreath, 0, 1);

    this.isNeutralState =
      Math.abs(clampedYaw) < 1e-6 &&
      Math.abs(clampedPitch) < 1e-6 &&
      Math.abs(clampedRoll) < 1e-6 &&
      Math.abs(bodyAngleX) < 1e-6 &&
      Math.abs(bodyAngleY) < 1e-6 &&
      Math.abs(bodyAngleZ) < 1e-6 &&
      Math.abs(breath) < 1e-6;

    if (this.isNeutralState) {
      this.bodyRotation.setAngleDeg(0);
      this.bodyWarp.reset();
      this.neckRotation.setAngleDeg(0);
      this.headRoll.setAngleDeg(0);
      this.headXYWarp.reset();
      return;
    }

    // 1. BodyRotation
    const bodyRotDeg = clamp(
      bodyAngleZ * 0.50,
      -this.config.body_rotation.max_angle_deg,
      this.config.body_rotation.max_angle_deg,
    );
    this.bodyRotation.setAngleDeg(bodyRotDeg);

    // 2. BodyWarp (>=6x6 grid: true 3D arc shoulder twist + breathing + body XYZ; bottom grounded)
    this.bodyWarp.reset();
    const bCols = this.bodyWarp.cols;
    const bRows = this.bodyWarp.rows;
    const bw = this.bodyWarp.bounds.width;
    const bh = this.bodyWarp.bounds.height;
    const bxNorm = bodyAngleX / 10;
    const byNorm = bodyAngleY / 10;

    for (let iy = 0; iy <= bRows; iy++) {
      const v = iy / bRows;
      // Pin lower hem (v=1) strictly to 0 so character stays grounded
      const hemPin = 1 - smoothstep(0.84, 1.0, v);
      const upperWeight = Math.pow(1 - v, 1.35) * hemPin;
      // Shoulder/upper-torso 3D arc bell peaks around v ~ 0.34
      const shoulderBell = Math.exp(-Math.pow((v - 0.34) / 0.24, 2)) * hemPin;
      // Chest breathing expansion peaks around v ~ 0.45
      const chestBell = Math.exp(-Math.pow((v - 0.45) / 0.24, 2)) * hemPin;

      for (let ix = 0; ix <= bCols; ix++) {
        const u = ix / bCols;
        const cx = u - 0.5;
        const domeX = 0.65 + 0.35 * Math.cos(clamp(cx * 2.2, -1.4, 1.4));

        // 3D arc horizontal torso shift + far-shoulder cylindrical compression
        const arcShiftX = bxNorm * bw * 0.024 * upperWeight * domeX;
        const farShoulderCompressX = -bxNorm * (cx * cx) * bw * 0.032 * shoulderBell;
        const breathX = cx * breath * bw * 0.010 * chestBell;

        // 3D shoulder twist vertical arc:
        // On BodyAngleX > 0 (turning right): right/far shoulder (cx > 0) drops (+Y),
        // left/near shoulder (cx < 0) comes forward & rises (-Y)
        const shoulderTwistY = bxNorm * cx * bh * 0.016 * shoulderBell;
        const pitchY = -byNorm * bh * 0.011 * upperWeight * domeX;
        const breathY = -breath * bh * 0.0065 * upperWeight;

        const dx = arcShiftX + farShoulderCompressX + breathX;
        const dy = shoulderTwistY + pitchY + breathY;
        this.bodyWarp.setControlOffset(ix, iy, dx, dy);
      }
    }

    // 3. NeckRotation (35% of head Z) + HeadRoll (remaining 65% of head Z)
    const neckRatio = this.config.neck_rotation.head_z_ratio ?? 0.35;
    this.neckRotation.setAngleDeg(clampedRoll * neckRatio);
    this.headRoll.setAngleDeg(clampedRoll * (1 - neckRatio));

    // 4. HeadXYWarp (8x8 shared warp grid synthesized from 3D spherical keyform dome)
    this.headXYWarp.reset();
    const hCols = this.headXYWarp.cols;
    const hRows = this.headXYWarp.rows;
    const yawPx = this.config.head_xy_warp.yaw_shift_px;
    const pitchPx = this.config.head_xy_warp.pitch_shift_px;
    for (let iy = 0; iy <= hRows; iy++) {
      const v = iy / hRows;
      for (let ix = 0; ix <= hCols; ix++) {
        const u = ix / hCols;
        const k = evaluateHeadKeyform3x3(u, v, nx, ny, yawPx, pitchPx);
        this.headXYWarp.setControlOffset(ix, iy, k.x, k.y);
      }
    }
  }

  private applyHeadChain(x: number, y: number, headWarpInfluence: number): Vec2 {
    const yawPx = this.config.head_xy_warp.yaw_shift_px;
    const pitchPx = this.config.head_xy_warp.pitch_shift_px;

    let p = this.headXYWarp.transformPoint(x, y, headWarpInfluence);
    // Realistic 3D neck lever-arm sweep so the chin glides smoothly across the neck cylinder
    p = {
      x: p.x + this.lastNx * yawPx * 0.14,
      y: p.y - this.lastNy * pitchPx * 0.10 + Math.abs(this.lastNx) * 2.5,
    };
    p = this.headRoll.transformPoint(p.x, p.y);
    p = this.neckRotation.transformPoint(p.x, p.y);
    p = this.bodyWarp.transformPoint(p.x, p.y);
    p = this.bodyRotation.transformPoint(p.x, p.y);
    return p;
  }

  /**
   * Transform a canvas-space vertex `(x, y)` through its assigned deformer chain.
   *
   * Parent hierarchy:
   *  - `Root`: identity
   *  - `BodyRotation`: BodyRotation
   *  - `BodyWarp`:
   *      * `depthZ < -0.1` (`BackHair`): upper crown (`y <= chinY`) 100% locked to
   *        `HeadXYWarp -> HeadRoll -> NeckRotation -> BodyWarp -> BodyRotation`, smoothly
   *        blending over `chinY .. chinY + 180` into `BodyWarp` + opposite 2.5D counter-parallax.
   *      * `depthZ >= -0.1` (`BodyTorso`): `BodyWarp -> BodyRotation` with seamless 0..45%
   *        neck-to-head glue around `neck_pivot`.
   *  - `NeckRotation`: Horizontal neck shear (~28% Yaw) + vertical Pitch stretch (+6% up / -4% down),
   *    pinned 0% at collar base (`localV = 1`), then `NeckRotation -> BodyWarp -> BodyRotation`.
   *  - `HeadXYWarp`: `HeadXYWarp -> 3D Neck Lever Arm -> HeadRoll -> NeckRotation -> BodyWarp -> BodyRotation`.
   */
  transformVertex(
    x: number,
    y: number,
    parent: 'Root' | 'BodyRotation' | 'BodyWarp' | 'NeckRotation' | 'HeadXYWarp',
    depthZ = 0,
    localV?: number,
  ): Vec2 {
    if (this.isNeutralState || parent === 'Root') {
      return { x, y };
    }

    // Apply child-to-parent local head warp first so head rotates cleanly around neck pivot
    if (parent === 'HeadXYWarp') {
      // Depth-weighted influence inside shared HeadXYWarp keeps all facial features cohesive
      const depthScale = 1.0 + clamp(depthZ - 0.12, -0.35, 0.45) * 0.42;
      return this.applyHeadChain(x, y, depthScale);
    }

    if (parent === 'NeckRotation') {
      // Expressive dedicated Neck articulation:
      //  - Pinned 0% at collar base (localV = 1), full articulation at upper neck (localV = 0)
      //  - Horizontal shear (~28% of Yaw) + vertical Pitch stretch (+6% up, -4% down)
      const topW =
        localV !== undefined
          ? Math.pow(1 - clamp(localV, 0, 1), 1.15)
          : 1 - smoothstep(this.chinY - 40, this.config.neck_rotation.pivot.y + 55, y);

      const yawPx = this.config.head_xy_warp.yaw_shift_px;
      const neckLen = Math.max(100, Math.abs(this.config.neck_rotation.pivot.y - this.chinY) + 95);
      const shearX = this.lastNx * yawPx * 0.28 * topW;
      const stretchY =
        this.lastNy >= 0
          ? -this.lastNy * neckLen * 0.06 * topW // +6% stretch upward (-Y) on Pitch Up
          : -this.lastNy * neckLen * 0.04 * topW; // -4% tuck downward (+Y) on Pitch Down

      let p = this.neckRotation.transformPoint(x + shearX, y + stretchY);
      p = this.bodyWarp.transformPoint(p.x, p.y);
      p = this.bodyRotation.transformPoint(p.x, p.y);
      return p;
    }

    if (parent === 'BodyWarp') {
      // Case A: BackHair (depthZ < -0.1) — Crown-locked above chin, smooth shoulder blend below
      if (depthZ < -0.1) {
        const shoulderBlend = smoothstep(this.chinY, this.chinY + 180, y);

        // 100% locked to HeadUnified (depthScale = 1.0) above chin so crown NEVER splits!
        if (shoulderBlend <= 1e-5) {
          return this.applyHeadChain(x, y, 1.0);
        }

        // Lower hanging hair behind shoulders: BodyWarp + expressive opposite 2.5D counter-parallax
        const yawPx = this.config.head_xy_warp.yaw_shift_px;
        const pitchPx = this.config.head_xy_warp.pitch_shift_px;
        const bx = x + this.lastNx * yawPx * depthZ * 0.88;
        const by = y - this.lastNy * pitchPx * depthZ * 0.62;
        let pBody = this.bodyWarp.transformPoint(bx, by);
        pBody = this.bodyRotation.transformPoint(pBody.x, pBody.y);

        if (shoulderBlend >= 1 - 1e-5) {
          return pBody;
        }

        const pHead = this.applyHeadChain(x, y, 1.0);
        return {
          x: lerp(pHead.x, pBody.x, shoulderBlend),
          y: lerp(pHead.y, pBody.y, shoulderBlend),
        };
      }

      // Case B: BodyTorso (depthZ >= -0.1) — Seamless Live2D Neck-to-Head Glue
      let pBody = this.bodyWarp.transformPoint(x, y);
      pBody = this.bodyRotation.transformPoint(pBody.x, pBody.y);

      const neckPivot = this.config.neck_rotation.pivot;
      const vertW = 1 - smoothstep(neckPivot.y - 10, neckPivot.y + 115, y);
      if (vertW > 1e-4) {
        const horizW = 1 - smoothstep(65, 175, Math.abs(x - neckPivot.x));
        const neckGlue = vertW * horizW * 0.45;
        if (neckGlue > 1e-4) {
          let pNeck = this.headXYWarp.transformPoint(x, y, 0.60);
          pNeck = this.neckRotation.transformPoint(pNeck.x, pNeck.y);
          pNeck = this.bodyWarp.transformPoint(pNeck.x, pNeck.y);
          pNeck = this.bodyRotation.transformPoint(pNeck.x, pNeck.y);
          return {
            x: lerp(pBody.x, pNeck.x, neckGlue),
            y: lerp(pBody.y, pNeck.y, neckGlue),
          };
        }
      }
      return pBody;
    }

    // BodyRotation
    return this.bodyRotation.transformPoint(x, y);
  }
}

import {
  clamp,
  type Point2D,
  type Rig25DPose,
  type RigData,
  type RigLayerDef,
  type RigPhysicsConfig,
} from './types';

export interface HairHeadVelocity {
  /** Horizontal head velocity in canvas px/sec */
  vx: number;
  /** Vertical head velocity in canvas px/sec */
  vy: number;
  /** Angular head roll velocity in rad/sec */
  omega: number;
  /** Current head roll angle in radians (used for gravity drape) */
  headRollRad?: number;
  /** Current normalized yaw [-1.17, 1.17] (subtle drape bias) */
  yawNorm?: number;
}

const DEG_TO_RAD = Math.PI / 180;
const MAX_DT = 0.1;
const MAX_SUBSTEP = 1 / 120;

function hashLayerPhase(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 6283) / 1000; // [0, ~2pi)
}

function getMaxJointAngle(layerId: string): number {
  if (layerId.startsWith('hair_bangs')) return 0.12; // ~7° per joint — keeps bangs framing forehead cleanly
  if (layerId === 'bg_hair_back') return 0.18; // ~10° per joint — lush flowing sweep without gaps
  if (layerId.startsWith('hair_sidelock')) return 0.24; // ~14° per joint — slender graceful sidelock sway
  return 0.16;
}

function getGravityDrapeFactor(layerId: string): number {
  if (layerId.startsWith('hair_bangs')) return 0.22; // bangs resist gravity more due to shorter length
  if (layerId === 'bg_hair_back') return 0.55;
  if (layerId.startsWith('hair_sidelock')) return 0.72; // long thin sidelocks follow gravity gracefully
  return 0.4;
}

/**
 * Multi-joint damped angular spring / pendulum chain for 2.5D hair strands.
 *
 * Guarantees:
 * - Joint 0 (root at scalp/temple) is strictly pinned at (0, 0).
 * - Arc-length-preserving kinematics prevent unnatural UV rubber stretching.
 * - Sub-stepped integration prevents NaN or explosion for dt <= 0 or large dt.
 * - settle(pose) yields exact deterministic static equilibrium for QA poses.
 */
export class HairPhysicsChain {
  readonly layerId: string;
  readonly config: RigPhysicsConfig;
  readonly jointCount: number;
  readonly strandLengthPx: number;

  private readonly angles: Float64Array;
  private readonly velocities: Float64Array;
  private readonly offsets: Point2D[];
  private readonly phaseSeed: number;
  private readonly maxJointAngle: number;
  private readonly gravityDrape: number;
  private lastAnchor: Point2D | null = null;

  constructor(layerId: string, config: RigPhysicsConfig, strandLengthPx: number) {
    this.layerId = layerId;
    this.config = {
      joints: Math.max(2, Math.round(Number.isFinite(config.joints) ? config.joints : 4)),
      stiffness: clamp(config.stiffness ?? 18, 2, 120),
      damping: clamp(config.damping ?? 0.85, 0.05, 0.995),
      gravity: clamp(config.gravity ?? 1.0, 0, 5),
      wind_weight: clamp(config.wind_weight ?? 0.3, 0, 3),
    };
    this.jointCount = this.config.joints;
    this.strandLengthPx = Math.max(16, Number.isFinite(strandLengthPx) ? strandLengthPx : 200);

    this.angles = new Float64Array(this.jointCount);
    this.velocities = new Float64Array(this.jointCount);
    this.offsets = Array.from({ length: this.jointCount }, () => ({ x: 0, y: 0 }));
    this.phaseSeed = hashLayerPhase(layerId);
    this.maxJointAngle = getMaxJointAngle(layerId);
    this.gravityDrape = getGravityDrapeFactor(layerId);
  }

  getOffsets(): readonly Point2D[] {
    return this.offsets;
  }

  reset(): void {
    this.angles.fill(0);
    this.velocities.fill(0);
    this.lastAnchor = null;
    for (let i = 0; i < this.jointCount; i++) {
      this.offsets[i].x = 0;
      this.offsets[i].y = 0;
    }
  }

  /**
   * Compute deterministic static equilibrium for a given pose (zero velocity, zero wind jitter).
   */
  settle(pose: Rig25DPose): readonly Point2D[] {
    this.velocities.fill(0);
    this.lastAnchor = null;

    const rollRad = clamp(pose.roll, -25, 25) * DEG_TO_RAD;
    const yawNorm = clamp(pose.yaw, -35, 35) / 30;
    const gravityScale = clamp(this.config.gravity, 0, 2.5);

    // In head-local space, gravity pulls hair toward -rollRad (vertical downward)
    const totalTargetAngle = clamp(
      -rollRad * this.gravityDrape * Math.min(1.2, gravityScale) - yawNorm * 0.045,
      -this.maxJointAngle * 1.4,
      this.maxJointAngle * 1.4,
    );

    this.angles[0] = 0;
    const segments = this.jointCount - 1;
    for (let j = 1; j < this.jointCount; j++) {
      const frac = j / segments;
      // Progressive smooth curve from pinned root (j=0) to free tip
      const localAngle = (totalTargetAngle / segments) * (0.65 + 0.7 * frac);
      this.angles[j] = clamp(localAngle, -this.maxJointAngle, this.maxJointAngle);
    }

    this.recomputeOffsets();
    return this.offsets;
  }

  /**
   * Advance the spring-pendulum chain by dt seconds.
   */
  step(
    dt: number,
    anchorPos: Point2D,
    headVelocity: HairHeadVelocity,
    breathPhase: number,
  ): readonly Point2D[] {
    if (!Number.isFinite(dt) || dt <= 0) {
      return this.offsets;
    }

    const clampedDt = Math.min(dt, MAX_DT);
    const safeAnchorX = Number.isFinite(anchorPos.x) ? anchorPos.x : 0;
    const safeAnchorY = Number.isFinite(anchorPos.y) ? anchorPos.y : 0;

    let vx = Number.isFinite(headVelocity.vx) ? headVelocity.vx : 0;
    let vy = Number.isFinite(headVelocity.vy) ? headVelocity.vy : 0;
    const omega = Number.isFinite(headVelocity.omega) ? headVelocity.omega : 0;
    const headRollRad = Number.isFinite(headVelocity.headRollRad ?? 0)
      ? (headVelocity.headRollRad ?? 0)
      : 0;
    const yawNorm = Number.isFinite(headVelocity.yawNorm ?? 0) ? (headVelocity.yawNorm ?? 0) : 0;
    const safeBreath = Number.isFinite(breathPhase) ? breathPhase : 0;

    // Incorporate anchor translation velocity if caller didn't supply explicit linear velocity
    if (this.lastAnchor !== null && vx === 0 && vy === 0) {
      vx = clamp((safeAnchorX - this.lastAnchor.x) / clampedDt, -2500, 2500);
      vy = clamp((safeAnchorY - this.lastAnchor.y) / clampedDt, -2500, 2500);
    }
    this.lastAnchor = { x: safeAnchorX, y: safeAnchorY };

    const steps = Math.max(1, Math.ceil(clampedDt / MAX_SUBSTEP));
    const subDt = clampedDt / steps;
    const segments = this.jointCount - 1;
    const segLen = this.strandLengthPx / segments;

    // Normalize stiffness/damping cleanly whether manifest uses [0..1] or [10..60] conventions
    const rawStiff = this.config.stiffness;
    const springK = rawStiff <= 2.0 ? 18 + rawStiff * 45 : clamp(rawStiff * 2.2, 16, 120);
    // Damping ratio in [0.12..0.95] -> exponential velocity decay rate
    const dampRatio = this.config.damping <= 1.0 ? this.config.damping : clamp(this.config.damping / 10, 0.2, 0.95);
    const dampingCoeff = 3.5 + dampRatio * 7.5;
    const gravityScale = clamp(this.config.gravity, 0, 2.5);
    const windWeight = this.config.wind_weight;

    // Target static equilibrium angle distributed smoothly across segments
    const totalGravityTarget = clamp(
      -headRollRad * this.gravityDrape * Math.min(1.2, gravityScale) - yawNorm * 0.04,
      -this.maxJointAngle * 1.4,
      this.maxJointAngle * 1.4,
    );

    // Inertial impulse from head motion (moving head right -> hair lags left => negative angle)
    const linearAccelImpulse = clamp(-vx / Math.max(180, segLen * 3.5), -14, 14);
    const verticalBounce = clamp(vy / Math.max(400, segLen * 6.0), -4, 4);
    const angularImpulse = clamp(-omega * 2.4, -12, 12);

    // Gentle organic idle breeze / breathing sway
    const breeze =
      windWeight *
      (Math.sin(safeBreath * 1.15 + this.phaseSeed) * 0.65 +
        Math.sin(safeBreath * 2.35 + this.phaseSeed * 1.7) * 0.35);

    for (let s = 0; s < steps; s++) {
      this.angles[0] = 0;
      this.velocities[0] = 0;

      for (let j = 1; j < this.jointCount; j++) {
        const frac = j / segments;
        const parentAngle = this.angles[j - 1];
        const eqAngle = (totalGravityTarget / segments) * (0.65 + 0.7 * frac);

        // Stiffness decreases gently toward tips so tips feel silky and responsive
        const jointK = springK * (1.2 - 0.35 * frac);
        const restoreTorque = -jointK * (this.angles[j] - eqAngle);

        // Subtle coupling to parent joint creates smooth wave propagation down the strand
        const couplingTorque = (parentAngle - this.angles[j]) * (springK * 0.18);

        // Inertia increases with distance from root
        const inertiaTorque =
          (linearAccelImpulse * (0.45 + 0.85 * frac) +
            angularImpulse * (0.5 + 0.7 * frac) +
            verticalBounce * Math.sin(this.angles[j]) * 0.6) *
          0.9;

        const windTorque = breeze * (0.35 + 0.85 * frac) * 0.9;

        const dampingTorque = -dampingCoeff * this.velocities[j];

        const acc = restoreTorque + couplingTorque + inertiaTorque + windTorque + dampingTorque;
        let nextVel = this.velocities[j] + acc * subDt;
        let nextAngle = this.angles[j] + nextVel * subDt;

        // Soft clamping at maxJointAngle so strands never fold or clip harshly
        if (nextAngle > this.maxJointAngle) {
          nextAngle = this.maxJointAngle;
          if (nextVel > 0) nextVel *= -0.15;
        } else if (nextAngle < -this.maxJointAngle) {
          nextAngle = -this.maxJointAngle;
          if (nextVel < 0) nextVel *= -0.15;
        }

        this.velocities[j] = Number.isFinite(nextVel) ? nextVel : 0;
        this.angles[j] = Number.isFinite(nextAngle) ? nextAngle : 0;
      }
    }

    this.recomputeOffsets();
    return this.offsets;
  }

  private recomputeOffsets(): void {
    const segments = this.jointCount - 1;
    const segLen = this.strandLengthPx / segments;

    this.offsets[0].x = 0;
    this.offsets[0].y = 0;

    let px = 0;
    let py = 0;
    let cumulativeAngle = 0;

    for (let j = 1; j < this.jointCount; j++) {
      cumulativeAngle += this.angles[j];
      const clampedCum = clamp(cumulativeAngle, -0.58, 0.58);
      px += Math.sin(clampedCum) * segLen;
      py += Math.cos(clampedCum) * segLen;
      this.offsets[j].x = px;
      this.offsets[j].y = py - j * segLen;
    }
  }
}

/**
 * Manages HairPhysicsChain instances for all physics-enabled layers in a RigData manifest.
 */
export class HairPhysicsSystem {
  private readonly chains = new Map<string, HairPhysicsChain>();

  constructor(rigData: RigData) {
    for (const layer of rigData.layers) {
      if (layer.physics && layer.physics.joints >= 2) {
        const strandLength = this.computeStrandLength(layer);
        this.chains.set(layer.id, new HairPhysicsChain(layer.id, layer.physics, strandLength));
      }
    }
  }

  private computeStrandLength(layer: RigLayerDef): number {
    // Strand hangs from root pivot (typically near top of bbox) to bottom of bbox
    const bottomY = layer.bbox.y + layer.bbox.height;
    const pivotToBottom = Math.max(layer.bbox.height * 0.5, bottomY - layer.pivot.y);
    return Math.max(32, pivotToBottom);
  }

  hasChain(layerId: string): boolean {
    return this.chains.has(layerId);
  }

  getChain(layerId: string): HairPhysicsChain | undefined {
    return this.chains.get(layerId);
  }

  getOffsets(layerId: string): readonly Point2D[] | null {
    return this.chains.get(layerId)?.getOffsets() ?? null;
  }

  resetAll(): void {
    for (const chain of this.chains.values()) {
      chain.reset();
    }
  }

  settleAll(pose: Rig25DPose): void {
    for (const chain of this.chains.values()) {
      chain.settle(pose);
    }
  }

  stepAll(
    dt: number,
    anchorByLayer: ReadonlyMap<string, Point2D>,
    headVelocity: HairHeadVelocity,
    breathPhase: number,
  ): void {
    const fallbackAnchor: Point2D = { x: 0, y: 0 };
    for (const [id, chain] of this.chains.entries()) {
      const anchor = anchorByLayer.get(id) ?? fallbackAnchor;
      chain.step(dt, anchor, headVelocity, breathPhase);
    }
  }
}

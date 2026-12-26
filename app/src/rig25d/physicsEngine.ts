/**
 * Multi-Point Damped Harmonic Pendulum Physics Engine (Live2D-Style).
 *
 * Drives `ParamHairSideL`, `ParamHairSideR`, `ParamHairFront`, and `ParamHairBack`
 * using 2-to-3 segment damped harmonic pendulums excited by `ParamAngleX`,
 * `ParamAngleZ`, and `ParamBodyAngleX` velocity & acceleration.
 *
 * Also exposes per-segment lateral bend values so long sidelocks and back hair
 * deform as smooth curved ribbons rather than rigid rotating sticks.
 */

import type { Live2DParamSnapshot, Live2DParameterBus } from './parameters';
import type { PhysicsChainConfig } from './types';

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(min, Math.min(max, v));
}

export class PendulumChain {
  readonly config: PhysicsChainConfig;
  readonly angles: Float32Array;
  readonly velocities: Float32Array;

  constructor(config: PhysicsChainConfig) {
    this.config = config;
    const segs = Math.max(2, Math.min(4, Math.round(config.segments)));
    this.angles = new Float32Array(segs);
    this.velocities = new Float32Array(segs);
  }

  reset(): void {
    this.angles.fill(0);
    this.velocities.fill(0);
  }

  /**
   * Advance the multi-segment pendulum by `dt` seconds given lateral drive acceleration
   * and static gravity lean (from head roll `ParamAngleZ`).
   */
  step(dt: number, driveAccel: number, gravityLean: number): number {
    if (!Number.isFinite(dt) || dt <= 0) {
      return this.getScalarOutput();
    }
    // Sub-step for unconditional numerical stability
    const clampedDt = Math.min(dt, 0.05);
    const subSteps = Math.max(1, Math.ceil(clampedDt / 0.008));
    const h = clampedDt / subSteps;

    const kBase = this.config.stiffness;
    const cBase = this.config.damping;
    const n = this.angles.length;

    for (let s = 0; s < subSteps; s++) {
      for (let i = 0; i < n; i++) {
        // Lower segments are slightly softer & follow parent segment angle
        const parentAngle = i === 0 ? 0 : this.angles[i - 1];
        const segScale = 1.0 - i * 0.14;
        const k = kBase * segScale;
        const c = cBase * (1.0 - i * 0.08);

        // Rest target blends parent orientation + gravity lean
        const target = parentAngle * 0.68 + gravityLean * (0.45 + 0.35 * i);
        const displacement = this.angles[i] - target;
        const externalForce = i === 0 ? driveAccel : driveAccel * (0.55 / (i + 0.5));
        const accel = -k * displacement - c * this.velocities[i] + externalForce;

        this.velocities[i] = clamp(this.velocities[i] + accel * h, -12, 12);
        this.angles[i] = clamp(this.angles[i] + this.velocities[i] * h, -1.25, 1.25);
      }
    }

    return this.getScalarOutput();
  }

  /**
   * Normalized scalar output in `[-1, 1]` suitable for Live2D `ParamHair*`.
   */
  getScalarOutput(): number {
    const n = this.angles.length;
    if (n === 0) return 0;
    let sum = 0;
    let wSum = 0;
    for (let i = 0; i < n; i++) {
      const w = i + 1;
      sum += this.angles[i] * w;
      wSum += w;
    }
    return clamp(sum / Math.max(1, wSum), -1, 1);
  }

  /**
   * Sample smooth curved lateral bend at normalized strand coordinate `v in [0, 1]`.
   * Strictly 0 at `v = 0` (root pinned to temple/scalp) and smoothly bent along tips.
   */
  sampleBend(v: number): number {
    const clampedV = clamp(v, 0, 1);
    if (clampedV <= 1e-5) return 0;
    const n = this.angles.length;
    const scaled = clampedV * n;
    const idx0 = Math.min(n - 1, Math.floor(scaled));
    const idx1 = Math.min(n - 1, idx0 + 1);
    const t = scaled - idx0;

    const a0 = idx0 === 0 ? 0 : this.angles[idx0 - 1];
    const a1 = this.angles[idx0];
    const a2 = this.angles[idx1];
    const blended = idx0 === 0
      ? a1 * (clampedV * clampedV)
      : a0 * (1 - t) + a1 * t * 0.65 + a2 * t * 0.35;

    return blended * Math.pow(clampedV, 1.25);
  }
}

export class Live2DPhysicsEngine {
  private readonly chains = new Map<string, PendulumChain>();
  private prevAngleX = 0;
  private prevAngleY = 0;
  private prevAngleZ = 0;
  private prevBodyX = 0;
  private prevVelX = 0;
  private prevVelY = 0;
  private prevVelZ = 0;
  private bounceY = 0;
  private bounceVelY = 0;
  private initialized = false;

  constructor(configs: PhysicsChainConfig[]) {
    for (const cfg of configs) {
      this.chains.set(cfg.param, new PendulumChain(cfg));
    }
  }

  reset(): void {
    this.prevAngleX = 0;
    this.prevAngleY = 0;
    this.prevAngleZ = 0;
    this.prevBodyX = 0;
    this.prevVelX = 0;
    this.prevVelY = 0;
    this.prevVelZ = 0;
    this.bounceY = 0;
    this.bounceVelY = 0;
    this.initialized = false;
    for (const chain of this.chains.values()) {
      chain.reset();
    }
  }

  /**
   * Step all pendulum chains and augmented head/hair bounce spring, writing follow-through
   * outputs into the Parameter Bus.
   */
  step(dt: number, bus: Live2DParameterBus, enabled = true): void {
    if (!enabled) {
      this.reset();
      bus.set('ParamHairFront', 0);
      bus.set('ParamHairSideL', 0);
      bus.set('ParamHairSideR', 0);
      bus.set('ParamHairBack', 0);
      return;
    }

    const angleX = bus.get('ParamAngleX') / 30;
    const angleY = bus.get('ParamAngleY') / 30;
    const angleZ = bus.get('ParamAngleZ') / 30;
    const bodyX = bus.get('ParamBodyAngleX') / 10;

    if (!this.initialized || dt <= 0) {
      this.prevAngleX = angleX;
      this.prevAngleY = angleY;
      this.prevAngleZ = angleZ;
      this.prevBodyX = bodyX;
      this.prevVelX = 0;
      this.prevVelY = 0;
      this.prevVelZ = 0;
      this.bounceY = 0;
      this.bounceVelY = 0;
      this.initialized = true;
      return;
    }

    const safeDt = Math.max(dt, 1 / 240);
    const velX = (angleX - this.prevAngleX) / safeDt;
    const velY = (angleY - this.prevAngleY) / safeDt;
    const velZ = (angleZ - this.prevAngleZ) / safeDt;
    const velBodyX = (bodyX - this.prevBodyX) / safeDt;

    const accX = clamp((velX - this.prevVelX) / safeDt, -20, 20);
    const accY = clamp((velY - this.prevVelY) / safeDt, -20, 20);
    const accZ = clamp((velZ - this.prevVelZ) / safeDt, -20, 20);

    this.prevAngleX = angleX;
    this.prevAngleY = angleY;
    this.prevAngleZ = angleZ;
    this.prevBodyX = bodyX;
    this.prevVelX = velX;
    this.prevVelY = velY;
    this.prevVelZ = velZ;

    // Augmented Head/Hair Bounce: subtle damped vertical spring excited by quick turns & nods
    const clampedDt = Math.min(dt, 0.05);
    const bounceDrive = clamp(
      -velY * 0.95 - accY * 0.05 + Math.abs(velX) * 0.35 + Math.abs(velZ) * 0.28,
      -6,
      6,
    );
    const bounceAccel = -140 * this.bounceY - 14 * this.bounceVelY + bounceDrive;
    this.bounceVelY = clamp(this.bounceVelY + bounceAccel * clampedDt, -8, 8);
    this.bounceY = clamp(this.bounceY + this.bounceVelY * clampedDt, -1, 1);
    if (Math.abs(this.bounceY) < 1e-4 && Math.abs(this.bounceVelY) < 1e-3 && Math.abs(bounceDrive) < 1e-4) {
      this.bounceY = 0;
      this.bounceVelY = 0;
    }

    for (const [paramId, chain] of this.chains.entries()) {
      const cfg = chain.config;
      // Inertial lag opposes sudden head turn/body sway + gentle gravity lean from head roll
      const drive =
        -(velX * 1.65 + accX * 0.10 + velBodyX * 0.95) * cfg.input_scale_x -
        (velZ * 1.25 + accZ * 0.08) * cfg.input_scale_z;
      const gravityLean = -angleZ * cfg.gravity * 0.48 - angleX * cfg.input_scale_x * 0.16;
      const output = chain.step(dt, drive, gravityLean);
      bus.set(paramId as keyof Live2DParamSnapshot, output);
    }
  }

  /**
   * Deterministically settle physics to the equilibrium of the current static pose
   * (used for deterministic QA captures; settles identically to 0.0 at neutral).
   */
  settle(bus: Live2DParameterBus, enabled = true): void {
    this.reset();
    if (!enabled) {
      bus.set('ParamHairFront', 0);
      bus.set('ParamHairSideL', 0);
      bus.set('ParamHairSideR', 0);
      bus.set('ParamHairBack', 0);
      return;
    }
    const angleX = bus.get('ParamAngleX');
    const angleY = bus.get('ParamAngleY');
    const angleZ = bus.get('ParamAngleZ');
    const bodyX = bus.get('ParamBodyAngleX');
    if (
      Math.abs(angleX) < 1e-6 &&
      Math.abs(angleY) < 1e-6 &&
      Math.abs(angleZ) < 1e-6 &&
      Math.abs(bodyX) < 1e-6
    ) {
      bus.set('ParamHairFront', 0);
      bus.set('ParamHairSideL', 0);
      bus.set('ParamHairSideR', 0);
      bus.set('ParamHairBack', 0);
      return;
    }
    // Step to steady-state gravity lean equilibrium
    for (let i = 0; i < 40; i++) {
      this.step(1 / 60, bus, true);
    }
    this.bounceY = 0;
    this.bounceVelY = 0;
  }

  /**
   * Normalized vertical follow-through bounce in `[-1, 1]` for silky hair/head micro-bounce.
   * Strictly 0.0 at neutral rest and after deterministic `settle()`.
   */
  getHairBounceY(): number {
    return this.bounceY;
  }

  getChain(param: string): PendulumChain | undefined {
    return this.chains.get(param);
  }
}

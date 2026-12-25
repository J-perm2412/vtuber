import { describe, expect, it } from 'vitest';
import {
  computeIdleBreathing,
  distributeHeadNeckRotation,
  extractHeadRotationFromMatrix,
} from './headRotation';

/**
 * Builds a column-major 4x4 rotation matrix for intrinsic YXZ Euler angles:
 * R = Ry(yaw) * Rx(pitch) * Rz(roll)
 */
function buildColumnMajorYXZMatrix(
  pitch: number,
  yaw: number,
  roll: number,
): Float32Array {
  const cx = Math.cos(pitch);
  const sx = Math.sin(pitch);
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const cz = Math.cos(roll);
  const sz = Math.sin(roll);

  const r00 = cy * cz + sy * sx * sz;
  const r01 = -cy * sz + sy * sx * cz;
  const r02 = sy * cx;

  const r10 = cx * sz;
  const r11 = cx * cz;
  const r12 = -sx;

  const r20 = -sy * cz + cy * sx * sz;
  const r21 = sy * sz + cy * sx * cz;
  const r22 = cy * cx;

  return new Float32Array([
    r00, r10, r20, 0,
    r01, r11, r21, 0,
    r02, r12, r22, 0,
    0, 0, 0, 1,
  ]);
}

describe('headRotation math', () => {
  it('returns zero Euler angles for the identity matrix', () => {
    const identity = [
      1, 0, 0, 0,
      0, 1, 0, 0,
      0, 0, 1, 0,
      0, 0, 0, 1,
    ];
    const rot = extractHeadRotationFromMatrix(identity);
    expect(rot.pitch).toBeCloseTo(0, 6);
    expect(rot.yaw).toBeCloseTo(0, 6);
    expect(rot.roll).toBeCloseTo(0, 6);
  });

  it('accurately extracts pure pitch, yaw, roll, and combined YXZ rotations', () => {
    const pitchOnly = extractHeadRotationFromMatrix(
      buildColumnMajorYXZMatrix(0.28, 0, 0),
    );
    expect(pitchOnly.pitch).toBeCloseTo(0.28, 5);
    expect(pitchOnly.yaw).toBeCloseTo(0, 5);
    expect(pitchOnly.roll).toBeCloseTo(0, 5);

    const yawOnly = extractHeadRotationFromMatrix(
      buildColumnMajorYXZMatrix(0, -0.42, 0),
    );
    expect(yawOnly.pitch).toBeCloseTo(0, 5);
    expect(yawOnly.yaw).toBeCloseTo(-0.42, 5);
    expect(yawOnly.roll).toBeCloseTo(0, 5);

    const rollOnly = extractHeadRotationFromMatrix(
      buildColumnMajorYXZMatrix(0, 0, 0.24),
    );
    expect(rollOnly.pitch).toBeCloseTo(0, 5);
    expect(rollOnly.yaw).toBeCloseTo(0, 5);
    expect(rollOnly.roll).toBeCloseTo(0.24, 5);

    const combined = extractHeadRotationFromMatrix(
      buildColumnMajorYXZMatrix(0.22, -0.35, 0.17),
    );
    expect(combined.pitch).toBeCloseTo(0.22, 5);
    expect(combined.yaw).toBeCloseTo(-0.35, 5);
    expect(combined.roll).toBeCloseTo(0.17, 5);
  });

  it('supports mirror inversion and clamps extreme angles within configured limits', () => {
    const mirrored = extractHeadRotationFromMatrix(
      buildColumnMajorYXZMatrix(0.2, 0.35, 0.15),
      { mirror: true },
    );
    expect(mirrored.pitch).toBeCloseTo(0.2, 5);
    expect(mirrored.yaw).toBeCloseTo(-0.35, 5);
    expect(mirrored.roll).toBeCloseTo(-0.15, 5);

    const extreme = extractHeadRotationFromMatrix(
      buildColumnMajorYXZMatrix(1.2, -1.4, 1.1),
      { maxPitch: 0.6, maxYaw: 0.8, maxRoll: 0.5 },
    );
    expect(extreme.pitch).toBeLessThanOrEqual(0.6);
    expect(extreme.yaw).toBeGreaterThanOrEqual(-0.8);
    expect(extreme.roll).toBeLessThanOrEqual(0.5);
  });

  it('returns zero safely for malformed matrices', () => {
    expect(extractHeadRotationFromMatrix([])).toEqual({
      pitch: 0,
      yaw: 0,
      roll: 0,
    });
  });

  it('splits head rotation exactly 30% neck / 70% head', () => {
    const input = { pitch: 0.4, yaw: -0.6, roll: 0.2 };
    const split = distributeHeadNeckRotation(input);

    expect(split.neck.pitch).toBeCloseTo(0.12, 6);
    expect(split.neck.yaw).toBeCloseTo(-0.18, 6);
    expect(split.neck.roll).toBeCloseTo(0.06, 6);

    expect(split.head.pitch).toBeCloseTo(0.28, 6);
    expect(split.head.yaw).toBeCloseTo(-0.42, 6);
    expect(split.head.roll).toBeCloseTo(0.14, 6);

    // Recombined sum equals original rotation
    expect(split.neck.pitch + split.head.pitch).toBeCloseTo(input.pitch, 6);
    expect(split.neck.yaw + split.head.yaw).toBeCloseTo(input.yaw, 6);
    expect(split.neck.roll + split.head.roll).toBeCloseTo(input.roll, 6);
  });

  it('produces bounded, periodic idle breathing motion', () => {
    const period = 4.6;
    const atZero = computeIdleBreathing(0);
    const atOnePeriod = computeIdleBreathing(period);
    // Breathing chest pitch repeats with the 4.6s period
    expect(atOnePeriod.chestPitch).toBeCloseTo(atZero.chestPitch, 5);

    for (let i = 0; i < 100; i++) {
      const pose = computeIdleBreathing(i * 0.23);
      expect(Math.abs(pose.chestPitch)).toBeLessThan(0.03);
      expect(Math.abs(pose.spinePitch)).toBeLessThan(0.02);
      expect(Math.abs(pose.headRoll)).toBeLessThan(0.02);
      expect(pose.shoulderLift).toBeGreaterThanOrEqual(-0.001);
      expect(pose.shoulderLift).toBeLessThan(0.01);
    }
  });
});

import type { ExpressionPreset, Rig25DPose } from '../rig25d/types';

export interface CursorLookOffset {
  /** Normalized horizontal look offset [-1, 1] */
  x: number;
  /** Normalized vertical look offset [-1, 1] */
  y: number;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

function getEyeSmileForExpression(expression: ExpressionPreset): number {
  switch (expression) {
    case 'gentle_smile':
      return 0.85;
    case 'blush':
      return 0.35;
    default:
      return 0;
  }
}

function getMouthFormForExpression(expression: ExpressionPreset): number {
  switch (expression) {
    case 'gentle_smile':
      return 0.85;
    case 'melancholic':
      return -0.65;
    case 'blush':
      return 0.3;
    case 'surprised':
      return -0.15;
    case 'calm':
    default:
      return 0;
  }
}

function getCheekForExpression(expression: ExpressionPreset): number {
  switch (expression) {
    case 'blush':
      return 1.0;
    case 'gentle_smile':
      return 0.45;
    default:
      return 0;
  }
}

function getBrowOffsetForExpression(expression: ExpressionPreset): number {
  switch (expression) {
    case 'surprised':
      return 0.45;
    case 'melancholic':
      return -0.35;
    case 'gentle_smile':
      return 0.15;
    case 'blush':
      return 0.08;
    case 'calm':
    default:
      return 0;
  }
}

/**
 * Pure deterministic mapping from studio Rig25DPose (+ optional cursor look-at offset)
 * to standard Live2D Cubism 4/5 Core parameter IDs.
 *
 * Any parameter ID absent in a specific .moc3 model is gracefully ignored by the stage.
 */
export function mapPoseToCubismParams(
  pose: Rig25DPose,
  cursor?: CursorLookOffset,
): Record<string, number> {
  const cx = cursor ? clamp(cursor.x, -1, 1) : 0;
  const cy = cursor ? clamp(cursor.y, -1, 1) : 0;

  const angleX = clamp(pose.yaw + cx * 8, -30, 30);
  const angleY = clamp(pose.pitch + cy * 6, -30, 30);
  const angleZ = clamp(pose.roll - cx * 3.5, -30, 30);

  const bodyAngleX = clamp(angleX * 0.35, -10, 10);
  const bodyAngleY = clamp(angleY * 0.28, -10, 10);
  const bodyAngleZ = clamp(angleZ * 0.3, -10, 10);

  const eyeLOpen = clamp(1 - pose.blinkLeft, 0, 1);
  const eyeROpen = clamp(1 - pose.blinkRight, 0, 1);

  const eyeBallX = clamp(pose.eyeX + cx * 0.65, -1, 1);
  const eyeBallY = clamp(pose.eyeY + cy * 0.55, -1, 1);

  const eyeSmile = getEyeSmileForExpression(pose.expression);
  const browY = clamp(
    (pose.browLift ?? 0) + getBrowOffsetForExpression(pose.expression),
    -1,
    1,
  );
  const mouthOpenY = clamp(pose.mouthOpen, 0, 1);
  const mouthForm = clamp(getMouthFormForExpression(pose.expression), -1, 1);
  const cheek = clamp(getCheekForExpression(pose.expression), 0, 1);
  const breath = clamp(pose.breathing ?? 0, 0, 1);

  return {
    ParamAngleX: angleX,
    ParamAngleY: angleY,
    ParamAngleZ: angleZ,
    ParamBodyAngleX: bodyAngleX,
    ParamBodyAngleY: bodyAngleY,
    ParamBodyAngleZ: bodyAngleZ,
    ParamEyeLOpen: eyeLOpen,
    ParamEyeROpen: eyeROpen,
    ParamEyeBallX: eyeBallX,
    ParamEyeBallY: eyeBallY,
    ParamEyeLSmile: eyeSmile,
    ParamEyeRSmile: eyeSmile,
    ParamBrowLY: browY,
    ParamBrowRY: browY,
    ParamMouthOpenY: mouthOpenY,
    ParamMouthForm: mouthForm,
    ParamCheek: cheek,
    ParamBreath: breath,
  };
}

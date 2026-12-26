import type { Rig25DPose } from '../rig25d/types';

export type BuiltInAvatarModelId = 'kazusa_25d' | 'kazusa_live2d';
export type AvatarModelId = BuiltInAvatarModelId | 'custom_live2d';
export type StageEngineType = 'live2d-cubism' | 'rig25d';

export interface BuiltInAvatarModelOption {
  id: BuiltInAvatarModelId;
  label: string;
  shortLabel: string;
  engine: StageEngineType;
  modelUrl: string;
  badge: string;
  description: string;
}

export interface NativeMotionGroupInfo {
  group: string;
  count: number;
}

export interface Live2DCubismDebugInfo {
  ready: boolean;
  engine: 'live2d-cubism';
  mode: 'live2d-cubism';
  modelId: AvatarModelId;
  modelName: string;
  layerCount: number;
  parameterCount: number;
  drawableCount: number;
  canvasWidth: number;
  canvasHeight: number;
  ingestionMode: string;
  pose: Rig25DPose;
  parameters: Record<string, number>;
  motions: NativeMotionGroupInfo[];
  expressions: string[];
}

export const BUILTIN_AVATAR_MODELS: BuiltInAvatarModelOption[] = [
  {
    id: 'kazusa_25d',
    label: 'Touma Kazusa (2.5D Preview)',
    shortLabel: 'Kazusa 2.5D',
    engine: 'rig25d',
    modelUrl: '/character/bindings.json',
    badge: '2.5D Mesh',
    description:
      'Default Touma Kazusa 18-layer PixiJS v8 deformable mesh artwork rig',
  },
  {
    id: 'kazusa_live2d',
    label: 'Touma Kazusa (Live2D Cubism 4)',
    shortLabel: 'Kazusa Live2D',
    engine: 'live2d-cubism',
    modelUrl: '/live2d/models/Kazusa/Kazusa.model3.json',
    badge: 'Cubism 4',
    description:
      'Local Live2D Cubism 4/5 export at app/public/live2d/models/Kazusa/Kazusa.model3.json',
  },
];

export const DEFAULT_AVATAR_MODEL_ID: BuiltInAvatarModelId = 'kazusa_25d';

export function isBuiltInAvatarModelId(
  value: string | null | undefined,
): value is BuiltInAvatarModelId {
  return value === 'kazusa_25d' || value === 'kazusa_live2d';
}

export function getBuiltInAvatarModel(
  id: BuiltInAvatarModelId,
): BuiltInAvatarModelOption {
  return (
    BUILTIN_AVATAR_MODELS.find((m) => m.id === id) ?? BUILTIN_AVATAR_MODELS[0]
  );
}

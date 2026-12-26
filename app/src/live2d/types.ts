import type { Rig25DPose } from '../rig25d/types';

export type BuiltInAvatarModelId = 'hiyori' | 'haru' | 'kazusa_25d';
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
    id: 'hiyori',
    label: 'Hiyori (Live2D Cubism 4)',
    shortLabel: 'Hiyori',
    engine: 'live2d-cubism',
    modelUrl: '/live2d/models/Hiyori/Hiyori.model3.json',
    badge: 'Cubism 4',
    description: 'Official Live2D Cubism 4 model with native hair/ribbon physics & 10 motions',
  },
  {
    id: 'haru',
    label: 'Haru (Live2D Cubism 4)',
    shortLabel: 'Haru',
    engine: 'live2d-cubism',
    modelUrl: '/live2d/models/Haru/Haru.model3.json',
    badge: 'Cubism 4',
    description: 'Official Live2D Cubism 4 model with 8 native expressions (F01–F08) & physics',
  },
  {
    id: 'kazusa_25d',
    label: 'Kazusa (2.5D Fallback)',
    shortLabel: 'Kazusa 2.5D',
    engine: 'rig25d',
    modelUrl: '/character/bindings.json',
    badge: '2.5D Mesh',
    description: 'Built-in 18-layer PixiJS v8 deformable mesh artwork rig',
  },
];

export const DEFAULT_AVATAR_MODEL_ID: BuiltInAvatarModelId = 'hiyori';

export function isBuiltInAvatarModelId(
  value: string | null | undefined,
): value is BuiltInAvatarModelId {
  return value === 'hiyori' || value === 'haru' || value === 'kazusa_25d';
}

export function getBuiltInAvatarModel(
  id: BuiltInAvatarModelId,
): BuiltInAvatarModelOption {
  return (
    BUILTIN_AVATAR_MODELS.find((m) => m.id === id) ?? BUILTIN_AVATAR_MODELS[0]
  );
}

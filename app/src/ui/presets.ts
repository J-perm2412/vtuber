import type {
  BackgroundMode,
  ExpressionPreset,
  NamedPosePreset,
  TrackingMode,
  VowelShape,
} from '../tracking/types';
import { isNamedPosePreset } from '../tracking/types';

export interface CameraFraming {
  zoom: number;
  panX: number;
  panY: number;
}

export interface CameraPresetItem {
  id: string;
  label: string;
  framing: CameraFraming;
  builtIn: boolean;
}

export interface ExpressionOption {
  id: ExpressionPreset;
  hotkey: string;
  label: string;
  viLabel: string;
  subtitle: string;
}

export interface QaPoseOption {
  id: NamedPosePreset;
  label: string;
}

export const CUSTOM_CAMERA_PRESETS_KEY =
  'nocturne_25d_custom_camera_presets_v1';

/**
 * Built-in 2.5D camera framing presets calibrated to Rig25DStage
 * (zoom = 1.0 fits full character cleanly; +panY shifts character downward to frame upper head).
 */
export const BUILTIN_CAMERA_PRESETS: CameraPresetItem[] = [
  {
    id: 'full-bust',
    label: 'Full Bust',
    builtIn: true,
    framing: {
      zoom: 1.0,
      panX: 0,
      panY: 0,
    },
  },
  {
    id: 'portrait',
    label: 'Portrait Close-up',
    builtIn: true,
    framing: {
      zoom: 1.55,
      panX: 0,
      panY: 195,
    },
  },
  {
    id: 'upper-body',
    label: 'Upper Body',
    builtIn: true,
    framing: {
      zoom: 0.9,
      panX: 0,
      panY: -18,
    },
  },
];

export const DEFAULT_CAMERA_PRESET = BUILTIN_CAMERA_PRESETS[0]; // Full Bust

export const EXPRESSION_OPTIONS: ExpressionOption[] = [
  {
    id: 'calm',
    hotkey: '1',
    label: 'Calm',
    viLabel: 'Điềm tĩnh',
    subtitle: 'Poised neutral VN gaze',
  },
  {
    id: 'gentle_smile',
    hotkey: '2',
    label: 'Gentle Smile',
    viLabel: 'Cười nhẹ',
    subtitle: 'Soft warm smile & subtle cheek glow',
  },
  {
    id: 'blush',
    hotkey: '3',
    label: 'Blush',
    viLabel: 'Đỏ mặt',
    subtitle: 'Delicate rose cheek overlay',
  },
  {
    id: 'melancholic',
    hotkey: '4',
    label: 'Melancholic',
    viLabel: 'U sầu',
    subtitle: 'Wistful brow tilt & softened mouth',
  },
  {
    id: 'surprised',
    hotkey: '5',
    label: 'Surprised',
    viLabel: 'Ngạc nhiên',
    subtitle: 'Widened almond eyes & lifted brows',
  },
];

export const QA_POSE_OPTIONS: QaPoseOption[] = [
  { id: 'neutral', label: 'Neutral' },
  { id: 'yaw_left', label: 'Yaw L' },
  { id: 'yaw_right', label: 'Yaw R' },
  { id: 'pitch_up', label: 'Pitch Up' },
  { id: 'blink', label: 'Blink' },
  { id: 'mouth_open', label: 'Mouth Open' },
];

export const VOWEL_OPTIONS: Array<{ id: VowelShape; label: string }> = [
  { id: 'neutral', label: 'Neutral' },
  { id: 'a', label: 'A' },
  { id: 'i', label: 'I' },
  { id: 'u', label: 'U' },
  { id: 'e', label: 'E' },
  { id: 'o', label: 'O' },
];

export interface InitialQueryConfig {
  trackingMode: TrackingMode;
  initialPosePreset: NamedPosePreset | null;
  backgroundMode: BackgroundMode;
  hudVisible: boolean;
  bootedWithHiddenHud: boolean;
}

export function parseInitialQueryConfig(search: string): InitialQueryConfig {
  const params = new URLSearchParams(search);

  const rawPose = params.get('pose')?.toLowerCase().trim() ?? '';
  const initialPosePreset: NamedPosePreset | null = isNamedPosePreset(rawPose)
    ? rawPose
    : null;

  const rawMode = params.get('mode')?.toLowerCase().trim();
  let trackingMode: TrackingMode;
  if (initialPosePreset) {
    trackingMode = 'pose';
  } else if (
    rawMode === 'demo' ||
    rawMode === 'pose' ||
    rawMode === 'webcam' ||
    rawMode === 'audio'
  ) {
    trackingMode = rawMode;
  } else {
    trackingMode = 'demo';
  }

  const rawBg = params.get('bg')?.toLowerCase().trim();
  const backgroundMode: BackgroundMode =
    rawBg === 'transparent' || rawBg === 'chroma' || rawBg === 'piano'
      ? rawBg
      : 'piano';

  const rawHud = params.get('hud');
  const hudVisible = rawHud !== '0' && rawHud?.toLowerCase() !== 'false';

  return {
    trackingMode,
    initialPosePreset,
    backgroundMode,
    hudVisible,
    bootedWithHiddenHud: !hudVisible,
  };
}

export type InitialModelQueryId = 'hiyori' | 'haru' | 'kazusa_25d';

export function parseInitialModelId(search: string): InitialModelQueryId {
  const params = new URLSearchParams(search);
  const rawModel = params.get('model')?.toLowerCase().trim();
  if (rawModel === 'haru') return 'haru';
  if (rawModel === 'kazusa' || rawModel === 'kazusa_25d' || rawModel === '25d') {
    return 'kazusa_25d';
  }
  return 'hiyori';
}

export function buildObsBrowserSourceUrl(
  trackingMode: TrackingMode,
  backgroundMode: 'transparent' | 'chroma' = 'transparent',
): string {
  const origin =
    typeof window !== 'undefined' && window.location.origin !== 'null'
      ? `${window.location.origin}${window.location.pathname}`
      : 'http://localhost:5173/';
  const url = new URL(origin);
  url.searchParams.set('bg', backgroundMode);
  url.searchParams.set('hud', '0');
  if (trackingMode !== 'demo') {
    url.searchParams.set('mode', trackingMode);
  }
  return url.toString();
}

export function loadCustomCameraPresets(): CameraPresetItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(CUSTOM_CAMERA_PRESETS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is CameraPresetItem =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as CameraPresetItem).id === 'string' &&
        typeof (item as CameraPresetItem).label === 'string' &&
        typeof (item as CameraPresetItem).framing?.zoom === 'number' &&
        typeof (item as CameraPresetItem).framing?.panX === 'number' &&
        typeof (item as CameraPresetItem).framing?.panY === 'number',
    );
  } catch {
    return [];
  }
}

export function saveCustomCameraPresets(presets: CameraPresetItem[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      CUSTOM_CAMERA_PRESETS_KEY,
      JSON.stringify(presets),
    );
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

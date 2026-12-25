import type {
  BackgroundMode,
  EmotionPresetId,
  TrackingMode,
} from '../tracking/types';
import type { CameraPose } from '../vfx/vnSceneManager';

export interface CameraPresetItem {
  id: string;
  label: string;
  pose: CameraPose;
  builtIn: boolean;
}

export interface EmotionOption {
  id: EmotionPresetId;
  hotkey: string;
  label: string;
  subtitle: string;
}

export const CUSTOM_CAMERA_PRESETS_KEY = 'nocturne_vrm_custom_camera_presets_v1';

/**
 * Calibrated for 32° telephoto FOV on standard 1.64m mature VN humanoid coordinates
 * (eye level ≈ 1.48m, shoulders ≈ 1.24m) so both built-in heroine and dropped .vrm
 * models frame with poised visual-novel elegance.
 */
export const BUILTIN_CAMERA_PRESETS: CameraPresetItem[] = [
  {
    id: 'portrait',
    label: 'Portrait',
    builtIn: true,
    pose: {
      position: [0.02, 1.44, 0.74],
      target: [0.0, 1.41, 0.0],
    },
  },
  {
    id: 'bust',
    label: 'Bust VN',
    builtIn: true,
    pose: {
      position: [0.03, 1.35, 1.24],
      target: [0.0, 1.29, 0.0],
    },
  },
  {
    id: 'half-body',
    label: 'Half Body',
    builtIn: true,
    pose: {
      position: [0.06, 1.25, 1.74],
      target: [0.0, 1.16, 0.0],
    },
  },
];

export const DEFAULT_CAMERA_PRESET = BUILTIN_CAMERA_PRESETS[1]; // Bust VN

export const EMOTION_OPTIONS: EmotionOption[] = [
  {
    id: 'gentleSmile',
    hotkey: '1',
    label: 'Gentle Smile',
    subtitle: 'Soft concert-hall warmth',
  },
  {
    id: 'melancholic',
    hotkey: '2',
    label: 'Melancholic',
    subtitle: 'Wistful early-2010s VN gaze',
  },
  {
    id: 'softBlush',
    hotkey: '3',
    label: 'Soft Blush',
    subtitle: 'Delicate rose cheek tint',
  },
  {
    id: 'surprised',
    hotkey: '4',
    label: 'Surprised',
    subtitle: 'Widened gaze & raised brows',
  },
  {
    id: 'closedEyes',
    hotkey: '5',
    label: 'Closed Eyes',
    subtitle: 'Serene closed-eye poise',
  },
  {
    id: 'neutral',
    hotkey: '0',
    label: 'Neutral',
    subtitle: 'Natural live tracking',
  },
];

export interface InitialQueryConfig {
  trackingMode: TrackingMode;
  backgroundMode: BackgroundMode;
  hudVisible: boolean;
  bootedWithHiddenHud: boolean;
}

export function parseInitialQueryConfig(search: string): InitialQueryConfig {
  const params = new URLSearchParams(search);

  const rawMode = params.get('mode')?.toLowerCase();
  const trackingMode: TrackingMode =
    rawMode === 'webcam' || rawMode === 'audio' || rawMode === 'demo'
      ? rawMode
      : 'demo';

  const rawBg = params.get('bg')?.toLowerCase();
  const backgroundMode: BackgroundMode =
    rawBg === 'transparent' || rawBg === 'chroma' || rawBg === 'piano'
      ? rawBg
      : 'piano';

  const rawHud = params.get('hud');
  const hudVisible = rawHud !== '0' && rawHud?.toLowerCase() !== 'false';

  return {
    trackingMode,
    backgroundMode,
    hudVisible,
    bootedWithHiddenHud: !hudVisible,
  };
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
  url.searchParams.set('mode', trackingMode);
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
        Array.isArray((item as CameraPresetItem).pose?.position) &&
        Array.isArray((item as CameraPresetItem).pose?.target),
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

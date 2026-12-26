import { describe, expect, it } from 'vitest';
import {
  buildObsBrowserSourceUrl,
  EXPRESSION_OPTIONS,
  parseInitialModelId,
  parseInitialQueryConfig,
} from './presets';

describe('ui/presets query parsing & OBS URL builder', () => {
  it('defaults to demo mode, piano backdrop, and visible HUD when no query params are provided', () => {
    const cfg = parseInitialQueryConfig('');
    expect(cfg).toEqual({
      trackingMode: 'demo',
      initialPosePreset: null,
      backgroundMode: 'piano',
      hudVisible: true,
      bootedWithHiddenHud: false,
    });
  });

  it('defaults to Touma Kazusa 2.5D Preview and supports ?model=kazusa_live2d', () => {
    expect(parseInitialModelId('')).toBe('kazusa_25d');
    expect(parseInitialModelId('?model=kazusa_25d')).toBe('kazusa_25d');
    expect(parseInitialModelId('?model=kazusa_live2d')).toBe('kazusa_live2d');
    expect(parseInitialModelId('?model=live2d')).toBe('kazusa_live2d');
    expect(parseInitialModelId('?model=unknown')).toBe('kazusa_25d');
  });

  it('switches automatically to static pose mode when ?pose= preset is specified', () => {
    const cfg = parseInitialQueryConfig('?pose=yaw_left&bg=transparent&hud=0');
    expect(cfg.trackingMode).toBe('pose');
    expect(cfg.initialPosePreset).toBe('yaw_left');
    expect(cfg.backgroundMode).toBe('transparent');
    expect(cfg.hudVisible).toBe(false);
    expect(cfg.bootedWithHiddenHud).toBe(true);
  });

  it('parses all supported tracking modes and backgrounds cleanly', () => {
    expect(parseInitialQueryConfig('?mode=webcam&bg=chroma&hud=1')).toEqual({
      trackingMode: 'webcam',
      initialPosePreset: null,
      backgroundMode: 'chroma',
      hudVisible: true,
      bootedWithHiddenHud: false,
    });

    expect(parseInitialQueryConfig('?mode=audio&hud=false')).toEqual({
      trackingMode: 'audio',
      initialPosePreset: null,
      backgroundMode: 'piano',
      hudVisible: false,
      bootedWithHiddenHud: true,
    });

    // Unknown pose name falls back safely without crashing
    expect(parseInitialQueryConfig('?pose=nonexistent').initialPosePreset).toBeNull();
  });

  it('exposes exact 1-5 expression hotkeys and builds clean OBS Browser Source URLs', () => {
    expect(EXPRESSION_OPTIONS.map((e) => `${e.hotkey}:${e.id}`)).toEqual([
      '1:calm',
      '2:gentle_smile',
      '3:blush',
      '4:melancholic',
      '5:surprised',
    ]);

    const url = buildObsBrowserSourceUrl('demo', 'transparent');
    expect(url).toContain('bg=transparent');
    expect(url).toContain('hud=0');
  });
});

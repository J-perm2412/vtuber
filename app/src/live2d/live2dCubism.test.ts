import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { createDefaultRig25DPose } from '../rig25d/types';
import { mapPoseToCubismParams } from './paramMapper';
import {
  BUILTIN_AVATAR_MODELS,
  DEFAULT_AVATAR_MODEL_ID,
  getBuiltInAvatarModel,
  isBuiltInAvatarModelId,
} from './types';
import {
  deriveModelNameFromPath,
  extractLive2DFilesFromZip,
  findModel3JsonPath,
  normalizeZipEntryPaths,
  prepareDroppedLive2DFiles,
} from './zipModelLoader';

describe('live2d/paramMapper', () => {
  it('maps neutral pose cleanly to standard Cubism 4 Core parameters', () => {
    const pose = createDefaultRig25DPose();
    const params = mapPoseToCubismParams(pose);

    expect(params.ParamAngleX).toBe(0);
    expect(params.ParamAngleY).toBe(0);
    expect(params.ParamAngleZ).toBe(0);
    expect(params.ParamBodyAngleX).toBe(0);
    expect(params.ParamEyeLOpen).toBe(1);
    expect(params.ParamEyeROpen).toBe(1);
    expect(params.ParamMouthOpenY).toBe(0);
    expect(params.ParamMouthForm).toBe(0);
    expect(params.ParamCheek).toBe(0);
    expect(params.ParamBreath).toBe(0);
  });

  it('couples head rotation to body rotation and clamps to Cubism limits', () => {
    const pose = {
      ...createDefaultRig25DPose(),
      yaw: -25,
      pitch: 15,
      roll: 10,
      blinkLeft: 1,
      blinkRight: 0.4,
      eyeX: 0.6,
      eyeY: -0.3,
      mouthOpen: 0.85,
      breathing: 0.5,
    };

    const params = mapPoseToCubismParams(pose);
    expect(params.ParamAngleX).toBe(-25);
    expect(params.ParamAngleY).toBe(15);
    expect(params.ParamAngleZ).toBe(10);
    expect(params.ParamBodyAngleX).toBeCloseTo(-8.75, 4);
    expect(params.ParamBodyAngleY).toBeCloseTo(4.2, 4);
    expect(params.ParamBodyAngleZ).toBeCloseTo(3.0, 4);
    expect(params.ParamEyeLOpen).toBe(0);
    expect(params.ParamEyeROpen).toBeCloseTo(0.6, 4);
    expect(params.ParamEyeBallX).toBe(0.6);
    expect(params.ParamEyeBallY).toBe(-0.3);
    expect(params.ParamMouthOpenY).toBe(0.85);
    expect(params.ParamBreath).toBe(0.5);

    // Extreme values clamp cleanly
    const extreme = mapPoseToCubismParams({
      ...pose,
      yaw: 90,
      pitch: -90,
      blinkLeft: 2,
      mouthOpen: -1,
    });
    expect(extreme.ParamAngleX).toBe(30);
    expect(extreme.ParamAngleY).toBe(-30);
    expect(extreme.ParamBodyAngleX).toBe(10);
    expect(extreme.ParamEyeLOpen).toBe(0);
    expect(extreme.ParamMouthOpenY).toBe(0);
  });

  it('maps expression presets and cursor look-at offsets accurately', () => {
    const smile = mapPoseToCubismParams({
      ...createDefaultRig25DPose(),
      expression: 'gentle_smile',
    });
    expect(smile.ParamEyeLSmile).toBe(0.85);
    expect(smile.ParamEyeRSmile).toBe(0.85);
    expect(smile.ParamMouthForm).toBe(0.85);
    expect(smile.ParamCheek).toBe(0.45);

    const blush = mapPoseToCubismParams({
      ...createDefaultRig25DPose(),
      expression: 'blush',
    });
    expect(blush.ParamCheek).toBe(1.0);
    expect(blush.ParamEyeLSmile).toBe(0.35);

    const melancholic = mapPoseToCubismParams({
      ...createDefaultRig25DPose(),
      expression: 'melancholic',
    });
    expect(melancholic.ParamMouthForm).toBe(-0.65);
    expect(melancholic.ParamBrowLY).toBe(-0.35);

    const looked = mapPoseToCubismParams(createDefaultRig25DPose(), {
      x: 1,
      y: -0.5,
    });
    expect(looked.ParamAngleX).toBe(8);
    expect(looked.ParamAngleY).toBe(-3);
    expect(looked.ParamEyeBallX).toBe(0.65);
  });
});

describe('live2d/zipModelLoader', () => {
  it('strips shared root folders and macOS/Windows junk entries', () => {
    const normalized = normalizeZipEntryPaths([
      '__MACOSX/Kazusa/._Kazusa.model3.json',
      'Kazusa/.DS_Store',
      'Kazusa/Kazusa.model3.json',
      'Kazusa/Kazusa.moc3',
      'Kazusa/Kazusa.2048/texture_00.png',
      'Kazusa/motions/Kazusa_m01.motion3.json',
    ]);

    expect(Array.from(normalized.values())).toEqual([
      'Kazusa.model3.json',
      'Kazusa.moc3',
      'Kazusa.2048/texture_00.png',
      'motions/Kazusa_m01.motion3.json',
    ]);
  });

  it('finds the shallowest .model3.json and derives model name cleanly', () => {
    const found = findModel3JsonPath([
      'extra/nested/Other.model3.json',
      'Kazusa.model3.json',
      'Kazusa.moc3',
    ]);
    expect(found).toBe('Kazusa.model3.json');
    expect(deriveModelNameFromPath('models/Kazusa/Kazusa.model3.json')).toBe(
      'Kazusa',
    );
  });

  it('extracts a real JSZip archive into File[] with normalized webkitRelativePath', async () => {
    const zip = new JSZip();
    zip.file(
      'MyAvatar/MyAvatar.model3.json',
      JSON.stringify({ Version: 3, FileReferences: { Moc: 'MyAvatar.moc3' } }),
    );
    zip.file('MyAvatar/MyAvatar.moc3', new Uint8Array([0x4d, 0x4f, 0x43, 0x33]));
    zip.file('MyAvatar/MyAvatar.2048/texture_00.png', new Uint8Array([1, 2, 3]));
    zip.file('__MACOSX/MyAvatar/._junk', 'ignore');

    const zipBytes = await zip.generateAsync({ type: 'arraybuffer' });
    const zipFile = new File([zipBytes], 'MyAvatar.zip', {
      type: 'application/zip',
    });

    const prepared = await extractLive2DFilesFromZip(zipFile);
    expect(prepared.modelName).toBe('MyAvatar');
    expect(prepared.model3Path).toBe('MyAvatar/MyAvatar.model3.json');
    expect(prepared.files.length).toBe(3);
    expect(prepared.files.map((f) => f.webkitRelativePath).sort()).toEqual([
      'MyAvatar/MyAvatar.2048/texture_00.png',
      'MyAvatar/MyAvatar.moc3',
      'MyAvatar/MyAvatar.model3.json',
    ]);
  });

  it('prepares dropped multi-file sets with consistent webkitRelativePath', () => {
    const f1 = new File(['{}'], 'Test.model3.json', {
      type: 'application/json',
    });
    const f2 = new File(['moc'], 'Test.moc3');
    const prepared = prepareDroppedLive2DFiles([f1, f2]);
    expect(prepared).not.toBeNull();
    expect(prepared?.modelName).toBe('Test');
    expect(prepared?.files.map((f) => f.webkitRelativePath)).toEqual([
      'Test/Test.model3.json',
      'Test/Test.moc3',
    ]);
  });
});

describe('live2d/types model registry', () => {
  it('defaults to Touma Kazusa (2.5D Preview) and registers local Kazusa Live2D Cubism 4', () => {
    expect(DEFAULT_AVATAR_MODEL_ID).toBe('kazusa_25d');
    expect(BUILTIN_AVATAR_MODELS.map((m) => m.id)).toEqual([
      'kazusa_25d',
      'kazusa_live2d',
    ]);
    expect(isBuiltInAvatarModelId('kazusa_25d')).toBe(true);
    expect(isBuiltInAvatarModelId('kazusa_live2d')).toBe(true);
    expect(isBuiltInAvatarModelId('hiyori')).toBe(false);
    expect(isBuiltInAvatarModelId('haru')).toBe(false);
    expect(isBuiltInAvatarModelId('unknown')).toBe(false);

    const kazusa25d = getBuiltInAvatarModel('kazusa_25d');
    expect(kazusa25d.engine).toBe('rig25d');
    expect(kazusa25d.modelUrl).toBe('/character/bindings.json');

    const kazusaLive2d = getBuiltInAvatarModel('kazusa_live2d');
    expect(kazusaLive2d.engine).toBe('live2d-cubism');
    expect(kazusaLive2d.modelUrl).toBe(
      '/live2d/models/Kazusa/Kazusa.model3.json',
    );
  });
});

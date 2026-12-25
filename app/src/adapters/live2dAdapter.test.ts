import { describe, expect, it } from 'vitest';
import {
  isValidRigDataJson,
  mapPoseToLive2DParameters,
  parseLive2DModel3Json,
} from './live2dAdapter';
import { NAMED_POSE_PRESETS } from '../tracking/types';

const SAMPLE_CUBISM4_MANIFEST = {
  Version: 3,
  FileReferences: {
    Moc: 'nocturne_heroine.moc3',
    Textures: [
      'nocturne_heroine.2048/texture_00.png',
      'nocturne_heroine.2048/texture_01.png',
    ],
    Physics: 'nocturne_heroine.physics3.json',
    Pose: 'nocturne_heroine.pose3.json',
    DisplayInfo: 'nocturne_heroine.cdi3.json',
    UserData: 'nocturne_heroine.userdata3.json',
    Expressions: [
      { Name: 'Calm', File: 'expressions/calm.exp3.json' },
      { Name: 'Blush', File: 'expressions/blush.exp3.json' },
    ],
    Motions: {
      Idle: [
        { File: 'motions/idle_01.motion3.json', FadeInTime: 0.5, FadeOutTime: 0.5 },
      ],
      TapHead: [
        { File: 'motions/tap_01.motion3.json' },
      ],
    },
  },
  Groups: [
    {
      Target: 'Parameter',
      Name: 'EyeBlink',
      Ids: ['ParamEyeLOpen', 'ParamEyeROpen', 'ParamEyeLCustom'],
    },
    {
      Target: 'Parameter',
      Name: 'LipSync',
      Ids: ['ParamMouthOpenY', 'ParamMouthCustom'],
    },
  ],
  HitAreas: [
    { Id: 'HitAreaHead', Name: 'Head' },
    { Id: 'HitAreaBody', Name: 'Body' },
  ],
};

describe('live2dAdapter (.model3.json parser & parameter bridge)', () => {
  it('parses a complete Cubism 3/4/5 .model3.json manifest and inventories companion files', () => {
    const companions = [
      'heroine_folder/nocturne_heroine.moc3',
      'heroine_folder/nocturne_heroine.2048/texture_00.png',
      'texture_01.png',
      'heroine_folder/nocturne_heroine.physics3.json',
      'heroine_folder/nocturne_heroine.cdi3.json',
    ];

    const res = parseLive2DModel3Json(
      JSON.stringify(SAMPLE_CUBISM4_MANIFEST),
      'nocturne_heroine.model3.json',
      companions,
    );

    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const d = res.descriptor;
    expect(d.modelName).toBe('nocturne_heroine');
    expect(d.version).toBe(3);
    expect(d.mocFile).toBe('nocturne_heroine.moc3');
    expect(d.textures).toHaveLength(2);
    expect(d.physicsFile).toBe('nocturne_heroine.physics3.json');
    expect(d.poseFile).toBe('nocturne_heroine.pose3.json');
    expect(d.displayInfoFile).toBe('nocturne_heroine.cdi3.json');
    expect(d.expressions).toHaveLength(2);
    expect(d.motionGroups).toHaveLength(2);
    expect(d.eyeBlinkParamIds).toEqual([
      'ParamEyeLOpen',
      'ParamEyeROpen',
      'ParamEyeLCustom',
    ]);
    expect(d.lipSyncParamIds).toEqual(['ParamMouthOpenY', 'ParamMouthCustom']);
    expect(d.hitAreas).toHaveLength(2);
    expect(d.inventory.mocPresent).toBe(true);
    expect(d.inventory.texturesFound).toHaveLength(2);
    expect(d.inventory.texturesMissing).toHaveLength(0);
    expect(d.inventory.physicsPresent).toBe(true);
    expect(d.inventory.posePresent).toBe(false);
    expect(d.inventory.displayInfoPresent).toBe(true);
    expect(d.runtimeMode).toBe('telemetry-preview');
  });

  it('supplies default EyeBlink/LipSync parameter groups and reports missing companions as warnings', () => {
    const minimal = {
      Version: 4,
      FileReferences: {
        Moc: 'avatar.moc3',
        Textures: ['tex_00.png', 'tex_01.png'],
      },
    };

    const res = parseLive2DModel3Json(minimal, 'avatar.model3.json', ['tex_00.png']);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.descriptor.eyeBlinkParamIds).toEqual([
      'ParamEyeLOpen',
      'ParamEyeROpen',
    ]);
    expect(res.descriptor.lipSyncParamIds).toEqual(['ParamMouthOpenY']);
    expect(res.descriptor.inventory.mocPresent).toBe(false);
    expect(res.descriptor.inventory.texturesFound).toEqual(['tex_00.png']);
    expect(res.descriptor.inventory.texturesMissing).toEqual(['tex_01.png']);
    expect(res.descriptor.warnings.length).toBeGreaterThanOrEqual(3);
  });

  it('rejects malformed JSON, unsupported Cubism versions, and missing required references', () => {
    const badJson = parseLive2DModel3Json('{ not valid json', 'broken.model3.json');
    expect(badJson.ok).toBe(false);

    const oldVersion = parseLive2DModel3Json({
      Version: 2,
      FileReferences: { Moc: 'legacy.moc', Textures: ['tex.png'] },
    });
    expect(oldVersion.ok).toBe(false);
    if (!oldVersion.ok) {
      expect(oldVersion.errors[0]).toMatch(/Version/i);
    }

    const missingMocAndTextures = parseLive2DModel3Json({
      Version: 3,
      FileReferences: { Moc: '', Textures: [] },
    });
    expect(missingMocAndTextures.ok).toBe(false);
    if (!missingMocAndTextures.ok) {
      expect(missingMocAndTextures.errors.length).toBeGreaterThanOrEqual(2);
    }
  });

  it('maps Rig25DPose accurately onto Cubism parameters including custom group IDs', () => {
    const parsed = parseLive2DModel3Json(SAMPLE_CUBISM4_MANIFEST);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const blinkParams = mapPoseToLive2DParameters(
      NAMED_POSE_PRESETS.blink,
      parsed.descriptor,
    );
    expect(blinkParams.ParamEyeLOpen).toBe(0);
    expect(blinkParams.ParamEyeROpen).toBe(0);
    expect(blinkParams.ParamEyeLCustom).toBe(0);

    const mouthOpenParams = mapPoseToLive2DParameters(
      NAMED_POSE_PRESETS.mouth_open,
      parsed.descriptor,
    );
    expect(mouthOpenParams.ParamMouthOpenY).toBeCloseTo(0.92, 3);
    expect(mouthOpenParams.ParamMouthCustom).toBeCloseTo(0.92, 3);
    expect(mouthOpenParams.ParamEyeBallX).toBeCloseTo(0.65, 3);
    expect(mouthOpenParams.ParamEyeBallY).toBeCloseTo(0.1, 3);
    expect(mouthOpenParams.ParamBrowLY).toBeGreaterThan(0.4);

    const yawRightParams = mapPoseToLive2DParameters(NAMED_POSE_PRESETS.yaw_right);
    expect(yawRightParams.ParamAngleX).toBe(25);
    expect(yawRightParams.ParamAngleZ).toBe(3);
  });

  it('validates custom rig_data.json payloads cleanly', () => {
    expect(
      isValidRigDataJson({
        canvas_size: { width: 1500, height: 2388 },
        layers: [
          {
            id: 'head_base',
            file: 'layers/head_base.png',
            bbox: { x: 10, y: 20, width: 200, height: 250 },
          },
        ],
      }),
    ).toBe(true);

    expect(isValidRigDataJson({ canvas_size: { width: 100 }, layers: [] })).toBe(
      false,
    );
  });
});

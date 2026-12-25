import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import {
  MToonMaterial,
  VRM,
  VRMLoaderPlugin,
  VRMUtils,
} from '@pixiv/three-vrm';
import {
  dampExpressionWeights,
  mergeExpressionWithEmotion,
  resolveVrmExpressionEntries,
} from '../tracking/blendshapeMapper';
import {
  computeIdleBreathing,
  distributeHeadNeckRotation,
} from '../tracking/headRotation';
import {
  createNeutralExpressionWeights,
  type EmotionPresetId,
  type TrackingFrame,
  type VrmExpressionWeights,
} from '../tracking/types';
import type { AvatarInstance, AvatarUpdateOptions } from './types';

interface MToonRimBaseline {
  material: MToonMaterial;
  baseRimColor: THREE.Color;
  baseRimLift: number;
  baseRimPower: number;
}

/**
 * Quietly probes for a default VRM file (e.g. /models/avatar.vrm) without throwing noisy errors.
 * Verifies the glTF binary magic header ('glTF' = 0x46546C67) so SPA HTML fallbacks are ignored.
 */
export async function probeDefaultVrmModel(
  url = '/models/avatar.vrm',
): Promise<ArrayBuffer | null> {
  try {
    const response = await fetch(url, { method: 'GET', cache: 'no-store' });
    if (!response.ok) return null;

    const contentType = response.headers.get('content-type') ?? '';
    if (contentType.includes('text/html')) {
      return null;
    }

    const buffer = await response.arrayBuffer();
    if (buffer.byteLength < 12) return null;

    const view = new DataView(buffer);
    const magic = view.getUint32(0, true);
    // 'glTF' in little-endian ASCII
    if (magic !== 0x46546c67) {
      return null;
    }

    return buffer;
  } catch {
    return null;
  }
}

export async function loadVrmFromFile(file: File): Promise<AvatarInstance> {
  const buffer = await file.arrayBuffer();
  return loadVrmFromBuffer(buffer, file.name);
}

/**
 * Parses a VRM 0.x or VRM 1.0 ArrayBuffer using @pixiv/three-vrm v3.x and wraps it
 * in the unified AvatarInstance interface with 30/70 neck-head splitting, expression
 * resolution, SpringBone updates, and live MToon rim-light control.
 */
export async function loadVrmFromBuffer(
  buffer: ArrayBuffer,
  fileName: string,
): Promise<AvatarInstance> {
  const loader = new GLTFLoader();
  loader.register((parser) => new VRMLoaderPlugin(parser));

  const gltf = await loader.parseAsync(buffer, '');
  const vrm = gltf.userData.vrm as VRM | undefined;

  if (!vrm) {
    throw new Error(
      `File "${fileName}" does not contain valid VRM metadata (VRMC_vrm or VRM 0.x).`,
    );
  }

  try {
    VRMUtils.removeUnnecessaryVertices(gltf.scene);
    VRMUtils.removeUnnecessaryJoints(gltf.scene);
  } catch {
    // Some custom VRM exports omit standard skin structures; proceed cleanly
  }

  const vrmVersion: '0' | '1' = vrm.meta.metaVersion === '0' ? '0' : '1';
  if (vrmVersion === '0') {
    VRMUtils.rotateVRM0(vrm);
  }

  const mtoonBaselines: MToonRimBaseline[] = [];
  const seenMaterials = new Set<THREE.Material>();

  vrm.scene.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      const mesh = obj as THREE.Mesh;
      mesh.frustumCulled = false;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const mat of mats) {
        if (!mat || seenMaterials.has(mat)) continue;
        seenMaterials.add(mat);
        if (mat instanceof MToonMaterial) {
          mtoonBaselines.push({
            material: mat,
            baseRimColor: mat.parametricRimColorFactor.clone(),
            baseRimLift: mat.parametricRimLiftFactor,
            baseRimPower: mat.parametricRimFresnelPowerFactor,
          });
        }
      }
    }
  });

  const root = new THREE.Group();
  root.name = `VRMRoot:${fileName}`;
  root.add(vrm.scene);

  // Create a lookAt target in front of the avatar for natural eye convergence
  const lookAtTarget = new THREE.Object3D();
  lookAtTarget.position.set(0, 1.48, 2.2);
  root.add(lookAtTarget);
  if (vrm.lookAt) {
    vrm.lookAt.target = lookAtTarget;
  }

  const availableExpressionNames = vrm.expressionManager
    ? Object.keys(vrm.expressionManager.expressionMap)
    : [];

  const displayName =
    (vrm.meta.metaVersion === '1' ? vrm.meta.name : vrm.meta.title) ||
    fileName.replace(/\.vrm$/i, '');

  let smoothedExpressions: VrmExpressionWeights = createNeutralExpressionWeights();
  const rimTintColor = new THREE.Color('#7A8CFF');

  return {
    root,
    kind: 'vrm',
    name: displayName,
    vrmVersion,
    blendshapeCount: availableExpressionNames.length,

    update(
      deltaSec: number,
      frame: TrackingFrame,
      emotion: EmotionPresetId,
      options: AvatarUpdateOptions,
    ): void {
      const dt = Math.min(0.05, Math.max(0.0001, deltaSec));

      // 1. Merge live expressions with manual hotkey emotion & damp smoothly
      const targetExpr = mergeExpressionWithEmotion(frame.expressions, emotion, 1);
      smoothedExpressions = dampExpressionWeights(
        smoothedExpressions,
        targetExpr,
        dt,
        15,
      );

      // 2. Idle breathing + 30% neck / 70% head rotation distribution
      const breathing = computeIdleBreathing(options.elapsedSec);
      const split = distributeHeadNeckRotation(frame.headRotation, 0.3);

      const spineNode = vrm.humanoid.getNormalizedBoneNode('spine');
      const chestNode = vrm.humanoid.getNormalizedBoneNode('chest');
      const neckNode = vrm.humanoid.getNormalizedBoneNode('neck');
      const headNode = vrm.humanoid.getNormalizedBoneNode('head');

      if (spineNode) {
        spineNode.rotation.set(breathing.spinePitch, breathing.spineYaw, 0, 'YXZ');
      }
      if (chestNode) {
        chestNode.rotation.set(breathing.chestPitch, 0, 0, 'YXZ');
      }
      if (neckNode) {
        neckNode.rotation.set(
          split.neck.pitch,
          split.neck.yaw,
          split.neck.roll,
          'YXZ',
        );
      }
      if (headNode) {
        headNode.rotation.set(
          split.head.pitch + breathing.headPitch,
          split.head.yaw,
          split.head.roll + breathing.headRoll,
          'YXZ',
        );
      }

      // 3. Apply VRM 0.x / 1.0 resolved facial expressions
      if (vrm.expressionManager) {
        const entries = resolveVrmExpressionEntries(
          smoothedExpressions,
          vrmVersion,
          availableExpressionNames,
        );
        for (const [key, value] of entries) {
          vrm.expressionManager.setValue(key, value);
        }
        vrm.expressionManager.update();
      }

      // 4. Eye lookAt target tracking
      if (vrm.lookAt) {
        const gazeX = (smoothedExpressions.lookLeft - smoothedExpressions.lookRight) * 1.15;
        const gazeY = (smoothedExpressions.lookUp - smoothedExpressions.lookDown) * 0.75;
        lookAtTarget.position.set(gazeX, 1.48 + gazeY, 2.2);
      }

      // 5. Inject studio Rim Light (#7A8CFF) cleanly into loaded MToon materials
      rimTintColor.set(options.rimLight.colorHex);
      const rimStrength = Math.max(0, options.rimLight.intensity);
      for (const entry of mtoonBaselines) {
        entry.material.parametricRimColorFactor.setRGB(
          Math.min(2.2, entry.baseRimColor.r + rimTintColor.r * rimStrength * 0.42),
          Math.min(2.2, entry.baseRimColor.g + rimTintColor.g * rimStrength * 0.42),
          Math.min(2.2, entry.baseRimColor.b + rimTintColor.b * rimStrength * 0.42),
        );
        entry.material.parametricRimLiftFactor = Math.min(
          0.65,
          entry.baseRimLift + rimStrength * 0.08,
        );
        entry.material.parametricRimFresnelPowerFactor = Math.max(
          1.8,
          entry.baseRimPower * 0.85,
        );
        entry.material.rimLightingMixFactor = 0.65;
      }

      // 6. Update VRM subsystems (toggleable SpringBone physics)
      vrm.humanoid.update();
      vrm.lookAt?.update(dt);
      vrm.nodeConstraintManager?.update();
      if (vrm.materials) {
        for (const mat of vrm.materials) {
          if (mat instanceof MToonMaterial) {
            mat.update(dt);
          }
        }
      }
      if (options.springPhysicsEnabled) {
        vrm.springBoneManager?.update(dt);
      }
    },

    dispose(): void {
      try {
        VRMUtils.deepDispose(vrm.scene);
      } catch {
        // Ignore partial cleanup errors
      }
      root.clear();
    },
  };
}

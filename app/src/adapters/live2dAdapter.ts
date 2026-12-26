import type { Rig25DPose } from '../tracking/types';

export interface Live2DExpressionRef {
  name: string;
  file: string;
}

export interface Live2DGroupRef {
  target: string;
  name: string;
  ids: string[];
}

export interface Live2DHitAreaRef {
  id: string;
  name: string;
}

export interface Live2DMotionGroupSummary {
  group: string;
  count: number;
  files: string[];
}

export interface Live2DAssetInventory {
  mocPresent: boolean;
  texturesFound: string[];
  texturesMissing: string[];
  physicsPresent: boolean;
  posePresent: boolean;
  displayInfoPresent: boolean;
  matchedFilesCount: number;
  totalDroppedFiles: number;
}

export interface Live2DModelDescriptor {
  modelName: string;
  sourceFileName: string;
  version: number;
  mocFile: string;
  textures: string[];
  physicsFile: string | null;
  poseFile: string | null;
  displayInfoFile: string | null;
  userDataFile: string | null;
  expressions: Live2DExpressionRef[];
  motionGroups: Live2DMotionGroupSummary[];
  groups: Live2DGroupRef[];
  eyeBlinkParamIds: string[];
  lipSyncParamIds: string[];
  hitAreas: Live2DHitAreaRef[];
  warnings: string[];
  inventory: Live2DAssetInventory;
  /**
   * Honest runtime mode: parses & validates the Cubism 3/4/5 manifest + companion assets
   * and streams live mapped Cubism parameter telemetry alongside the built-in 2.5D Artwork Rig.
   */
  runtimeMode: 'telemetry-preview';
}

export type Live2DParseResult =
  | { ok: true; descriptor: Live2DModelDescriptor }
  | { ok: false; errors: string[] };

const DEFAULT_EYE_BLINK_IDS = ['ParamEyeLOpen', 'ParamEyeROpen'];
const DEFAULT_LIP_SYNC_IDS = ['ParamMouthOpenY'];

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizePath(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase();
}

function getBasename(path: string): string {
  const norm = normalizePath(path);
  const idx = norm.lastIndexOf('/');
  return idx >= 0 ? norm.slice(idx + 1) : norm;
}

function deriveModelName(fileName: string): string {
  const base = fileName.replace(/\\/g, '/').split('/').pop() ?? fileName;
  return base.replace(/\.model3\.json$/i, '').replace(/\.json$/i, '') || 'Live2D Model';
}

function buildCompanionLookup(companionFileNames: string[]): {
  normalizedPaths: Set<string>;
  basenames: Set<string>;
} {
  const normalizedPaths = new Set<string>();
  const basenames = new Set<string>();

  for (const name of companionFileNames) {
    if (!name) continue;
    const norm = normalizePath(name);
    normalizedPaths.add(norm);
    basenames.add(getBasename(norm));
  }

  return { normalizedPaths, basenames };
}

function hasCompanionAsset(
  assetRef: string,
  lookup: { normalizedPaths: Set<string>; basenames: Set<string> },
): boolean {
  const normRef = normalizePath(assetRef);
  if (lookup.normalizedPaths.has(normRef)) return true;
  for (const dropped of lookup.normalizedPaths) {
    if (dropped.endsWith(`/${normRef}`)) {
      return true;
    }
  }
  return lookup.basenames.has(getBasename(normRef));
}

/**
 * Parses and validates a Live2D Cubism 3 / 4 / 5 `.model3.json` manifest.
 * Accepts either a parsed JSON object or a raw JSON string, plus optional
 * companion file paths dropped or picked alongside the manifest.
 */
export function parseLive2DModel3Json(
  raw: unknown,
  sourceFileName = 'character.model3.json',
  companionFileNames: string[] = [],
): Live2DParseResult {
  let data: unknown = raw;
  if (typeof raw === 'string') {
    try {
      data = JSON.parse(raw) as unknown;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        errors: [`Invalid JSON syntax in ${sourceFileName}: ${msg}`],
      };
    }
  }

  if (!isPlainRecord(data)) {
    return {
      ok: false,
      errors: ['Live2D .model3.json root must be a JSON object.'],
    };
  }

  const errors: string[] = [];
  const warnings: string[] = [];

  const version = data.Version;
  if (typeof version !== 'number' || !Number.isFinite(version) || version < 3) {
    errors.push(
      'Missing or unsupported Live2D Cubism "Version" (expected numeric Version >= 3 for Cubism 3/4/5).',
    );
  } else if (version > 5) {
    warnings.push(
      `Manifest declares Cubism Version ${version}; verified compatibility targets Cubism 3–5.`,
    );
  }

  const fileRefs = data.FileReferences;
  if (!isPlainRecord(fileRefs)) {
    errors.push('Missing required "FileReferences" object in .model3.json.');
    return { ok: false, errors };
  }

  const mocFile =
    typeof fileRefs.Moc === 'string' ? fileRefs.Moc.trim() : '';
  if (!mocFile) {
    errors.push('Missing required "FileReferences.Moc" (.moc3 path).');
  } else if (!mocFile.toLowerCase().endsWith('.moc3')) {
    warnings.push(
      `FileReferences.Moc ("${mocFile}") does not use the standard .moc3 extension.`,
    );
  }

  const textures: string[] = [];
  if (!Array.isArray(fileRefs.Textures) || fileRefs.Textures.length === 0) {
    errors.push(
      'Missing or empty "FileReferences.Textures" array (at least one texture atlas is required).',
    );
  } else {
    for (const item of fileRefs.Textures) {
      if (typeof item === 'string' && item.trim().length > 0) {
        textures.push(item.trim());
      } else {
        warnings.push('Ignored non-string or empty entry in FileReferences.Textures.');
      }
    }
    if (textures.length === 0) {
      errors.push('FileReferences.Textures contains no valid texture file paths.');
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  const physicsFile =
    typeof fileRefs.Physics === 'string' && fileRefs.Physics.trim()
      ? fileRefs.Physics.trim()
      : null;
  const poseFile =
    typeof fileRefs.Pose === 'string' && fileRefs.Pose.trim()
      ? fileRefs.Pose.trim()
      : null;
  const displayInfoFile =
    typeof fileRefs.DisplayInfo === 'string' && fileRefs.DisplayInfo.trim()
      ? fileRefs.DisplayInfo.trim()
      : null;
  const userDataFile =
    typeof fileRefs.UserData === 'string' && fileRefs.UserData.trim()
      ? fileRefs.UserData.trim()
      : null;

  // Parse Expressions
  const expressions: Live2DExpressionRef[] = [];
  if (Array.isArray(fileRefs.Expressions)) {
    for (const exp of fileRefs.Expressions) {
      if (
        isPlainRecord(exp) &&
        typeof exp.Name === 'string' &&
        typeof exp.File === 'string' &&
        exp.Name.trim() &&
        exp.File.trim()
      ) {
        expressions.push({ name: exp.Name.trim(), file: exp.File.trim() });
      }
    }
  }

  // Parse Motions
  const motionGroups: Live2DMotionGroupSummary[] = [];
  if (isPlainRecord(fileRefs.Motions)) {
    for (const [groupName, entries] of Object.entries(fileRefs.Motions)) {
      if (!Array.isArray(entries)) continue;
      const files: string[] = [];
      for (const entry of entries) {
        if (isPlainRecord(entry) && typeof entry.File === 'string' && entry.File.trim()) {
          files.push(entry.File.trim());
        }
      }
      if (files.length > 0) {
        motionGroups.push({ group: groupName, count: files.length, files });
      }
    }
  }

  // Parse Parameter Groups (EyeBlink, LipSync, etc.)
  const groups: Live2DGroupRef[] = [];
  let eyeBlinkParamIds: string[] = [];
  let lipSyncParamIds: string[] = [];

  if (Array.isArray(data.Groups)) {
    for (const grp of data.Groups) {
      if (!isPlainRecord(grp) || typeof grp.Name !== 'string') continue;
      const target = typeof grp.Target === 'string' ? grp.Target : 'Parameter';
      const ids = Array.isArray(grp.Ids)
        ? grp.Ids.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
        : [];
      const ref: Live2DGroupRef = { target, name: grp.Name.trim(), ids };
      groups.push(ref);

      const lower = ref.name.toLowerCase();
      if (lower === 'eyeblink') {
        eyeBlinkParamIds = [...ids];
      } else if (lower === 'lipsync') {
        lipSyncParamIds = [...ids];
      }
    }
  }

  if (eyeBlinkParamIds.length === 0) {
    eyeBlinkParamIds = [...DEFAULT_EYE_BLINK_IDS];
    warnings.push(
      'No EyeBlink parameter group declared; defaulting to ParamEyeLOpen / ParamEyeROpen.',
    );
  }
  if (lipSyncParamIds.length === 0) {
    lipSyncParamIds = [...DEFAULT_LIP_SYNC_IDS];
    warnings.push(
      'No LipSync parameter group declared; defaulting to ParamMouthOpenY.',
    );
  }

  // Parse HitAreas
  const hitAreas: Live2DHitAreaRef[] = [];
  if (Array.isArray(data.HitAreas)) {
    for (const hit of data.HitAreas) {
      if (
        isPlainRecord(hit) &&
        typeof hit.Id === 'string' &&
        typeof hit.Name === 'string'
      ) {
        hitAreas.push({ id: hit.Id, name: hit.Name });
      }
    }
  }

  // Build Companion Asset Inventory
  const lookup = buildCompanionLookup(companionFileNames);
  const mocPresent = hasCompanionAsset(mocFile, lookup);
  const texturesFound: string[] = [];
  const texturesMissing: string[] = [];
  for (const tex of textures) {
    if (hasCompanionAsset(tex, lookup)) {
      texturesFound.push(tex);
    } else {
      texturesMissing.push(tex);
    }
  }
  const physicsPresent = physicsFile ? hasCompanionAsset(physicsFile, lookup) : false;
  const posePresent = poseFile ? hasCompanionAsset(poseFile, lookup) : false;
  const displayInfoPresent = displayInfoFile
    ? hasCompanionAsset(displayInfoFile, lookup)
    : false;

  const matchedFilesCount =
    (mocPresent ? 1 : 0) +
    texturesFound.length +
    (physicsPresent ? 1 : 0) +
    (posePresent ? 1 : 0) +
    (displayInfoPresent ? 1 : 0);

  if (companionFileNames.length > 0 && !mocPresent) {
    warnings.push(`Referenced binary "${mocFile}" was not included in the dropped files.`);
  }
  if (companionFileNames.length > 0 && texturesMissing.length > 0) {
    warnings.push(
      `${texturesMissing.length} of ${textures.length} texture atlas file(s) not included in drop.`,
    );
  }

  return {
    ok: true,
    descriptor: {
      modelName: deriveModelName(sourceFileName),
      sourceFileName,
      version: version as number,
      mocFile,
      textures,
      physicsFile,
      poseFile,
      displayInfoFile,
      userDataFile,
      expressions,
      motionGroups,
      groups,
      eyeBlinkParamIds,
      lipSyncParamIds,
      hitAreas,
      warnings,
      inventory: {
        mocPresent,
        texturesFound,
        texturesMissing,
        physicsPresent,
        posePresent,
        displayInfoPresent,
        matchedFilesCount,
        totalDroppedFiles: companionFileNames.length,
      },
      runtimeMode: 'telemetry-preview',
    },
  };
}

/**
 * Reads a dropped or selected set of files (single `.model3.json` or an entire Cubism folder),
 * extracts the `.model3.json` manifest, and inventories all companion assets.
 */
export async function parseLive2DModel3FileSet(
  files: File[] | FileList,
): Promise<Live2DParseResult> {
  const fileArray = Array.from(files);
  const modelFile = fileArray.find((f) =>
    f.name.toLowerCase().endsWith('.model3.json'),
  );
  if (!modelFile) {
    return {
      ok: false,
      errors: [
        'No .model3.json manifest found in the selected files. Drop a Live2D Cubism .model3.json file or model folder.',
      ],
    };
  }

  let text: string;
  try {
    text = await modelFile.text();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      errors: [`Failed to read ${modelFile.name}: ${msg}`],
    };
  }

  const companionPaths = fileArray
    .filter((f) => f !== modelFile)
    .map((f) => {
      const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath;
      return rel && rel.length > 0 ? rel : f.name;
    });

  return parseLive2DModel3Json(text, modelFile.name, companionPaths);
}

/**
 * Maps a live `Rig25DPose` onto standard Live2D Cubism 3/4/5 parameter IDs
 * (plus any custom EyeBlink / LipSync group IDs declared in a loaded descriptor).
 */
export function mapPoseToLive2DParameters(
  pose: Rig25DPose,
  descriptor?: Live2DModelDescriptor,
): Record<string, number> {
  const eyeLOpen = Number(Math.max(0, Math.min(1, 1 - pose.blinkLeft)).toFixed(3));
  const eyeROpen = Number(Math.max(0, Math.min(1, 1 - pose.blinkRight)).toFixed(3));

  let mouthForm = 0;
  if (pose.expression === 'gentle_smile') mouthForm = 0.65;
  else if (pose.expression === 'melancholic') mouthForm = -0.55;
  else if (pose.expression === 'surprised') mouthForm = -0.25;
  else if (pose.vowel === 'e' || pose.vowel === 'i') mouthForm = 0.45;
  else if (pose.vowel === 'u' || pose.vowel === 'o') mouthForm = -0.45;

  const browOffset =
    pose.expression === 'surprised'
      ? 0.55
      : pose.expression === 'melancholic'
        ? -0.35
        : 0;
  const browY = Number(
    Math.max(-1, Math.min(1, (pose.browLift ?? 0) + browOffset)).toFixed(3),
  );

  const cheekBlush =
    pose.expression === 'blush'
      ? 1
      : pose.expression === 'gentle_smile'
        ? 0.35
        : 0;

  const params: Record<string, number> = {
    ParamAngleX: Number(pose.yaw.toFixed(2)),
    ParamAngleY: Number(pose.pitch.toFixed(2)),
    ParamAngleZ: Number(pose.roll.toFixed(2)),
    ParamBodyAngleX: Number((pose.yaw * 0.25).toFixed(2)),
    ParamBodyAngleZ: Number((pose.roll * 0.2).toFixed(2)),
    ParamEyeLOpen: eyeLOpen,
    ParamEyeROpen: eyeROpen,
    ParamEyeBallX: Number(pose.eyeX.toFixed(3)),
    ParamEyeBallY: Number(pose.eyeY.toFixed(3)),
    ParamBrowLY: browY,
    ParamBrowRY: browY,
    ParamMouthOpenY: Number(pose.mouthOpen.toFixed(3)),
    ParamMouthForm: Number(mouthForm.toFixed(3)),
    ParamCheek: cheekBlush,
    ParamBreath: Number((pose.breathing ?? 0).toFixed(3)),
  };

  if (descriptor) {
    for (const id of descriptor.eyeBlinkParamIds) {
      if (!(id in params)) {
        const lower = id.toLowerCase();
        params[id] = lower.includes('r') && !lower.includes('l') ? eyeROpen : eyeLOpen;
      }
    }
    for (const id of descriptor.lipSyncParamIds) {
      if (!(id in params)) {
        params[id] = Number(pose.mouthOpen.toFixed(3));
      }
    }
  }

  return params;
}

/**
 * Lightweight runtime schema guard for custom dropped `rig_data.json` files.
 */
export function isValidRigDataJson(raw: unknown): boolean {
  if (!isPlainRecord(raw)) return false;
  if (!isPlainRecord(raw.canvas_size)) return false;
  if (
    typeof raw.canvas_size.width !== 'number' ||
    typeof raw.canvas_size.height !== 'number'
  ) {
    return false;
  }
  if (!Array.isArray(raw.layers) || raw.layers.length === 0) return false;
  return raw.layers.every(
    (layer) =>
      isPlainRecord(layer) &&
      typeof layer.id === 'string' &&
      typeof layer.file === 'string' &&
      isPlainRecord(layer.bbox),
  );
}

/**
 * Runtime schema guard for v2 Live2D-style `bindings.json` manifests.
 */
export function isValidBindingsJson(raw: unknown): boolean {
  if (!isPlainRecord(raw)) return false;
  if (!isPlainRecord(raw.canvas_size)) return false;
  if (
    typeof raw.canvas_size.width !== 'number' ||
    typeof raw.canvas_size.height !== 'number'
  ) {
    return false;
  }
  if (!isPlainRecord(raw.deformer_tree)) return false;
  if (!Array.isArray(raw.parts) || raw.parts.length === 0) return false;
  return raw.parts.every(
    (part) =>
      isPlainRecord(part) &&
      typeof part.id === 'string' &&
      typeof part.file === 'string' &&
      isPlainRecord(part.bbox),
  );
}


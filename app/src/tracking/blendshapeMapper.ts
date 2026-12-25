import { clamp } from './headRotation';
import {
  createNeutralExpressionWeights,
  type CategoryLike,
  type EmotionPresetId,
  type VrmExpressionWeights,
} from './types';

function clamp01(value: number): number {
  return clamp(value, 0, 1);
}

/**
 * Converts MediaPipe ARKit blendshape outputs (Category[] or Record<string, number>)
 * into a flat lookup dictionary.
 */
export function normalizeBlendshapeScores(
  input: CategoryLike[] | Record<string, number>,
): Record<string, number> {
  const out: Record<string, number> = {};
  if (Array.isArray(input)) {
    for (const item of input) {
      if (item && typeof item.categoryName === 'string') {
        out[item.categoryName] = clamp01(item.score);
      }
    }
    return out;
  }

  for (const [key, val] of Object.entries(input)) {
    out[key] = clamp01(val);
  }
  return out;
}

/**
 * Maps the 52 ARKit blendshape scores into normalized VRM 1.0 expression weights
 * tuned for calm, refined Visual Novel facial articulation (no exaggerated cartoons).
 */
export function mapARKitToVRM(
  input: CategoryLike[] | Record<string, number>,
): VrmExpressionWeights {
  const s = normalizeBlendshapeScores(input);
  const get = (name: string): number => s[name] ?? 0;

  // Eye blinks (with gentle squint assist for natural VN eyelid closure)
  const blinkLeft = clamp01(
    Math.pow(clamp01(get('eyeBlinkLeft') * 1.12 + get('eyeSquintLeft') * 0.12), 0.92),
  );
  const blinkRight = clamp01(
    Math.pow(clamp01(get('eyeBlinkRight') * 1.12 + get('eyeSquintRight') * 0.12), 0.92),
  );

  // Eye gaze cues (averaged across both eyes for cohesive convergence)
  const lookUp = clamp01((get('eyeLookUpLeft') + get('eyeLookUpRight')) * 0.5);
  const lookDown = clamp01((get('eyeLookDownLeft') + get('eyeLookDownRight')) * 0.5);
  // ARKit: looking left moves left eye outward & right eye inward
  const lookLeft = clamp01((get('eyeLookOutLeft') + get('eyeLookInRight')) * 0.5);
  const lookRight = clamp01((get('eyeLookInLeft') + get('eyeLookOutRight')) * 0.5);

  // Mouth vowel weights (aa, ih, ou, ee, oh)
  const jawOpen = get('jawOpen');
  const mouthClose = get('mouthClose');
  const effectiveOpen = clamp01(jawOpen - mouthClose * 0.65);

  const mouthFunnel = get('mouthFunnel');
  const mouthPucker = get('mouthPucker');
  const mouthStretch = (get('mouthStretchLeft') + get('mouthStretchRight')) * 0.5;
  const mouthSmile = (get('mouthSmileLeft') + get('mouthSmileRight')) * 0.5;
  const mouthFrown = (get('mouthFrownLeft') + get('mouthFrownRight')) * 0.5;
  const mouthShrugUpper = get('mouthShrugUpper');
  const mouthUpperUp = (get('mouthUpperUpLeft') + get('mouthUpperUpRight')) * 0.5;

  const rounding = clamp01(mouthFunnel * 0.65 + mouthPucker * 0.75);
  const widening = clamp01(mouthStretch * 0.92 + mouthSmile * 0.45);

  // Open vowel 'aa': open jaw without strong pucker/stretch dominance
  const aa = clamp01(effectiveOpen * (1 - rounding * 0.45) * 1.15);
  // Rounded wide vowel 'oh': moderate jaw open + funnel
  const oh = clamp01(mouthFunnel * 0.72 + effectiveOpen * rounding * 0.55);
  // Tight rounded vowel 'ou': pucker + subtle funnel
  const ou = clamp01(mouthPucker * 0.9 + mouthFunnel * 0.25 - effectiveOpen * 0.2);
  // Wide bright vowel 'ee': horizontal stretch + light opening
  const ee = clamp01(widening * 0.85 + effectiveOpen * widening * 0.35 - rounding * 0.4);
  // Narrow high vowel 'ih': upper lip lift + mild opening/stretch
  const ih = clamp01(
    mouthUpperUp * 0.55 +
      mouthShrugUpper * 0.35 +
      effectiveOpen * 0.32 * (1 - rounding) +
      mouthStretch * 0.25,
  );

  // Subtle macro emotion inference from facial cues
  const browInnerUp = get('browInnerUp');
  const browDown = (get('browDownLeft') + get('browDownRight')) * 0.5;
  const eyeWide = (get('eyeWideLeft') + get('eyeWideRight')) * 0.5;
  const cheekSquint = (get('cheekSquintLeft') + get('cheekSquintRight')) * 0.5;

  const happy = clamp01(mouthSmile * 0.8 + cheekSquint * 0.25);
  const sad = clamp01(browInnerUp * 0.55 + mouthFrown * 0.65);
  const surprised = clamp01(eyeWide * 0.6 + browInnerUp * 0.35 + effectiveOpen * 0.25);
  const angry = clamp01(browDown * 0.8 + get('noseSneerLeft') * 0.2 + get('noseSneerRight') * 0.2);
  const relaxed = clamp01((1 - Math.max(angry, surprised, sad)) * mouthSmile * 0.35);

  return {
    blinkLeft,
    blinkRight,
    lookUp,
    lookDown,
    lookLeft,
    lookRight,
    aa,
    ih,
    ou,
    ee,
    oh,
    happy,
    sad,
    surprised,
    relaxed,
    angry,
    blush: 0,
  };
}

/**
 * Returns curated Visual Novel emotion preset weights for hotkeys 1–5 and 0.
 */
export function getEmotionOverlayWeights(
  preset: EmotionPresetId,
): Partial<VrmExpressionWeights> {
  switch (preset) {
    case 'gentleSmile':
      return {
        happy: 0.62,
        relaxed: 0.42,
        blush: 0.35,
      };
    case 'melancholic':
      return {
        sad: 0.68,
        relaxed: 0.18,
      };
    case 'softBlush':
      return {
        blush: 0.92,
        happy: 0.22,
        relaxed: 0.25,
      };
    case 'surprised':
      return {
        surprised: 0.85,
        oh: 0.28,
      };
    case 'closedEyes':
      return {
        blinkLeft: 1.0,
        blinkRight: 1.0,
        relaxed: 0.55,
      };
    case 'neutral':
    default:
      return {};
  }
}

/**
 * Merges live tracked expressions with a manual hotkey emotion overlay cleanly.
 * Uses additive max/blend semantics so blinking and lip-sync remain responsive
 * unless explicitly overridden (such as Closed Eyes).
 */
export function mergeExpressionWithEmotion(
  tracked: VrmExpressionWeights,
  preset: EmotionPresetId,
  overlayStrength = 1,
): VrmExpressionWeights {
  const result: VrmExpressionWeights = { ...tracked };
  const overlay = getEmotionOverlayWeights(preset);
  const strength = clamp01(overlayStrength);

  if (strength <= 0) {
    return result;
  }

  for (const key of Object.keys(overlay) as Array<keyof VrmExpressionWeights>) {
    const targetVal = (overlay[key] ?? 0) * strength;
    if (key === 'blinkLeft' || key === 'blinkRight') {
      result[key] = clamp01(Math.max(result[key], targetVal));
    } else if (key === 'oh' || key === 'aa' || key === 'ih' || key === 'ou' || key === 'ee') {
      result[key] = clamp01(Math.max(result[key], targetVal));
    } else {
      result[key] = clamp01(result[key] * (1 - strength * 0.45) + targetVal);
    }
  }

  // Softly prevent conflicting emotions when a deliberate hotkey preset is active
  if (preset === 'melancholic') {
    result.happy = clamp01(result.happy * (1 - 0.75 * strength));
  } else if (preset === 'gentleSmile') {
    result.sad = clamp01(result.sad * (1 - 0.8 * strength));
    result.angry = clamp01(result.angry * (1 - 0.8 * strength));
  }

  return result;
}

/**
 * Frame-rate independent exponential damping between two VrmExpressionWeights objects.
 */
export function dampExpressionWeights(
  current: VrmExpressionWeights,
  target: VrmExpressionWeights,
  deltaSec: number,
  smoothSpeed = 14,
): VrmExpressionWeights {
  const dt = Math.max(0, Number.isFinite(deltaSec) ? deltaSec : 0);
  const t = 1 - Math.exp(-Math.max(0.1, smoothSpeed) * dt);
  const out = createNeutralExpressionWeights();

  for (const key of Object.keys(out) as Array<keyof VrmExpressionWeights>) {
    out[key] = clamp01(current[key] + (target[key] - current[key]) * t);
  }
  return out;
}

/**
 * Maps canonical VRM 1.0 expression keys to VRM 0.x blendshape preset aliases.
 */
const VRM1_TO_VRM0_MAP: Record<keyof VrmExpressionWeights, string[]> = {
  aa: ['a', 'aa'],
  ih: ['i', 'ih'],
  ou: ['u', 'ou'],
  ee: ['e', 'ee'],
  oh: ['o', 'oh'],
  blinkLeft: ['blink_l', 'blinkLeft'],
  blinkRight: ['blink_r', 'blinkRight'],
  lookUp: ['lookup', 'lookUp'],
  lookDown: ['lookdown', 'lookDown'],
  lookLeft: ['lookleft', 'lookLeft'],
  lookRight: ['lookright', 'lookRight'],
  happy: ['joy', 'happy'],
  sad: ['sorrow', 'sad'],
  relaxed: ['fun', 'relaxed'],
  surprised: ['surprised', 'surprise'],
  angry: ['angry'],
  blush: ['blush', 'cheek', 'shy'],
};

const VRM1_CANONICAL_CANDIDATES: Record<keyof VrmExpressionWeights, string[]> = {
  aa: ['aa', 'a'],
  ih: ['ih', 'i'],
  ou: ['ou', 'u'],
  ee: ['ee', 'e'],
  oh: ['oh', 'o'],
  blinkLeft: ['blinkLeft', 'blink_l'],
  blinkRight: ['blinkRight', 'blink_r'],
  lookUp: ['lookUp', 'lookup'],
  lookDown: ['lookDown', 'lookdown'],
  lookLeft: ['lookLeft', 'lookleft'],
  lookRight: ['lookRight', 'lookright'],
  happy: ['happy', 'joy'],
  sad: ['sad', 'sorrow'],
  relaxed: ['relaxed', 'fun'],
  surprised: ['surprised', 'surprise'],
  angry: ['angry'],
  blush: ['blush', 'shy', 'cheek'],
};

/**
 * Resolves normalized expression weights into concrete expression names compatible with
 * either VRM 1.0 (`aa`, `blinkLeft`, `happy`, `sad`, `relaxed`) or VRM 0.x (`a`, `blink_l`, `joy`, `sorrow`, `fun`).
 * If `availableNames` is provided, matches exact or case-insensitive available expression keys on the model.
 */
export function resolveVrmExpressionEntries(
  weights: VrmExpressionWeights,
  vrmVersion: '0' | '1',
  availableNames?: Iterable<string>,
): Array<[string, number]> {
  const candidatesTable =
    vrmVersion === '0' ? VRM1_TO_VRM0_MAP : VRM1_CANONICAL_CANDIDATES;

  let exactSet: Set<string> | null = null;
  let lowerLookup: Map<string, string> | null = null;

  if (availableNames) {
    exactSet = new Set<string>();
    lowerLookup = new Map<string, string>();
    for (const name of availableNames) {
      exactSet.add(name);
      lowerLookup.set(name.toLowerCase(), name);
    }
  }

  const entries: Array<[string, number]> = [];
  for (const key of Object.keys(weights) as Array<keyof VrmExpressionWeights>) {
    const value = clamp01(weights[key]);
    const candidates = candidatesTable[key];

    if (!exactSet || !lowerLookup) {
      // Without an explicit model expression list, emit the primary target version key
      // (skipping custom blush unless present on the model, or include it if requested).
      if (key === 'blush') continue;
      entries.push([candidates[0], value]);
      continue;
    }

    let resolved: string | undefined;
    for (const candidate of candidates) {
      if (exactSet.has(candidate)) {
        resolved = candidate;
        break;
      }
      const lowerMatch = lowerLookup.get(candidate.toLowerCase());
      if (lowerMatch) {
        resolved = lowerMatch;
        break;
      }
    }

    if (resolved) {
      entries.push([resolved, value]);
    }
  }

  // Also emit combined 'blink' if a model only exposes unified blink rather than left/right
  if (exactSet && lowerLookup) {
    const hasSplitBlink =
      entries.some(([k]) => k.toLowerCase() === 'blinkleft' || k.toLowerCase() === 'blink_l') ||
      entries.some(([k]) => k.toLowerCase() === 'blinkright' || k.toLowerCase() === 'blink_r');
    const unifiedBlink = lowerLookup.get('blink');
    if (!hasSplitBlink && unifiedBlink) {
      entries.push([
        unifiedBlink,
        clamp01(Math.min(weights.blinkLeft, weights.blinkRight)),
      ]);
    }
  }

  return entries;
}

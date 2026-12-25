import * as THREE from 'three';
import {
  dampExpressionWeights,
  mergeExpressionWithEmotion,
} from '../tracking/blendshapeMapper';
import {
  clamp,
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

interface VNShaderMaterialOptions {
  baseColor: string;
  shadowColor: string;
  rimColor?: string;
  rimStrength?: number;
  rimPower?: number;
  softness?: number;
  sphereNormalMix?: number;
  sphereCenter?: THREE.Vector3;
  anisoColor?: string;
  anisoStrength?: number;
  texture?: THREE.Texture | null;
  opacity?: number;
  transparent?: boolean;
  side?: THREE.Side;
  depthWrite?: boolean;
}

interface SpringStrand {
  pivot: THREE.Group;
  restRotX: number;
  restRotY: number;
  restRotZ: number;
  angleX: number;
  angleZ: number;
  velX: number;
  velZ: number;
  stiffness: number;
  damping: number;
  weight: number;
  phase: number;
}

const HEAD_BASE_RADIUS = 0.088;
const HEAD_SCALE_X = 0.855;
const HEAD_SCALE_Y = 1.13;
const HEAD_SCALE_Z = 0.94;

/**
 * Evaluates a point on the sculpted mature late-teen VN head ellipsoid (local to headPivot).
 * Features elongated oval proportions, slender V-line jaw/chin, and subtle eye-plane harmony.
 */
function deformHeadUnitPoint(nx: number, ny: number, nz: number): THREE.Vector3 {
  const lowerT = clamp(-ny, 0, 1);
  // Mature slender V-line chin taper (avoids round chibi cheeks and overly long jaw)
  const jawTaper = 1.0 - 0.42 * Math.pow(lowerT, 1.45);
  // Slight cranium fullness toward the upper back for balanced silhouette
  const upperFullness = 1.0 + 0.05 * clamp(ny, 0, 1) * (1 - clamp(nz, 0, 1) * 0.4);
  // Subtle smoothing over the front orbital zone so almond eyes sit flush
  const orbitalSoft =
    1.0 -
    0.045 *
      Math.exp(-Math.pow((ny + 0.02) * 3.8, 2)) *
      Math.pow(Math.max(0, nz), 1.6);

  const x = nx * HEAD_BASE_RADIUS * HEAD_SCALE_X * jawTaper * upperFullness;
  const y = ny * HEAD_BASE_RADIUS * HEAD_SCALE_Y;
  const chinForward = 0.011 * Math.pow(lowerT, 2.0) * Math.max(0, nz);
  const z =
    nz * HEAD_BASE_RADIUS * HEAD_SCALE_Z * jawTaper * orbitalSoft + chinForward;

  return new THREE.Vector3(x, y, z);
}

/**
 * Projects a curved patch onto the front surface of the mature head mesh
 * so eyes, brows, mouth, and cheek blush conform smoothly without z-fighting or floating corners.
 */
function createHeadConformedPatch(
  widthRad: number,
  heightRad: number,
  centerTheta: number,
  centerPhi: number,
  radialOffset: number,
  segX = 16,
  segY = 12,
): THREE.BufferGeometry {
  const geom = new THREE.PlaneGeometry(1, 1, segX, segY);
  const pos = geom.attributes.position as THREE.BufferAttribute;
  const uv = geom.attributes.uv as THREE.BufferAttribute;

  for (let i = 0; i < pos.count; i++) {
    const u = uv.getX(i) - 0.5;
    const v = uv.getY(i) - 0.5;
    const theta = centerTheta + u * widthRad; // horizontal angle around +Z
    const phi = centerPhi + v * heightRad; // vertical elevation angle

    const cosPhi = Math.cos(phi);
    const nx = Math.sin(theta) * cosPhi;
    const ny = Math.sin(phi);
    const nz = Math.cos(theta) * cosPhi;

    const p = deformHeadUnitPoint(nx, ny, nz);
    const dir = new THREE.Vector3(nx, ny, nz).normalize();
    p.addScaledVector(dir, radialOffset);
    pos.setXYZ(i, p.x, p.y, p.z);
  }

  geom.computeVertexNormals();
  return geom;
}

/**
 * Builds the custom Visual Novel toon shader with:
 * - Soft cel shading (no harsh dark shadows in eye sockets or nose bridge)
 * - Optional spherical face-normal transfer (classic anime CG face lighting)
 * - Optional anisotropic violet hair sheen (#3E2B6B)
 * - Live directional blue-violet rim light (#7A8CFF)
 */
function createVNShaderMaterial(
  opts: VNShaderMaterialOptions,
): THREE.ShaderMaterial {
  const uniforms = {
    uBaseColor: { value: new THREE.Color(opts.baseColor) },
    uShadowColor: { value: new THREE.Color(opts.shadowColor) },
    uRimColor: { value: new THREE.Color(opts.rimColor ?? '#7A8CFF') },
    uRimStrength: { value: opts.rimStrength ?? 1.0 },
    uRimIntensity: { value: 1.0 },
    uRimPower: { value: opts.rimPower ?? 2.8 },
    uSoftness: { value: opts.softness ?? 0.22 },
    uLightDir: { value: new THREE.Vector3(0.35, 0.65, 0.72).normalize() },
    uRimDir: { value: new THREE.Vector3(-0.7, 0.45, -0.55).normalize() },
    uSphereNormalMix: { value: opts.sphereNormalMix ?? 0.0 },
    uSphereCenter: { value: (opts.sphereCenter ?? new THREE.Vector3(0, 0.01, -0.015)).clone() },
    uAnisoColor: { value: new THREE.Color(opts.anisoColor ?? '#3E2B6B') },
    uAnisoStrength: { value: opts.anisoStrength ?? 0.0 },
    uTexture: { value: opts.texture ?? null },
    uHasTexture: { value: opts.texture ? 1.0 : 0.0 },
    uOpacity: { value: opts.opacity ?? 1.0 },
  };

  return new THREE.ShaderMaterial({
    uniforms,
    transparent: opts.transparent ?? false,
    side: opts.side ?? THREE.FrontSide,
    depthWrite: opts.depthWrite ?? !(opts.transparent ?? false),
    vertexShader: /* glsl */ `
      uniform vec3 uSphereCenter;
      varying vec3 vWorldNormal;
      varying vec3 vSphereWorldNormal;
      varying vec3 vWorldPos;
      varying vec2 vUv;

      void main() {
        vUv = uv;
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        mat3 normalMat = mat3(modelMatrix);
        vWorldNormal = normalize(normalMat * normal);
        vec3 sphereLocalN = normalize(position - uSphereCenter);
        vSphereWorldNormal = normalize(normalMat * sphereLocalN);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uBaseColor;
      uniform vec3 uShadowColor;
      uniform vec3 uRimColor;
      uniform float uRimStrength;
      uniform float uRimIntensity;
      uniform float uRimPower;
      uniform float uSoftness;
      uniform vec3 uLightDir;
      uniform vec3 uRimDir;
      uniform float uSphereNormalMix;
      uniform vec3 uAnisoColor;
      uniform float uAnisoStrength;
      uniform sampler2D uTexture;
      uniform float uHasTexture;
      uniform float uOpacity;

      varying vec3 vWorldNormal;
      varying vec3 vSphereWorldNormal;
      varying vec3 vWorldPos;
      varying vec2 vUv;

      void main() {
        vec3 geoNormal = normalize(vWorldNormal);
        if (!gl_FrontFacing) {
          geoNormal = -geoNormal;
        }

        // Anime spherical face-normal transfer to eliminate harsh nose/eye socket shadows
        vec3 sphereWorldN = normalize(vSphereWorldNormal);
        vec3 N = normalize(mix(geoNormal, sphereWorldN, uSphereNormalMix));

        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 L = normalize(uLightDir);
        vec3 RL = normalize(uRimDir);

        // Soft diffused Visual Novel cel shading ramp
        float ndl = dot(N, L) * 0.5 + 0.5;
        float cel = smoothstep(0.42 - uSoftness, 0.42 + uSoftness, ndl);

        vec3 baseCol = uBaseColor;
        float texAlpha = 1.0;
        if (uHasTexture > 0.5) {
          vec4 tex = texture2D(uTexture, vUv);
          baseCol *= tex.rgb;
          texAlpha = tex.a;
        }

        vec3 shadowTint = uShadowColor;
        if (uHasTexture > 0.5) {
          shadowTint *= baseCol / max(uBaseColor, vec3(0.001));
        }
        vec3 shaded = mix(shadowTint, baseCol, cel);

        // Subtle crisp anisotropic horizontal violet hair sheen (#3E2B6B)
        if (uAnisoStrength > 0.001) {
          float haloBand = exp(-pow((vUv.y - 0.72) * 10.5, 2.0)) * 0.78
                         + exp(-pow((vUv.y - 0.38) * 13.0, 2.0)) * 0.22;
          float strandWave = 0.78 + 0.22 * sin(vUv.x * 48.0 + vUv.y * 4.0);
          float viewLift = pow(clamp(dot(N, normalize(L + V)), 0.0, 1.0), 6.0);
          float sheen = (haloBand * 0.65 + viewLift * 0.32) * strandWave * uAnisoStrength;
          shaded += uAnisoColor * sheen;
        }

        // Edge-focused directional Fresnel blue-violet rim light (#7A8CFF)
        float ndv = clamp(dot(geoNormal, V), 0.0, 1.0);
        float fresnel = pow(1.0 - ndv, uRimPower) * smoothstep(0.62, 0.12, ndv);
        float rimAlign = smoothstep(-0.05, 0.90, dot(geoNormal, RL) * 0.78 + 0.22);
        vec3 rim = uRimColor * fresnel * rimAlign * uRimStrength * uRimIntensity;

        vec3 finalCol = shaded + rim;
        float finalAlpha = uOpacity * texAlpha;
        if (finalAlpha < 0.02) discard;

        gl_FragColor = vec4(finalCol, finalAlpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

/**
 * Inverted-hull anime outline material tinted with colored ink (#1E1533 hair / #9BA8CC dress),
 * strictly avoiding harsh #000000 black outlines.
 */
function createOutlineMaterial(
  colorHex: string,
  thickness: number,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(colorHex) },
      uThickness: { value: thickness },
    },
    side: THREE.BackSide,
    vertexShader: /* glsl */ `
      uniform float uThickness;
      void main() {
        vec3 displaced = position + normalize(normal) * uThickness;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(displaced, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      void main() {
        gl_FragColor = vec4(uColor, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

/**
 * Generates a high-resolution 512x512 procedural anime iris texture matching the reference heroine:
 * Deep violet-indigo (#2D2654) upper/outer rim transitioning smoothly into cool luminous
 * cyan-aqua (#5FD0E6) along the lower iris crescent, with crisp dual VN specular highlights.
 */
function createIrisCanvasTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return new THREE.CanvasTexture(canvas);
  }

  const cx = size * 0.5;
  const cy = size * 0.5;
  const r = size * 0.44;

  ctx.clearRect(0, 0, size, size);

  // Outer iris base clip
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(cx, cy, r * 0.94, r * 1.02, 0, 0, Math.PI * 2);
  ctx.clip();

  // Primary vertical gradient: deep violet-indigo #2D2654 -> indigo -> cool cyan-aqua #5FD0E6
  const baseGrad = ctx.createLinearGradient(cx, cy - r, cx, cy + r);
  baseGrad.addColorStop(0.0, '#191433');
  baseGrad.addColorStop(0.28, '#2D2654');
  baseGrad.addColorStop(0.58, '#41407D');
  baseGrad.addColorStop(0.78, '#4F9FC9');
  baseGrad.addColorStop(0.95, '#5FD0E6');
  baseGrad.addColorStop(1.0, '#96ECFA');
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 0, size, size);

  // Delicate radial anime iris fiber strokes
  for (let i = 0; i < 96; i++) {
    const angle = (i / 96) * Math.PI * 2;
    const inner = r * 0.28;
    const outer = r * (0.86 + (i % 3) * 0.04);
    ctx.strokeStyle =
      Math.sin(angle) > 0.15
        ? 'rgba(130, 232, 248, 0.24)'
        : 'rgba(122, 134, 215, 0.16)';
    ctx.lineWidth = i % 2 === 0 ? 2.5 : 1.4;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(angle) * inner, cy + Math.sin(angle) * inner);
    ctx.lineTo(cx + Math.cos(angle) * outer, cy + Math.sin(angle) * outer);
    ctx.stroke();
  }

  // Luminous lower-rim cyan-aqua crescent glow (#5FD0E6)
  const aquaGlow = ctx.createRadialGradient(
    cx,
    cy + r * 0.46,
    r * 0.08,
    cx,
    cy + r * 0.38,
    r * 0.62,
  );
  aquaGlow.addColorStop(0.0, 'rgba(135, 242, 255, 0.92)');
  aquaGlow.addColorStop(0.45, 'rgba(95, 208, 230, 0.65)');
  aquaGlow.addColorStop(1.0, 'rgba(95, 208, 230, 0.0)');
  ctx.fillStyle = aquaGlow;
  ctx.fillRect(0, 0, size, size);

  // Upper eyelid soft indigo shadow cast over the top third of the iris
  const topShadow = ctx.createLinearGradient(cx, cy - r, cx, cy + r * 0.05);
  topShadow.addColorStop(0.0, 'rgba(16, 12, 34, 0.78)');
  topShadow.addColorStop(0.55, 'rgba(32, 24, 66, 0.35)');
  topShadow.addColorStop(1.0, 'rgba(32, 24, 66, 0.0)');
  ctx.fillStyle = topShadow;
  ctx.fillRect(0, 0, size, size);

  // Refined pupil (deep violet-obsidian)
  const pupilGrad = ctx.createRadialGradient(cx, cy - r * 0.04, 2, cx, cy, r * 0.34);
  pupilGrad.addColorStop(0.0, '#0E0B1D');
  pupilGrad.addColorStop(0.7, '#1B1536');
  pupilGrad.addColorStop(1.0, 'rgba(45, 38, 84, 0.0)');
  ctx.fillStyle = pupilGrad;
  ctx.beginPath();
  ctx.ellipse(cx, cy - r * 0.02, r * 0.32, r * 0.35, 0, 0, Math.PI * 2);
  ctx.fill();

  // Subtle dark violet-indigo limbal border
  ctx.strokeStyle = '#1E183C';
  ctx.lineWidth = 18;
  ctx.beginPath();
  ctx.ellipse(cx, cy, r * 0.92, r * 1.0, 0, 0, Math.PI * 2);
  ctx.stroke();

  // Crisp VN catchlights (primary upper-left teardrop + delicate lower-right sparkle)
  ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
  ctx.beginPath();
  ctx.ellipse(
    cx - r * 0.34,
    cy - r * 0.3,
    r * 0.16,
    r * 0.11,
    -0.45,
    0,
    Math.PI * 2,
  );
  ctx.fill();

  ctx.fillStyle = 'rgba(225, 248, 255, 0.88)';
  ctx.beginPath();
  ctx.arc(cx + r * 0.32, cy + r * 0.26, r * 0.075, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = 'rgba(255, 255, 255, 0.65)';
  ctx.beginPath();
  ctx.arc(cx - r * 0.12, cy - r * 0.44, r * 0.045, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Procedural scalloped white lace texture for headband, collar/choker, and ruffled gown trim.
 */
function createWhiteLaceTexture(): THREE.CanvasTexture {
  const w = 512;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return new THREE.CanvasTexture(canvas);
  }

  ctx.clearRect(0, 0, w, h);

  // Delicate translucent ivory-white fabric body
  const bodyGrad = ctx.createLinearGradient(0, 0, 0, h);
  bodyGrad.addColorStop(0.0, 'rgba(248, 250, 255, 0.15)');
  bodyGrad.addColorStop(0.18, 'rgba(248, 250, 255, 0.92)');
  bodyGrad.addColorStop(0.84, 'rgba(242, 246, 255, 0.94)');
  bodyGrad.addColorStop(1.0, 'rgba(225, 232, 248, 0.1)');
  ctx.fillStyle = bodyGrad;
  ctx.fillRect(0, 28, w, h - 56);

  // Scalloped floral lace arches along top & bottom borders
  const scallops = 12;
  const step = w / scallops;
  ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
  ctx.strokeStyle = 'rgba(155, 168, 204, 0.65)';
  ctx.lineWidth = 2.5;

  for (let i = 0; i <= scallops; i++) {
    const x = i * step;
    // Top scallops
    ctx.beginPath();
    ctx.arc(x, 38, step * 0.48, Math.PI, 0);
    ctx.fill();
    ctx.stroke();

    // Bottom scallops
    ctx.beginPath();
    ctx.arc(x, h - 38, step * 0.48, 0, Math.PI);
    ctx.fill();
    ctx.stroke();

    // Fine embroidered eyelets
    ctx.fillStyle = 'rgba(190, 202, 230, 0.42)';
    ctx.beginPath();
    ctx.arc(x, h * 0.5, 6, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x, h * 0.5, 12, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
    ctx.strokeStyle = 'rgba(155, 168, 204, 0.65)';
    ctx.lineWidth = 2.5;
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Procedural soft translucent rosy-peach blush gradient for upper cheeks.
 */
function createBlushTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return new THREE.CanvasTexture(canvas);

  const grad = ctx.createRadialGradient(
    size * 0.5,
    size * 0.5,
    size * 0.04,
    size * 0.5,
    size * 0.5,
    size * 0.48,
  );
  grad.addColorStop(0.0, 'rgba(244, 154, 166, 0.85)');
  grad.addColorStop(0.55, 'rgba(245, 166, 176, 0.36)');
  grad.addColorStop(1.0, 'rgba(245, 166, 176, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Procedural GLSL almond VN eye material with pixel-sharp aperture clipping,
 * animated gaze, smooth blinking, double eyelid fold, and emotion shaping.
 */
function createAlmondEyeMaterial(
  irisTexture: THREE.Texture,
  sideSign: -1 | 1,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uIrisTex: { value: irisTexture },
      uSide: { value: sideSign }, // -1 = viewer's left (char right), +1 = viewer's right (char left)
      uGaze: { value: new THREE.Vector2(0, 0) },
      uBlink: { value: 0.0 },
      uHappy: { value: 0.0 },
      uSad: { value: 0.0 },
      uSurprised: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uIrisTex;
      uniform float uSide;
      uniform vec2 uGaze;
      uniform float uBlink;
      uniform float uHappy;
      uniform float uSad;
      uniform float uSurprised;

      varying vec2 vUv;

      void main() {
        // Flip horizontal local space so x = -1 is inner corner (toward nose), +1 is outer corner
        float x = (vUv.x - 0.5) * 2.0 * uSide;
        float y = (vUv.y - 0.5) * 2.0;

        // Tapered mature almond width factor (graceful elongated shape)
        float xClamp = clamp(x, -0.96, 0.96);
        float archShape = sqrt(max(0.0, 1.0 - pow(xClamp / 0.94, 2.0)));

        // Calm mature slight outer-corner grace; subtle tilt for melancholic sadness
        float outerLift = 0.05 * xClamp - uSad * 0.14 * xClamp;
        float openFactor = clamp(1.0 - uBlink * 0.98, 0.02, 1.0);
        float wideBoost = 1.0 + uSurprised * 0.18 - uSad * 0.12;

        float baseTop = (0.48 * archShape + 0.08 * (1.0 - xClamp * xClamp)) * wideBoost + outerLift;
        float baseBottom = -0.34 * archShape * (1.0 - uHappy * 0.45) + uHappy * 0.16 * (1.0 - xClamp * xClamp) + outerLift * 0.35;

        // Blink brings upper lid down gracefully toward the closed-eye curve
        float closedCurve = mix(baseBottom, baseBottom + 0.08 * (1.0 - xClamp * xClamp), 0.5);
        float upperLid = mix(closedCurve, baseTop, openFactor);
        float lowerLid = baseBottom;

        // Upper eyelash thickness (slightly fuller at outer corner like early-2010s VN art)
        float lashWidth = mix(0.11, 0.18, clamp((x + 0.8) * 0.6, 0.0, 1.0)) * smoothstep(0.98, 0.72, abs(x));
        float lowerLashWidth = 0.042 * smoothstep(0.92, 0.35, abs(x)) * smoothstep(-0.6, 0.4, x);

        float inAperture = smoothstep(lowerLid - 0.02, lowerLid + 0.02, y)
                         * (1.0 - smoothstep(upperLid - 0.02, upperLid + 0.02, y))
                         * smoothstep(0.95, 0.84, abs(x));

        // Upper curved lash stroke (#1A162B black-violet)
        float upperLash = smoothstep(upperLid - 0.025, upperLid + 0.015, y)
                        * (1.0 - smoothstep(upperLid + lashWidth - 0.02, upperLid + lashWidth + 0.025, y))
                        * smoothstep(0.99, 0.82, abs(x));

        // Delicate outer wing flick
        float wingDist = length(vec2((x - 0.89) * 2.2, (y - (upperLid + 0.03)) * 5.0));
        float wingLash = (1.0 - smoothstep(0.18, 0.36, wingDist)) * smoothstep(0.65, 0.85, x);

        // Delicate lower lash edge
        float lowerLash = smoothstep(lowerLid - lowerLashWidth - 0.015, lowerLid - lowerLashWidth + 0.01, y)
                        * (1.0 - smoothstep(lowerLid - 0.01, lowerLid + 0.02, y))
                        * openFactor;

        // Fine double-eyelid crease above upper lash
        float creaseY = upperLid + lashWidth + 0.14 + uSurprised * 0.05;
        float creaseLine = (1.0 - smoothstep(0.012, 0.036, abs(y - creaseY)))
                         * smoothstep(0.86, 0.45, abs(x))
                         * 0.48 * openFactor;

        // Sclera with cool lavender upper-lid cast shadow
        float lidShadow = smoothstep(upperLid - 0.24, upperLid, y);
        vec3 scleraColor = mix(vec3(0.975, 0.98, 0.996), vec3(0.80, 0.83, 0.93), lidShadow * 0.72);

        // Iris placement & gaze offset (naturally clipped by inAperture)
        float irisScale = mix(1.0, 1.12, uSurprised);
        vec2 irisCenter = vec2(uGaze.x * 0.22 * uSide, uGaze.y * 0.16 + 0.02);
        vec2 irisUv = vec2(
          ((x - irisCenter.x) / (0.98 / irisScale)) * 0.5 + 0.5,
          ((y - irisCenter.y) / (1.05 / irisScale)) * 0.5 + 0.5
        );

        vec4 irisSample = vec4(0.0);
        if (irisUv.x >= 0.0 && irisUv.x <= 1.0 && irisUv.y >= 0.0 && irisUv.y <= 1.0) {
          irisSample = texture2D(uIrisTex, irisUv);
        }

        vec3 eyeInside = mix(scleraColor, irisSample.rgb, irisSample.a);
        // Subtle lower-lid pink-ivory reflection for lifelike VN warmth
        float lowerGlow = smoothstep(lowerLid + 0.12, lowerLid, y) * 0.12;
        eyeInside += vec3(0.18, 0.24, 0.35) * lowerGlow;

        vec3 lashCol = vec3(0.105, 0.088, 0.175); // #1B162D dark violet-ink lash
        vec3 creaseCol = vec3(0.68, 0.56, 0.58);

        vec3 col = eyeInside;
        float alpha = inAperture;

        float lashAlpha = clamp(max(max(upperLash, wingLash), lowerLash * 0.65), 0.0, 1.0);
        col = mix(col, lashCol, lashAlpha);
        alpha = max(alpha, lashAlpha);

        col = mix(col, creaseCol, creaseLine * (1.0 - lashAlpha));
        alpha = max(alpha, creaseLine);

        if (alpha < 0.01) discard;
        gl_FragColor = vec4(col, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

/**
 * Procedural GLSL delicate anime/VN mouth material smoothly interpolating between
 * calm closed lip line and expressive vowel shapes (aa, ih, ou, ee, oh).
 */
function createVNMouthMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uOpen: { value: 0.0 },
      uWidth: { value: 0.55 },
      uSmile: { value: 0.0 },
      uRound: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uOpen;
      uniform float uWidth;
      uniform float uSmile;
      uniform float uRound;
      varying vec2 vUv;

      void main() {
        float x = (vUv.x - 0.5) * 2.0;
        float y = (vUv.y - 0.5) * 2.0;

        float rx = mix(0.62, 0.34, uRound) * mix(0.85, 1.15, uWidth);
        float smileBend = uSmile * 0.26 * (x * x);
        float cy = y - smileBend;

        // Closed delicate VN lip curve
        float closedThickness = 0.085 * smoothstep(rx + 0.06, rx * 0.35, abs(x));
        float closedLip = (1.0 - smoothstep(closedThickness * 0.45, closedThickness, abs(cy)))
                        * smoothstep(rx + 0.06, rx * 0.72, abs(x));

        // Open anime mouth ellipse (slightly fuller lower curve)
        float openH = clamp(uOpen * 0.68, 0.0, 0.72);
        float normX = x / max(0.15, rx);
        float normY = (cy + openH * 0.14) / max(0.06, openH);
        float distSq = normX * normX + normY * normY;

        float insideMask = (1.0 - smoothstep(0.84, 1.0, distSq)) * smoothstep(0.04, 0.14, uOpen);
        float lipOutline = (smoothstep(0.76, 0.92, distSq) * (1.0 - smoothstep(0.95, 1.12, distSq)))
                         * smoothstep(0.04, 0.14, uOpen);

        // Soft rose mouth interior + gentle warm lower tongue highlight
        vec3 deepMouth = vec3(0.32, 0.09, 0.14);
        vec3 tongueHint = vec3(0.68, 0.28, 0.34);
        float tongueGrad = smoothstep(0.1, -0.75, normY);
        vec3 interiorCol = mix(deepMouth, tongueHint, tongueGrad * 0.72);

        // Subtle pale upper teeth hint for wide smiles / 'ee'
        float teethBand = smoothstep(0.28, 0.68, normY) * smoothstep(0.18, 0.5, uWidth) * 0.6;
        interiorCol = mix(interiorCol, vec3(0.92, 0.91, 0.95), teethBand);

        vec3 lipColor = vec3(0.46, 0.20, 0.25); // Refined rose-taupe VN lip ink

        vec3 col = lipColor;
        float alpha = closedLip * (1.0 - smoothstep(0.06, 0.18, uOpen) * 0.85);

        col = mix(col, interiorCol, insideMask);
        alpha = max(alpha, insideMask * 0.95);

        col = mix(col, lipColor, lipOutline * 0.85);
        alpha = max(alpha, lipOutline * 0.88);

        if (alpha < 0.01) discard;
        gl_FragColor = vec4(col, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

/**
 * Helper to create a gently curved tapered hair ribbon mesh with smooth UV mapping
 * for natural black-violet strands (#1A162B base, #3E2B6B sheen).
 */
function createHairRibbonGeometry(
  length: number,
  topWidth: number,
  bottomWidth: number,
  thickness: number,
  curveBackZ: number,
  curveSideX: number,
  segY = 14,
): THREE.BufferGeometry {
  const geom = new THREE.PlaneGeometry(1, 1, 3, segY);
  const pos = geom.attributes.position as THREE.BufferAttribute;
  const uv = geom.attributes.uv as THREE.BufferAttribute;

  for (let i = 0; i < pos.count; i++) {
    const u = uv.getX(i); // 0..1 across width
    const v = uv.getY(i); // 1 = top root, 0 = bottom tip
    const t = 1 - v; // 0 at root -> 1 at tip

    // Taper width smoothly into a fine silky anime point at the bottom
    const tipTaper = t > 0.72 ? 1 - Math.pow((t - 0.72) / 0.28, 1.4) * 0.82 : 1.0;
    const width = THREE.MathUtils.lerp(topWidth, bottomWidth, t) * tipTaper;

    // Cross-section subtle cylindrical ridge so hair catches light gracefully
    const across = u - 0.5;
    const ridgeZ = (1 - 4 * across * across) * thickness * (1 - t * 0.5);

    const x = across * width + Math.sin(t * Math.PI * 0.85) * curveSideX;
    const y = -t * length;
    const z =
      ridgeZ +
      Math.sin(t * Math.PI * 0.75) * curveBackZ +
      t * t * curveBackZ * 0.45;

    pos.setXYZ(i, x, y, z);
  }

  geom.computeVertexNormals();
  return geom;
}

/**
 * Delicate early-2010s Visual Novel nose bridge accent (whisper-soft tapered side shadow
 * plus warm ivory nose-tip highlight dot) so the mid-face reads crisply without heavy 3D shadows.
 */
function createVNNoseMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {},
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        float x = (vUv.x - 0.5) * 2.0;
        float y = (vUv.y - 0.5) * 2.0;

        // Delicate tapered vertical bridge stroke slightly left of midline
        float bridgeX = (x + 0.14) / 0.24;
        float bridgeY = (y + 0.05) / 0.72;
        float bridgeShape = exp(-(bridgeX * bridgeX * 2.8 + bridgeY * bridgeY * 2.2));
        float tipShadow = exp(-(pow((x + 0.08) / 0.28, 2.0) + pow((y + 0.42) / 0.24, 2.0)));

        // Subtle luminous porcelain highlight on nose tip
        float highlight = exp(-(pow((x - 0.10) / 0.22, 2.0) + pow((y + 0.30) / 0.20, 2.0)));

        vec3 shadowCol = vec3(0.58, 0.41, 0.43);
        vec3 hiCol = vec3(1.0, 0.97, 0.95);

        float sAlpha = clamp(bridgeShape * 0.36 + tipShadow * 0.44, 0.0, 0.56);
        float hAlpha = clamp(highlight * 0.44, 0.0, 0.50);
        float alpha = clamp(sAlpha + hAlpha, 0.0, 0.68);
        if (alpha < 0.01) discard;

        vec3 col = mix(shadowCol, hiCol, hAlpha / max(0.001, alpha));
        gl_FragColor = vec4(col, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

/**
 * Creates a smooth crown-rooted curved bang strand that hugs the rounded forehead contour
 * cleanly under the hair cap (eliminating any boxy horizontal forehead step) and tapers
 * organically into wispy anime tips over the brows.
 */
function createForeheadBangGeometry(
  thetaCenter: number,
  phiStart: number,
  phiEnd: number,
  widthTop: number,
  widthMid: number,
  radialLiftStart: number,
  radialLiftEnd: number,
  sideSweep = 0,
  segY = 14,
): THREE.BufferGeometry {
  const geom = new THREE.PlaneGeometry(1, 1, 3, segY);
  const pos = geom.attributes.position as THREE.BufferAttribute;
  const uv = geom.attributes.uv as THREE.BufferAttribute;

  for (let i = 0; i < pos.count; i++) {
    const u = uv.getX(i); // 0..1 across width
    const v = uv.getY(i); // 1 = top root, 0 = bottom tip
    const t = clamp(1 - v, 0, 1); // 0 at crown root -> 1 at tip

    // Full width through upper/mid forehead, soft feathery point in lower 35%
    const tipTaper =
      t > 0.62 ? 1 - Math.pow(Math.max(0, (t - 0.62) / 0.38), 1.35) * 0.92 : 1.0;
    const width =
      THREE.MathUtils.lerp(widthTop, widthMid, Math.sin(t * Math.PI * 0.5)) *
      tipTaper;

    const phi = THREE.MathUtils.lerp(phiStart, phiEnd, t);
    const across = u - 0.5;
    const theta =
      thetaCenter +
      sideSweep * t * t +
      (across * width) / Math.max(0.03, 0.08 * Math.sin(Math.max(0.22, phi)));

    const nx = Math.sin(phi) * Math.sin(theta);
    const ny = Math.cos(phi);
    const nz = Math.sin(phi) * Math.cos(theta);

    const base = deformHeadUnitPoint(nx, ny, nz);
    const dir = new THREE.Vector3(nx, ny, nz).normalize();

    // Smooth dome curve: tucked tightly at crown root, lifting gently over brow with slight ridge
    const archLift = THREE.MathUtils.lerp(
      radialLiftStart,
      radialLiftEnd,
      Math.pow(t, 0.8),
    );
    const ridge = (1 - 4 * across * across) * 0.0026 * (1 - t * 0.45);
    base.addScaledVector(dir, archLift + ridge);
    base.y += 0.004 * (1 - t);

    pos.setXYZ(i, base.x, base.y, base.z);
  }

  geom.computeVertexNormals();
  return geom;
}

/**
 * Constructs the 3D Stylized Mature Visual Novel Heroine Bust/Head Placeholder.
 * Strictly obeys 7–7.5 head mature proportions (early-2010s WHITE ALBUM 2 aesthetic)
 * with articulated spine -> chest -> neck -> head bones, animated almond eyes,
 * vowel-driven mouth, cheek blush, spring-pendulum black-violet hair, white lace
 * headband + viewer-right translucent tulle cluster, high lace collar, and
 * off-shoulder multi-tiered ruffled white formal concert gown.
 */
export function createStylizedVNAvatar(): AvatarInstance {
  const root = new THREE.Group();
  root.name = 'StylizedMatureVNAvatar';

  const disposableGeometries: THREE.BufferGeometry[] = [];
  const disposableMaterials: THREE.Material[] = [];
  const disposableTextures: THREE.Texture[] = [];
  const vnShaderMaterials: THREE.ShaderMaterial[] = [];

  const trackGeom = <T extends THREE.BufferGeometry>(g: T): T => {
    disposableGeometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    disposableMaterials.push(m);
    if (m instanceof THREE.ShaderMaterial && m.uniforms.uRimIntensity) {
      vnShaderMaterials.push(m);
    }
    return m;
  };
  const trackTex = <T extends THREE.Texture>(t: T): T => {
    disposableTextures.push(t);
    return t;
  };

  // --- Shared Textures ---
  const irisTex = trackTex(createIrisCanvasTexture());
  const laceTex = trackTex(createWhiteLaceTexture());
  const blushTex = trackTex(createBlushTexture());

  // --- Shared Curated VN Palette Materials (Linear-safe for ACES + subtle Bloom) ---
  // Porcelain ivory face skin with spherical normal transfer (zero harsh nose/eye socket shadows)
  const faceSkinMat = trackMat(
    createVNShaderMaterial({
      baseColor: '#F9E6DC',
      shadowColor: '#DDBDC0',
      rimColor: '#7A8CFF',
      rimStrength: 0.52,
      rimPower: 3.1,
      softness: 0.34,
      sphereNormalMix: 0.84,
      sphereCenter: new THREE.Vector3(0, 0.012, -0.018),
    }),
  );

  // Neck & collarbone/shoulder skin
  const bodySkinMat = trackMat(
    createVNShaderMaterial({
      baseColor: '#F6E1D7',
      shadowColor: '#D6B3B8',
      rimColor: '#7A8CFF',
      rimStrength: 0.62,
      rimPower: 2.9,
      softness: 0.3,
      sphereNormalMix: 0.25,
    }),
  );

  // Long flowing sleek black-violet hair (#1A162B base with subtle #3E2B6B violet sheen & edge-only #7A8CFF rim)
  const hairMat = trackMat(
    createVNShaderMaterial({
      baseColor: '#161224',
      shadowColor: '#0B0815',
      rimColor: '#7A8CFF',
      rimStrength: 0.92,
      rimPower: 4.1,
      softness: 0.22,
      anisoColor: '#3E2B6B',
      anisoStrength: 0.36,
      side: THREE.DoubleSide,
    }),
  );
  const hairOutlineMat = trackMat(createOutlineMaterial('#1E1533', 0.002));
  const skinOutlineMat = trackMat(createOutlineMaterial('#C29DA2', 0.0011));

  // Formal white concert gown satin (cool lavender-blue shadow, #9BA8CC outline)
  const dressMat = trackMat(
    createVNShaderMaterial({
      baseColor: '#EAEFF9',
      shadowColor: '#B8C5E2',
      rimColor: '#7A8CFF',
      rimStrength: 0.92,
      rimPower: 2.8,
      softness: 0.26,
      side: THREE.DoubleSide,
    }),
  );
  const dressOutlineMat = trackMat(createOutlineMaterial('#9BA8CC', 0.0018));

  // Translucent scalloped white lace material (collar, headband, ruffles)
  const laceMat = trackMat(
    createVNShaderMaterial({
      baseColor: '#F1F5FC',
      shadowColor: '#BDC9E4',
      rimColor: '#7A8CFF',
      rimStrength: 0.9,
      rimPower: 2.6,
      softness: 0.3,
      texture: laceTex,
      transparent: true,
      opacity: 0.94,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  );

  // Sheer white tulle petals with soft periwinkle fold shading for the right-side headpiece cluster
  const tulleMat = trackMat(
    createVNShaderMaterial({
      baseColor: '#F2F6FF',
      shadowColor: '#B3C2E3',
      rimColor: '#8CA0FF',
      rimStrength: 1.05,
      rimPower: 2.5,
      softness: 0.32,
      transparent: true,
      opacity: 0.78,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  );

  // --- Articulated Humanoid Hierarchy (Standard 1.64m Mature VN VRM Coordinates) ---
  const spinePivot = new THREE.Group();
  spinePivot.position.set(0, 1.02, 0);
  root.add(spinePivot);

  const chestPivot = new THREE.Group();
  chestPivot.position.set(0, 0.14, 0);
  spinePivot.add(chestPivot);

  // Refined mature 7.3-head neck & collarbone proportions (eliminates stretched neck gap)
  const neckPivot = new THREE.Group();
  neckPivot.position.set(0, 0.114, 0);
  chestPivot.add(neckPivot);

  const headPivot = new THREE.Group();
  headPivot.position.set(0, 0.068, 0.004);
  neckPivot.add(headPivot);

  // =========================================================================
  // 1. OFF-SHOULDER MULTI-TIERED RUFFLED WHITE FORMAL GOWN BUST (chestPivot)
  // =========================================================================
  const bustGroup = new THREE.Group();
  chestPivot.add(bustGroup);

  // One continuous, smoothly sloping anatomical collarbone / trapezius / shoulder yoke
  // (no detached ball-joint shoulder spheres)
  const shoulderYokeGeom = trackGeom(new THREE.SphereGeometry(1, 44, 28));
  const yokePos = shoulderYokeGeom.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < yokePos.count; i++) {
    const nx = yokePos.getX(i);
    const ny = yokePos.getY(i);
    const nz = yokePos.getZ(i);

    const topBlend = clamp(ny, 0, 1);
    const widthProfile = THREE.MathUtils.lerp(0.166, 0.036, Math.pow(topBlend, 1.38));
    const depthProfile = THREE.MathUtils.lerp(0.066, 0.033, Math.pow(topBlend, 1.25));

    // Gentle graceful downward slope into the bare shoulders and off-shoulder sleeve bands
    const outerSlope = Math.pow(Math.abs(nx), 1.55) * 0.038;
    const x = nx * widthProfile;
    const y = ny * 0.064 + 0.066 - outerSlope;
    const z = nz * depthProfile - 0.006;

    yokePos.setXYZ(i, x, y, z);
  }
  shoulderYokeGeom.computeVertexNormals();
  bustGroup.add(new THREE.Mesh(shoulderYokeGeom, bodySkinMat));

  // Graceful bare upper arms, off-shoulder puffed lace bands & long white opera gloves
  for (const side of [-1, 1] as const) {
    // Upper arm emerges smoothly from inside the sloping shoulder yoke
    const armGeom = trackGeom(new THREE.CylinderGeometry(0.029, 0.024, 0.145, 20));
    const arm = new THREE.Mesh(armGeom, bodySkinMat);
    arm.position.set(side * 0.143, -0.016, -0.007);
    arm.rotation.z = side * 0.075;
    bustGroup.add(arm);

    // Long white opera glove continuing gracefully past the lower frame
    const gloveGeom = trackGeom(new THREE.CylinderGeometry(0.025, 0.021, 0.28, 18));
    const glove = new THREE.Mesh(gloveGeom, dressMat);
    glove.position.set(side * 0.154, -0.205, -0.006);
    glove.rotation.z = side * 0.055;
    bustGroup.add(glove);

    const gloveOutline = new THREE.Mesh(gloveGeom, dressOutlineMat);
    gloveOutline.position.copy(glove.position);
    gloveOutline.rotation.copy(glove.rotation);
    bustGroup.add(gloveOutline);

    // Delicate lace trim at top of opera glove
    const gloveLaceGeom = trackGeom(new THREE.CylinderGeometry(0.026, 0.025, 0.018, 20, 1, true));
    const gloveLace = new THREE.Mesh(gloveLaceGeom, laceMat);
    gloveLace.position.set(side * 0.148, -0.070, -0.007);
    gloveLace.rotation.z = side * 0.065;
    bustGroup.add(gloveLace);

    // Off-shoulder draped puffed white satin sleeve band hugging the outer shoulder smoothly
    const puffGeom = trackGeom(new THREE.TorusGeometry(0.036, 0.020, 16, 28));
    puffGeom.scale(1.14, 0.82, 1.04);
    const puff = new THREE.Mesh(puffGeom, dressMat);
    puff.position.set(side * 0.138, 0.033, -0.004);
    puff.rotation.x = Math.PI * 0.48;
    puff.rotation.y = side * 0.24;
    bustGroup.add(puff);

    const puffOutline = new THREE.Mesh(puffGeom, dressOutlineMat);
    puffOutline.position.copy(puff.position);
    puffOutline.rotation.copy(puff.rotation);
    bustGroup.add(puffOutline);

    // Ruffled lace lower cuff on the off-shoulder band
    const cuffGeom = trackGeom(new THREE.CylinderGeometry(0.040, 0.049, 0.034, 22, 1, true));
    const cuff = new THREE.Mesh(cuffGeom, laceMat);
    cuff.position.set(side * 0.141, 0.011, -0.004);
    cuff.rotation.z = side * 0.10;
    bustGroup.add(cuff);
  }

  // Fitted ivory-white formal bodice (raised cleanly to close bare chest gap)
  const bodiceGeom = trackGeom(new THREE.CylinderGeometry(0.116, 0.084, 0.29, 36, 12));
  const bodicePos = bodiceGeom.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < bodicePos.count; i++) {
    let x = bodicePos.getX(i);
    const y = bodicePos.getY(i);
    let z = bodicePos.getZ(i);
    const t = (y + 0.145) / 0.29;

    x *= 1.04;
    z *= 0.72;

    if (z > 0) {
      const bustBump = Math.exp(-Math.pow((t - 0.72) * 4.2, 2)) * 0.031;
      z += bustBump * (z / Math.max(0.02, Math.hypot(x * 0.85, z)));
    }

    const frontFactor = Math.max(0, z / 0.09);
    const yOut = t > 0.92 ? y - 0.014 * frontFactor * Math.exp(-x * x * 160) : y;

    bodicePos.setXYZ(i, x, yOut, z);
  }
  bodiceGeom.computeVertexNormals();
  const bodiceMesh = new THREE.Mesh(bodiceGeom, dressMat);
  bodiceMesh.position.set(0, -0.075, -0.004);
  bustGroup.add(bodiceMesh);

  const bodiceOutline = new THREE.Mesh(bodiceGeom, dressOutlineMat);
  bodiceOutline.position.copy(bodiceMesh.position);
  bustGroup.add(bodiceOutline);

  // Multi-tiered pleated white lace ruffles (neckline ruffle + mid bodice ruffle + lower gown flare)
  const buildRuffleTier = (
    radiusTop: number,
    radiusBottom: number,
    height: number,
    yPos: number,
    pleats: number,
    amplitude: number,
    useLace: boolean,
  ): void => {
    const geom = trackGeom(
      new THREE.CylinderGeometry(radiusTop, radiusBottom, height, 64, 4, true),
    );
    const pos = geom.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const angle = Math.atan2(z, x);
      const bottomRatio = clamp(0.5 - y / height, 0, 1);
      const ripple =
        1 +
        Math.sin(angle * pleats) * amplitude * bottomRatio +
        Math.cos(angle * (pleats * 0.5)) * (amplitude * 0.35) * bottomRatio;
      pos.setXYZ(i, x * 1.05 * ripple, y, z * 0.75 * ripple);
    }
    geom.computeVertexNormals();
    const mesh = new THREE.Mesh(geom, useLace ? laceMat : dressMat);
    mesh.position.set(0, yPos, -0.004);
    bustGroup.add(mesh);
  };

  buildRuffleTier(0.109, 0.129, 0.040, 0.054, 18, 0.065, true);
  buildRuffleTier(0.092, 0.162, 0.095, -0.178, 16, 0.085, false);
  buildRuffleTier(0.102, 0.182, 0.088, -0.218, 22, 0.095, true);
  buildRuffleTier(0.122, 0.252, 0.16, -0.298, 18, 0.08, false);

  // Sculpted White Fabric Rose Accent at front-right waist/hip (viewer's right, matching WA2 gown)
  const roseGroup = new THREE.Group();
  roseGroup.position.set(0.086, -0.160, 0.08);
  roseGroup.rotation.set(0.25, 0.45, -0.2);
  bustGroup.add(roseGroup);

  for (let ring = 0; ring < 3; ring++) {
    const petalCount = 5 + ring * 2;
    const ringRadius = 0.008 + ring * 0.010;
    for (let p = 0; p < petalCount; p++) {
      const a = (p / petalCount) * Math.PI * 2 + ring * 0.55;
      const petalGeom = trackGeom(
        new THREE.SphereGeometry(0.013 + ring * 0.004, 10, 8, 0, Math.PI, 0, Math.PI * 0.8),
      );
      petalGeom.scale(1.0, 0.85, 0.35);
      const petal = new THREE.Mesh(petalGeom, ring === 2 ? laceMat : dressMat);
      petal.position.set(
        Math.cos(a) * ringRadius,
        Math.sin(a) * ringRadius,
        0.006 - ring * 0.003,
      );
      petal.rotation.z = a + Math.PI * 0.5;
      petal.rotation.x = 0.35 + ring * 0.25;
      roseGroup.add(petal);
    }
  }

  // =========================================================================
  // 2. SLENDER GRACEFUL NECK & SNUG HIGH WHITE LACE CHOKER (neckPivot)
  // =========================================================================
  const neckGeom = trackGeom(new THREE.CylinderGeometry(0.027, 0.032, 0.096, 24));
  const neckMesh = new THREE.Mesh(neckGeom, bodySkinMat);
  neckMesh.position.set(0, 0.028, -0.004);
  neckPivot.add(neckMesh);

  // Single refined contoured white lace choker hugging the slender neck smoothly
  const chokerBaseGeom = trackGeom(new THREE.CylinderGeometry(0.030, 0.0335, 0.028, 32, 1, true));
  const chokerBase = new THREE.Mesh(chokerBaseGeom, dressMat);
  chokerBase.position.set(0, 0.022, -0.0035);
  neckPivot.add(chokerBase);

  const chokerLaceTopGeom = trackGeom(new THREE.CylinderGeometry(0.0325, 0.0305, 0.016, 32, 1, true));
  const chokerLaceTop = new THREE.Mesh(chokerLaceTopGeom, laceMat);
  chokerLaceTop.position.set(0, 0.039, -0.0035);
  neckPivot.add(chokerLaceTop);

  // Delicate flared lace trim draping softly onto the collarbone
  const collarFrillGeom = trackGeom(new THREE.CylinderGeometry(0.0335, 0.048, 0.022, 32, 1, true));
  const collarFrill = new THREE.Mesh(collarFrillGeom, laceMat);
  collarFrill.position.set(0, 0.004, -0.0035);
  neckPivot.add(collarFrill);

  // =========================================================================
  // 3. SCULPTED MATURE VN HEAD & EXPRESSIVE FACE (headPivot)
  // =========================================================================
  const headGeom = trackGeom(new THREE.SphereGeometry(1, 44, 34));
  const headPos = headGeom.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < headPos.count; i++) {
    const p = deformHeadUnitPoint(
      headPos.getX(i),
      headPos.getY(i),
      headPos.getZ(i),
    );
    headPos.setXYZ(i, p.x, p.y, p.z);
  }
  headGeom.computeVertexNormals();
  const headMesh = new THREE.Mesh(headGeom, faceSkinMat);
  headMesh.position.set(0, 0.068, 0);
  headPivot.add(headMesh);

  const headOutline = new THREE.Mesh(headGeom, skinOutlineMat);
  headOutline.position.copy(headMesh.position);
  headPivot.add(headOutline);

  // Face container centered at headMesh center (0, 0.068, 0)
  const faceGroup = new THREE.Group();
  faceGroup.position.set(0, 0.068, 0);
  headPivot.add(faceGroup);

  // Subtle refined ears (tucked cleanly under side hair)
  for (const side of [-1, 1] as const) {
    const earGeom = trackGeom(new THREE.SphereGeometry(0.013, 12, 10));
    earGeom.scale(0.38, 1.28, 0.68);
    const ear = new THREE.Mesh(earGeom, faceSkinMat);
    ear.position.set(side * 0.070, -0.008, -0.004);
    ear.rotation.y = side * 0.25;
    faceGroup.add(ear);
  }

  // Subtle Visual Novel nose bridge shadow & luminous nose-tip highlight conformed to face midline
  const noseMat = trackMat(createVNNoseMaterial());
  const nosePatchGeom = trackGeom(
    createHeadConformedPatch(0.11, 0.19, 0.0, -0.22, 0.0022, 8, 8),
  );
  faceGroup.add(new THREE.Mesh(nosePatchGeom, noseMat));

  // Expressive Mature Almond Eyes centered gracefully near facial midline
  // Viewer's right = character's left (+theta), Viewer's left = character's right (-theta)
  const leftEyeMat = trackMat(createAlmondEyeMaterial(irisTex, 1));
  const rightEyeMat = trackMat(createAlmondEyeMaterial(irisTex, -1));

  const leftEyeGeom = trackGeom(
    createHeadConformedPatch(0.58, 0.305, 0.415, -0.025, 0.0024, 16, 12),
  );
  const rightEyeGeom = trackGeom(
    createHeadConformedPatch(0.58, 0.305, -0.415, -0.025, 0.0024, 16, 12),
  );

  const leftEyeMesh = new THREE.Mesh(leftEyeGeom, leftEyeMat);
  const rightEyeMesh = new THREE.Mesh(rightEyeGeom, rightEyeMat);
  faceGroup.add(leftEyeMesh, rightEyeMesh);

  // Thin graceful dark-violet eyebrows gently arching above the almond eyes
  const browMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: '#211B38',
      side: THREE.DoubleSide,
    }),
  );
  const browPivots: { left: THREE.Group; right: THREE.Group } = {
    left: new THREE.Group(),
    right: new THREE.Group(),
  };

  let baseBrowY = 0.018;
  for (const side of [-1, 1] as const) {
    const browPivot = side === 1 ? browPivots.left : browPivots.right;
    const centerPoint = deformHeadUnitPoint(
      Math.sin(side * 0.41) * Math.cos(0.19),
      Math.sin(0.19),
      Math.cos(side * 0.41) * Math.cos(0.19),
    );
    baseBrowY = centerPoint.y;
    browPivot.position.copy(centerPoint).add(new THREE.Vector3(0, 0, 0.0036));
    browPivot.rotation.y = side * 0.34;
    faceGroup.add(browPivot);

    const browCurve = new THREE.QuadraticBezierCurve3(
      new THREE.Vector3(-side * 0.019, -0.0018, 0.001),
      new THREE.Vector3(0, 0.0035, 0.002),
      new THREE.Vector3(side * 0.020, -0.0030, -0.003),
    );
    const browGeom = trackGeom(new THREE.TubeGeometry(browCurve, 12, 0.0011, 6, false));
    const browMesh = new THREE.Mesh(browGeom, browMat);
    browPivot.add(browMesh);
  }

  // Expressive VN Mouth positioned naturally beneath nose
  const mouthMat = trackMat(createVNMouthMaterial());
  const mouthGeom = trackGeom(
    createHeadConformedPatch(0.32, 0.17, 0.0, -0.44, 0.0026, 14, 10),
  );
  const mouthMesh = new THREE.Mesh(mouthGeom, mouthMat);
  faceGroup.add(mouthMesh);

  // Soft Cheek Blush Decals (subtle warm resting tint + intensifies on hotkey 3 Soft Blush / 1 Gentle Smile)
  const blushMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: blushTex,
      transparent: true,
      opacity: 0.30,
      depthWrite: false,
    }),
  );
  const leftBlushGeom = trackGeom(
    createHeadConformedPatch(0.42, 0.25, 0.56, -0.22, 0.0016, 10, 8),
  );
  const rightBlushGeom = trackGeom(
    createHeadConformedPatch(0.42, 0.25, -0.56, -0.22, 0.0016, 10, 8),
  );
  faceGroup.add(
    new THREE.Mesh(leftBlushGeom, blushMat),
    new THREE.Mesh(rightBlushGeom, blushMat),
  );

  // =========================================================================
  // 4. LONG STRAIGHT FLOWING BLACK-VIOLET HAIR + SPRING-PENDULUM PHYSICS
  // =========================================================================
  const hairRoot = new THREE.Group();
  hairRoot.position.set(0, 0.068, 0);
  headPivot.add(hairRoot);

  const springStrands: SpringStrand[] = [];

  // Smooth crown hair cap curving down naturally into temples & back of skull
  const capGeom = trackGeom(new THREE.SphereGeometry(1, 44, 28, 0, Math.PI * 2, 0, Math.PI));
  const capPos = capGeom.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < capPos.count; i++) {
    const ux = capPos.getX(i);
    const uy = capPos.getY(i);
    const uz = capPos.getZ(i);

    const phiRaw = Math.acos(clamp(uy, -1, 1));
    const theta = Math.atan2(ux, uz);
    const sideBackFactor = clamp((Math.abs(theta) - 0.35) / 1.15, 0, 1);
    const smoothSideBack = sideBackFactor * sideBackFactor * (3 - 2 * sideBackFactor);

    const maxPhi = THREE.MathUtils.lerp(Math.PI * 0.36, Math.PI * 0.74, smoothSideBack);
    const phi = (phiRaw / Math.PI) * maxPhi;

    const nx = Math.sin(phi) * Math.sin(theta);
    const ny = Math.cos(phi);
    const nz = Math.sin(phi) * Math.cos(theta);

    const p = deformHeadUnitPoint(nx, ny, nz);
    const expand = nz < 0 ? 1.10 : 1.065;
    p.multiplyScalar(expand);
    p.y += 0.006;
    p.z -= 0.004;
    capPos.setXYZ(i, p.x, p.y, p.z);
  }
  capGeom.computeVertexNormals();
  const hairCap = new THREE.Mesh(capGeom, hairMat);
  hairRoot.add(hairCap);
  hairRoot.add(new THREE.Mesh(capGeom, hairOutlineMat));

  // 15 Layered Crown-Rooted Curved Wispy Straight Bangs:
  // Roots tuck seamlessly inside the dome crown (zero boxy forehead step!) and overlap
  // smoothly across the forehead with natural delicate wisps right over the brows.
  const curvedBangSpecs = [
    // Inner base layer (full silky forehead coverage with subtle natural micro-partings)
    { theta: -0.78, phiEnd: 1.56, wTop: 0.026, wMid: 0.024, lift: 0.011, sweep: -0.06 },
    { theta: -0.60, phiEnd: 1.46, wTop: 0.025, wMid: 0.023, lift: 0.011, sweep: -0.03 },
    { theta: -0.44, phiEnd: 1.41, wTop: 0.023, wMid: 0.020, lift: 0.011, sweep: -0.02 },
    { theta: -0.28, phiEnd: 1.38, wTop: 0.022, wMid: 0.018, lift: 0.011, sweep: -0.01 },
    { theta: -0.14, phiEnd: 1.40, wTop: 0.021, wMid: 0.017, lift: 0.011, sweep: 0.0 },
    { theta: 0.00, phiEnd: 1.44, wTop: 0.022, wMid: 0.017, lift: 0.011, sweep: 0.01 },
    { theta: 0.14, phiEnd: 1.39, wTop: 0.021, wMid: 0.017, lift: 0.011, sweep: 0.01 },
    { theta: 0.28, phiEnd: 1.38, wTop: 0.022, wMid: 0.018, lift: 0.011, sweep: 0.02 },
    { theta: 0.44, phiEnd: 1.41, wTop: 0.023, wMid: 0.020, lift: 0.011, sweep: 0.02 },
    { theta: 0.60, phiEnd: 1.46, wTop: 0.025, wMid: 0.023, lift: 0.011, sweep: 0.03 },
    { theta: 0.78, phiEnd: 1.56, wTop: 0.026, wMid: 0.024, lift: 0.011, sweep: 0.06 },
    // Delicate upper wispy accent strands adding anime depth & soft parting over eyes
    { theta: -0.50, phiEnd: 1.45, wTop: 0.016, wMid: 0.013, lift: 0.014, sweep: -0.02 },
    { theta: -0.20, phiEnd: 1.43, wTop: 0.014, wMid: 0.011, lift: 0.014, sweep: -0.01 },
    { theta: 0.20, phiEnd: 1.43, wTop: 0.014, wMid: 0.011, lift: 0.014, sweep: 0.01 },
    { theta: 0.50, phiEnd: 1.45, wTop: 0.016, wMid: 0.013, lift: 0.014, sweep: 0.02 },
  ];

  const bangSwayPivot = new THREE.Group();
  hairRoot.add(bangSwayPivot);

  for (const b of curvedBangSpecs) {
    const geom = trackGeom(
      createForeheadBangGeometry(
        b.theta,
        0.18, // tucked smoothly into the crown under the headband
        b.phiEnd,
        b.wTop,
        b.wMid,
        0.0055,
        b.lift,
        b.sweep,
        14,
      ),
    );
    bangSwayPivot.add(new THREE.Mesh(geom, hairMat));
  }

  springStrands.push({
    pivot: bangSwayPivot,
    restRotX: 0,
    restRotY: 0,
    restRotZ: 0,
    angleX: 0,
    angleZ: 0,
    velX: 0,
    velZ: 0,
    stiffness: 52,
    damping: 9.5,
    weight: 0.14,
    phase: 0.6,
  });

  // Face-framing long side cheek locks (roots tucked seamlessly inside the crown)
  for (const side of [-1, 1] as const) {
    const layers = [
      { yOff: 0.064, xOff: 0.063, zOff: 0.026, len: 0.34, wTop: 0.025, wBot: 0.012, rotY: side * 0.88, rotZ: side * 0.03 },
      { yOff: 0.062, xOff: 0.068, zOff: 0.004, len: 0.45, wTop: 0.034, wBot: 0.019, rotY: side * 1.24, rotZ: side * 0.05 },
      { yOff: 0.059, xOff: 0.070, zOff: -0.020, len: 0.55, wTop: 0.040, wBot: 0.025, rotY: side * 1.56, rotZ: side * 0.07 },
    ];
    layers.forEach((l, idx) => {
      const pivot = new THREE.Group();
      pivot.position.set(side * l.xOff, l.yOff, l.zOff);
      pivot.rotation.set(0.04, l.rotY, l.rotZ);
      hairRoot.add(pivot);

      const geom = trackGeom(
        createHairRibbonGeometry(
          l.len,
          l.wTop,
          l.wBot,
          0.008,
          0.016,
          side * 0.020,
          16,
        ),
      );
      pivot.add(new THREE.Mesh(geom, hairMat));

      springStrands.push({
        pivot,
        restRotX: 0.04,
        restRotY: l.rotY,
        restRotZ: l.rotZ,
        angleX: 0,
        angleZ: 0,
        velX: 0,
        velZ: 0,
        stiffness: 24 - idx * 3,
        damping: 5.6,
        weight: 0.62 + idx * 0.14,
        phase: (side + 2) * 1.3 + idx * 0.9,
      });
    });
  }

  // Flowing long straight back hair curtain (11 overlapping silky locks past the bust/waist)
  const backLockCount = 11;
  for (let i = 0; i < backLockCount; i++) {
    const frac = i / (backLockCount - 1) - 0.5;
    const angle = Math.PI + frac * 1.82;
    const pivot = new THREE.Group();
    pivot.position.set(
      Math.sin(angle) * 0.076,
      0.068 - Math.abs(frac) * 0.010,
      Math.cos(angle) * 0.078 - 0.006,
    );
    const restRotX = 0.11 + (1 - Math.abs(frac) * 2) * 0.04;
    const restRotY = angle;
    const restRotZ = -frac * 0.2;
    pivot.rotation.set(restRotX, restRotY, restRotZ);
    hairRoot.add(pivot);

    const len = 0.60 - Math.abs(frac) * 0.08 + (i % 2 === 0 ? 0.03 : 0);
    const geom = trackGeom(
      createHairRibbonGeometry(
        len,
        0.056,
        0.038,
        0.012,
        0.040,
        frac * 0.058,
        18,
      ),
    );
    pivot.add(new THREE.Mesh(geom, hairMat));

    springStrands.push({
      pivot,
      restRotX,
      restRotY,
      restRotZ,
      angleX: 0,
      angleZ: 0,
      velX: 0,
      velZ: 0,
      stiffness: 18 + (i % 3) * 2.5,
      damping: 4.8,
      weight: 0.95,
      phase: i * 0.55,
    });
  }

  // =========================================================================
  // 5. THIN WHITE LACE HEADBAND & ORGANIC DRAPED RIGHT-SIDE (+X) TULLE CLUSTER
  // =========================================================================
  const headbandGeom = trackGeom(
    new THREE.TorusGeometry(0.081, 0.0072, 10, 48, Math.PI * 1.12),
  );
  headbandGeom.rotateZ(-Math.PI * 0.06);
  headbandGeom.scale(0.95, 1.18, 1.0);
  const headbandMesh = new THREE.Mesh(headbandGeom, laceMat);
  headbandMesh.position.set(0, 0.015, 0.012);
  headbandMesh.rotation.x = -0.32;
  hairRoot.add(headbandMesh);

  // Soft, organically draped translucent white tulle rosette & lace cascade hugging
  // the viewer's-right (+X / character's left) headband curve with periwinkle fold shading
  const tulleClusterPivot = new THREE.Group();
  tulleClusterPivot.position.set(0.072, 0.062, 0.000);
  tulleClusterPivot.rotation.set(-0.04, 0.22, -1.06);
  hairRoot.add(tulleClusterPivot);

  // Sculpted cupped organza/tulle rosette petals draping softly along the headband curve
  const tulleRingSpecs = [
    { count: 6, radius: 0.008, pW: 0.026, pL: 0.036, tiltX: -0.35, useLace: true },
    { count: 8, radius: 0.016, pW: 0.032, pL: 0.048, tiltX: -0.15, useLace: false },
    { count: 7, radius: 0.022, pW: 0.036, pL: 0.056, tiltX: 0.08, useLace: false },
  ];

  for (let ringIdx = 0; ringIdx < tulleRingSpecs.length; ringIdx++) {
    const ring = tulleRingSpecs[ringIdx];
    for (let i = 0; i < ring.count; i++) {
      const frac = i / Math.max(1, ring.count - 1);
      // Drape softly in a 175° organic bow/rosette arc along the right temple & crown
      const arcAngle = (frac - 0.45) * Math.PI * 1.15;
      const petalGeom = trackGeom(new THREE.PlaneGeometry(ring.pW, ring.pL, 8, 8));
      const pPos = petalGeom.attributes.position as THREE.BufferAttribute;

      for (let v = 0; v < pPos.count; v++) {
        const px = pPos.getX(v);
        const py = pPos.getY(v) + ring.pL * 0.5; // anchored at rosette center
        const t = clamp(py / ring.pL, 0, 1); // 0..1 strictly non-negative for Math.pow
        const uNorm = px / (ring.pW * 0.5); // -1..1

        // Rounded organic tulle petal silhouette (softly billowing & softly scalloped edge)
        const roundEdge = Math.sin(Math.pow(t, 0.65) * Math.PI);
        const spreadX = px * (0.45 + roundEdge * 0.95);
        const cupCurveZ =
          Math.sin(t * Math.PI) * 0.014 +
          (1 - uNorm * uNorm) * 0.008 * t +
          Math.sin(uNorm * Math.PI * 2.5 + ringIdx) * 0.006 * t;
        // Gentle downward drape toward the outer tip
        const drapeY = py - t * t * 0.008;

        pPos.setXYZ(v, spreadX, drapeY, cupCurveZ);
      }
      petalGeom.computeVertexNormals();

      const petalMesh = new THREE.Mesh(
        petalGeom,
        ring.useLace || (ringIdx === 2 && i % 3 === 0) ? laceMat : tulleMat,
      );
      petalMesh.position.set(
        Math.sin(arcAngle) * ring.radius * 0.6,
        Math.cos(arcAngle) * ring.radius * 0.5,
        -ringIdx * 0.004,
      );
      petalMesh.rotation.z = -arcAngle;
      petalMesh.rotation.x = ring.tiltX + Math.sin(arcAngle) * 0.14;
      petalMesh.rotation.y = (frac - 0.5) * 0.35;
      tulleClusterPivot.add(petalMesh);
    }
  }

  // Delicate trailing translucent tulle ribbons angled cleanly OUTWARD (+X) & downward
  // outside the hair silhouette so they never clip behind her jawline
  for (let r = 0; r < 2; r++) {
    const ribbonPivot = new THREE.Group();
    ribbonPivot.position.set(0.088 + r * 0.010, 0.044 - r * 0.008, -0.014 - r * 0.010);
    const restRotX = 0.08;
    const restRotY = 0.25 + r * 0.15;
    const restRotZ = 0.14 + r * 0.08; // gently sweeps outward to viewer's right (+X)
    ribbonPivot.rotation.set(restRotX, restRotY, restRotZ);
    hairRoot.add(ribbonPivot);

    const ribbonGeom = trackGeom(
      createHairRibbonGeometry(
        0.13 + r * 0.035,
        0.020,
        0.032,
        0.003,
        -0.014,
        0.024 + r * 0.01,
        12,
      ),
    );
    ribbonPivot.add(new THREE.Mesh(ribbonGeom, tulleMat));

    springStrands.push({
      pivot: ribbonPivot,
      restRotX,
      restRotY,
      restRotZ,
      angleX: 0,
      angleZ: 0,
      velX: 0,
      velZ: 0,
      stiffness: 18,
      damping: 4.5,
      weight: 0.85,
      phase: 3.1 + r * 1.4,
    });
  }

  springStrands.push({
    pivot: tulleClusterPivot,
    restRotX: -0.04,
    restRotY: 0.22,
    restRotZ: -1.06,
    angleX: 0,
    angleZ: 0,
    velX: 0,
    velZ: 0,
    stiffness: 36,
    damping: 7.0,
    weight: 0.24,
    phase: 1.9,
  });

  // =========================================================================
  // RUNTIME ANIMATION STATE
  // =========================================================================
  let smoothedExpr: VrmExpressionWeights = createNeutralExpressionWeights();
  let prevHeadYaw = 0;
  let prevHeadPitch = 0;
  let prevHeadRoll = 0;
  const scratchRimColor = new THREE.Color('#7A8CFF');

  return {
    root,
    kind: 'placeholder',
    name: 'Nocturne VN Heroine (Built-in)',
    vrmVersion: 'stylized',
    blendshapeCount: 17,

    update(
      deltaSec: number,
      frame: TrackingFrame,
      emotion: EmotionPresetId,
      options: AvatarUpdateOptions,
    ): void {
      const dt = Math.min(0.05, Math.max(0.0001, deltaSec));

      // 1. Merge tracked expressions with active hotkey preset & damp smoothly
      const targetExpr = mergeExpressionWithEmotion(frame.expressions, emotion, 1);
      smoothedExpr = dampExpressionWeights(smoothedExpr, targetExpr, dt, 15);

      // 2. Idle breathing + exact 30% neck / 70% head split
      const breath = computeIdleBreathing(options.elapsedSec);
      const split = distributeHeadNeckRotation(frame.headRotation, 0.3);

      spinePivot.rotation.set(breath.spinePitch, breath.spineYaw, 0, 'YXZ');
      chestPivot.rotation.set(breath.chestPitch, 0, 0, 'YXZ');
      chestPivot.position.y = 0.14 + breath.shoulderLift;

      neckPivot.rotation.set(
        split.neck.pitch,
        split.neck.yaw,
        split.neck.roll,
        'YXZ',
      );
      headPivot.rotation.set(
        split.head.pitch + breath.headPitch,
        split.head.yaw,
        split.head.roll + breath.headRoll,
        'YXZ',
      );

      // 3. Drive Almond Eye Shaders (blink, gaze, gentleSmile / melancholic / surprised)
      const gazeX = smoothedExpr.lookLeft - smoothedExpr.lookRight;
      const gazeY = smoothedExpr.lookUp - smoothedExpr.lookDown;

      leftEyeMat.uniforms.uGaze.value.set(gazeX, gazeY);
      leftEyeMat.uniforms.uBlink.value = smoothedExpr.blinkLeft;
      leftEyeMat.uniforms.uHappy.value = smoothedExpr.happy;
      leftEyeMat.uniforms.uSad.value = smoothedExpr.sad;
      leftEyeMat.uniforms.uSurprised.value = smoothedExpr.surprised;

      rightEyeMat.uniforms.uGaze.value.set(gazeX, gazeY);
      rightEyeMat.uniforms.uBlink.value = smoothedExpr.blinkRight;
      rightEyeMat.uniforms.uHappy.value = smoothedExpr.happy;
      rightEyeMat.uniforms.uSad.value = smoothedExpr.sad;
      rightEyeMat.uniforms.uSurprised.value = smoothedExpr.surprised;

      // 4. Drive Delicate Eyebrows (subtle melancholic inner lift, surprised raise, calm smile)
      const browLift =
        smoothedExpr.surprised * 0.0075 -
        smoothedExpr.angry * 0.004 +
        smoothedExpr.happy * 0.0018;
      const browTilt =
        smoothedExpr.sad * 0.24 -
        smoothedExpr.angry * 0.22 -
        smoothedExpr.happy * 0.06;

      browPivots.left.position.y = baseBrowY + browLift;
      browPivots.right.position.y = baseBrowY + browLift;
      browPivots.left.rotation.z = -browTilt;
      browPivots.right.rotation.z = browTilt;

      // 5. Drive Vowel-Responsive VN Mouth
      const vowelOpen = clamp(
        smoothedExpr.aa * 1.0 +
          smoothedExpr.oh * 0.72 +
          smoothedExpr.ih * 0.45 +
          smoothedExpr.ee * 0.35 +
          smoothedExpr.ou * 0.42,
        0,
        1,
      );
      const vowelRound = clamp(
        smoothedExpr.ou * 0.95 + smoothedExpr.oh * 0.55 - smoothedExpr.ee * 0.45,
        0,
        1,
      );
      const vowelWidth = clamp(
        0.5 + smoothedExpr.ee * 0.45 + smoothedExpr.ih * 0.25 + smoothedExpr.happy * 0.25 - vowelRound * 0.4,
        0.15,
        1,
      );
      const smileCurve = clamp(
        smoothedExpr.happy * 0.85 + smoothedExpr.relaxed * 0.25 - smoothedExpr.sad * 0.55,
        -0.65,
        1,
      );

      mouthMat.uniforms.uOpen.value = vowelOpen;
      mouthMat.uniforms.uWidth.value = vowelWidth;
      mouthMat.uniforms.uRound.value = vowelRound;
      mouthMat.uniforms.uSmile.value = smileCurve;

      // 6. Drive Soft Cheek Blush (delicate resting warmth -> soft blush glow)
      blushMat.opacity = clamp(
        0.16 + smoothedExpr.blush * 0.48 + smoothedExpr.happy * 0.14,
        0.12,
        0.68,
      );

      // 7. Update Live Rim Light Direction & Intensity on all VN shaders
      scratchRimColor.set(options.rimLight.colorHex);
      for (const mat of vnShaderMaterials) {
        mat.uniforms.uRimIntensity.value = options.rimLight.intensity;
        mat.uniforms.uRimDir.value.copy(options.rimLight.direction);
        mat.uniforms.uRimColor.value.copy(scratchRimColor);
      }

      // 8. Damped Spring-Pendulum Hair & Tulle Physics responding to head motion + subtle breeze
      const headYawVel = (frame.headRotation.yaw - prevHeadYaw) / dt;
      const headPitchVel = (frame.headRotation.pitch - prevHeadPitch) / dt;
      const headRollVel = (frame.headRotation.roll - prevHeadRoll) / dt;
      prevHeadYaw = frame.headRotation.yaw;
      prevHeadPitch = frame.headRotation.pitch;
      prevHeadRoll = frame.headRotation.roll;

      const t = options.elapsedSec;
      for (const strand of springStrands) {
        if (!options.springPhysicsEnabled) {
          strand.angleX *= 0.85;
          strand.angleZ *= 0.85;
          strand.velX = 0;
          strand.velZ = 0;
        } else {
          // Gravity gravity-alignment counter-tilt + inertial impulse + delicate nocturnal breeze
          const breezeZ =
            Math.sin(t * 1.35 + strand.phase) * 0.022 * strand.weight +
            Math.cos(t * 2.1 + strand.phase * 1.4) * 0.01 * strand.weight;
          const breezeX = Math.sin(t * 0.95 + strand.phase) * 0.015 * strand.weight;

          const targetX =
            -frame.headRotation.pitch * 0.42 * strand.weight + breezeX;
          const targetZ =
            -frame.headRotation.roll * 0.55 * strand.weight -
            frame.headRotation.yaw * 0.18 * strand.weight +
            breezeZ;

          const impulseX = clamp(-headPitchVel * 0.015 * strand.weight, -0.5, 0.5);
          const impulseZ = clamp(
            (-headRollVel * 0.025 - headYawVel * 0.018) * strand.weight,
            -0.6,
            0.6,
          );

          const accX =
            (targetX - strand.angleX) * strand.stiffness -
            strand.velX * strand.damping +
            impulseX * 12;
          const accZ =
            (targetZ - strand.angleZ) * strand.stiffness -
            strand.velZ * strand.damping +
            impulseZ * 12;

          strand.velX += accX * dt;
          strand.velZ += accZ * dt;
          strand.angleX = clamp(strand.angleX + strand.velX * dt, -0.35, 0.35);
          strand.angleZ = clamp(strand.angleZ + strand.velZ * dt, -0.42, 0.42);
        }

        strand.pivot.rotation.set(
          strand.restRotX + strand.angleX,
          strand.restRotY,
          strand.restRotZ + strand.angleZ,
        );
      }
    },

    dispose(): void {
      for (const g of disposableGeometries) g.dispose();
      for (const m of disposableMaterials) m.dispose();
      for (const t of disposableTextures) t.dispose();
      root.clear();
    },
  };
}

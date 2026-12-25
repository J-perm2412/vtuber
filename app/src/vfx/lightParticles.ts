import * as THREE from 'three';

export interface FloatingLightParticles {
  readonly object: THREE.Points;
  setVisible(visible: boolean): void;
  update(elapsedSec: number): void;
  dispose(): void;
}

/**
 * Delicate drifting nocturnal concert-hall moonlight motes (THREE.Points with soft radial glow shader).
 * Designed to evoke the ethereal floating dust particles in early-2010s Visual Novel CGs.
 */
export function createFloatingLightParticles(count = 72): FloatingLightParticles {
  const positions = new Float32Array(count * 3);
  const scales = new Float32Array(count);
  const phases = new Float32Array(count);
  const speeds = new Float32Array(count);
  const colors = new Float32Array(count * 3);

  const palette = [
    new THREE.Color('#B8D4FF'), // Pale moonlight ice-blue
    new THREE.Color('#8CA0FF'), // Blue-violet rim tint
    new THREE.Color('#7EE4F5'), // Soft cyan-aqua eye echo
    new THREE.Color('#EEF4FF'), // Crisp ivory-white sparkle
  ];

  // Deterministic LCG so particles look well-composed from frame 0
  let seed = 20101224;
  const rand = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0xffffffff;
  };

  for (let i = 0; i < count; i++) {
    // Spread gracefully around and behind the bust framing volume
    positions[i * 3] = (rand() - 0.5) * 2.2;
    positions[i * 3 + 1] = 0.65 + rand() * 1.45;
    positions[i * 3 + 2] = -1.6 + rand() * 2.1;

    scales[i] = 0.55 + rand() * 1.35;
    phases[i] = rand() * Math.PI * 2;
    speeds[i] = 0.03 + rand() * 0.055;

    const c = palette[Math.floor(rand() * palette.length)];
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aScale', new THREE.BufferAttribute(scales, 1));
  geometry.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
  geometry.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1));
  geometry.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));

  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
    },
    vertexShader: /* glsl */ `
      attribute float aScale;
      attribute float aPhase;
      attribute float aSpeed;
      attribute vec3 aColor;

      uniform float uTime;
      uniform float uPixelRatio;

      varying vec3 vColor;
      varying float vAlpha;

      void main() {
        vec3 pos = position;

        // Continuous slow upward drift wrapping cleanly inside [0.6, 2.1]
        float verticalSpan = 1.5;
        float wrappedY = mod((pos.y - 0.6) + uTime * aSpeed, verticalSpan) + 0.6;
        pos.y = wrappedY;

        // Gentle horizontal concert-hall air current
        pos.x += sin(uTime * 0.45 + aPhase) * 0.09;
        pos.z += cos(uTime * 0.35 + aPhase * 1.3) * 0.06;

        // Fade softly near top and bottom boundaries + subtle twinkle
        float edgeFade = smoothstep(0.6, 0.85, pos.y) * (1.0 - smoothstep(1.85, 2.1, pos.y));
        float twinkle = 0.55 + 0.45 * sin(uTime * 1.6 + aPhase * 2.7);
        vAlpha = edgeFade * twinkle * 0.72;
        vColor = aColor;

        vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        gl_PointSize = (18.0 * aScale * uPixelRatio) / max(0.45, -mvPosition.z);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      varying float vAlpha;

      void main() {
        vec2 centered = gl_PointCoord - vec2(0.5);
        float dist = length(centered) * 2.0;
        if (dist > 1.0) discard;

        // Soft luminous core + delicate bokeh halo
        float core = exp(-dist * dist * 6.5);
        float halo = pow(1.0 - dist, 2.2) * 0.55;
        float strength = core + halo;

        gl_FragColor = vec4(vColor * (0.95 + core * 0.65), strength * vAlpha);
      }
    `,
  });

  const points = new THREE.Points(geometry, material);
  points.name = 'FloatingLightParticles';
  points.frustumCulled = false;

  return {
    object: points,
    setVisible(visible: boolean): void {
      points.visible = visible;
    },
    update(elapsedSec: number): void {
      material.uniforms.uTime.value = elapsedSec;
    },
    dispose(): void {
      geometry.dispose();
      material.dispose();
    },
  };
}

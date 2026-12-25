import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { AudioLipSyncDriver } from '../tracking/audioLipSync';
import { DemoTrackingDriver } from '../tracking/demoDriver';
import { MediaPipeFaceTracker } from '../tracking/faceTracker';
import { OneEuroFilterMap } from '../tracking/oneEuroFilter';
import {
  createNeutralExpressionWeights,
  createZeroHeadRotation,
  type BackgroundMode,
  type EmotionPresetId,
  type OneEuroFilterParams,
  type TrackingFrame,
  type TrackingMode,
  type VrmExpressionWeights,
} from '../tracking/types';
import { createStylizedVNAvatar } from '../vrm/stylizedVNAvatar';
import { loadVrmFromBuffer, loadVrmFromFile } from '../vrm/vrmLoader';
import type { AvatarInstance, RimLightConfig } from '../vrm/types';
import {
  createFloatingLightParticles,
  type FloatingLightParticles,
} from './lightParticles';

export interface CameraPose {
  position: [number, number, number];
  target: [number, number, number];
}

export interface StudioRuntimeState {
  trackingMode: TrackingMode;
  demoTalking: boolean;
  springPhysicsEnabled: boolean;
  filterParams: OneEuroFilterParams;
  emotion: EmotionPresetId;
  backgroundMode: BackgroundMode;
  rimIntensity: number;
  rimAzimuthDeg: number;
  rimElevationDeg: number;
  bloomEnabled: boolean;
  bloomStrength: number;
  particlesEnabled: boolean;
}

export interface StudioTelemetry {
  fps: number;
  hasSignal: boolean;
  audioLevel: number;
  avatarName: string;
  avatarKind: 'vrm' | 'placeholder';
  vrmVersion: '0' | '1' | 'stylized';
  blendshapeCount: number;
}

export interface VNSceneManagerCallbacks {
  onTelemetry?: (telemetry: StudioTelemetry) => void;
  onStatusMessage?: (status: {
    level: 'info' | 'warning' | 'error';
    text: string;
  } | null) => void;
}

/**
 * Creates a full-screen-depth Midnight Piano concert-hall gradient backdrop rendered inside
 * the 3D scene (only visible in 'piano' mode) so Bloom interacts naturally with moonlight glow
 * while keeping 'transparent' mode 100% alpha-clean for OBS Browser Source.
 */
function createMidnightPianoBackdrop(): {
  mesh: THREE.Mesh;
  dispose: () => void;
} {
  const geom = new THREE.PlaneGeometry(2, 2);
  const mat = new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.9999, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying vec2 vUv;

      void main() {
        // Deep concert-hall midnight lacquer gradient (indigo -> slate-midnight -> abyssal obsidian)
        vec3 topLeft = vec3(0.068, 0.090, 0.195);
        vec3 midTone = vec3(0.030, 0.042, 0.098);
        vec3 bottomRight = vec3(0.012, 0.016, 0.038);

        float diag = clamp((1.0 - vUv.x) * 0.45 + vUv.y * 0.55, 0.0, 1.0);
        vec3 col = mix(bottomRight, midTone, smoothstep(0.0, 0.62, diag));
        col = mix(col, topLeft, smoothstep(0.45, 1.0, diag));

        // Soft upper-left moonlight aura echoing the WHITE ALBUM 2 piano window light
        float moonDist = length((vUv - vec2(0.14, 0.90)) * vec2(1.15, 0.95));
        float moonGlow = exp(-moonDist * moonDist * 4.2);
        col += vec3(0.24, 0.34, 0.62) * moonGlow * 0.42;

        // Delicate diagonal concert-hall light beam sheen
        float beamCoord = (vUv.x * 0.75 + (1.0 - vUv.y) * 0.65);
        float beam1 = exp(-pow((beamCoord - 0.36) * 8.5, 2.0)) * 0.075;
        float beam2 = exp(-pow((beamCoord - 0.52) * 14.0, 2.0)) * 0.035;
        float shimmer = 0.92 + 0.08 * sin(uTime * 0.35);
        col += vec3(0.38, 0.48, 0.84) * (beam1 + beam2) * shimmer;

        // Subtle cool halo behind the heroine silhouette for atmospheric separation
        float centerAura = exp(-pow(length((vUv - vec2(0.5, 0.52)) * vec2(1.4, 1.0)), 2.0) * 3.4);
        col += vec3(0.10, 0.14, 0.30) * centerAura * 0.38;

        // Fine edge vignette
        float vig = smoothstep(1.32, 0.35, length((vUv - 0.5) * vec2(1.3, 1.1)));
        col *= mix(0.62, 1.0, vig);

        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });

  const mesh = new THREE.Mesh(geom, mat);
  mesh.name = 'MidnightPianoBackdrop';
  mesh.frustumCulled = false;
  mesh.renderOrder = -1000;

  return {
    mesh,
    dispose: () => {
      geom.dispose();
      mat.dispose();
    },
  };
}

function sphericalDegToDirection(
  azimuthDeg: number,
  elevationDeg: number,
  out: THREE.Vector3,
): THREE.Vector3 {
  const az = THREE.MathUtils.degToRad(azimuthDeg);
  const el = THREE.MathUtils.degToRad(elevationDeg);
  const cosEl = Math.cos(el);
  return out
    .set(Math.sin(az) * cosEl, Math.sin(el), Math.cos(az) * cosEl)
    .normalize();
}

export class VNSceneManager {
  private readonly container: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly controls: OrbitControls;
  private readonly composer: EffectComposer;
  private readonly bloomPass: UnrealBloomPass;
  private readonly rimLight: THREE.DirectionalLight;
  private readonly pianoBackdrop: { mesh: THREE.Mesh; dispose: () => void };
  private readonly particles: FloatingLightParticles;

  private readonly demoDriver: DemoTrackingDriver;
  private readonly faceTracker: MediaPipeFaceTracker;
  private readonly audioLipSync: AudioLipSyncDriver;
  private readonly headFilter: OneEuroFilterMap<'pitch' | 'yaw' | 'roll'>;
  private readonly exprFilter: OneEuroFilterMap<keyof VrmExpressionWeights>;
  private readonly callbacks: VNSceneManagerCallbacks;

  private avatar: AvatarInstance;
  private state: StudioRuntimeState;
  private readonly rimDirection = new THREE.Vector3();
  private readonly chromaColor = new THREE.Color('#00FF00');

  private rafId: number | null = null;
  private startPerfMs = performance.now();
  private lastPerfMs = performance.now();
  private fpsFrames = 0;
  private fpsLastReportMs = performance.now();
  private currentFps = 60;
  private resizeObserver: ResizeObserver;
  private disposed = false;

  constructor(
    container: HTMLElement,
    initialState: StudioRuntimeState,
    initialCamera: CameraPose,
    callbacks: VNSceneManagerCallbacks = {},
  ) {
    this.container = container;
    this.state = {
      ...initialState,
      filterParams: { ...initialState.filterParams },
    };
    this.callbacks = callbacks;

    // 1. Renderer with alpha transparency support for OBS Browser Source
    this.renderer = new THREE.WebGLRenderer({
      alpha: true,
      antialias: true,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.04;
    this.renderer.setClearColor(0x000000, 0);

    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    this.renderer.setSize(width, height);
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    container.appendChild(this.renderer.domElement);

    // 2. Scene & Telephoto Portrait Camera (32° FOV preserves mature VN face proportions)
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(32, width / height, 0.05, 40);
    this.camera.position.set(...initialCamera.position);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.minDistance = 0.45;
    this.controls.maxDistance = 3.8;
    this.controls.maxPolarAngle = Math.PI * 0.62;
    this.controls.minPolarAngle = Math.PI * 0.25;
    this.controls.target.set(...initialCamera.target);
    this.controls.update();

    // 3. Soft Visual Novel Studio Lighting (no harsh dark nose/eye-socket shadows)
    const ambient = new THREE.AmbientLight('#EAEFFF', 0.62);
    const hemi = new THREE.HemisphereLight('#DCE6FF', '#282644', 0.65);
    const keyLight = new THREE.DirectionalLight('#FFF9F5', 1.12);
    keyLight.position.set(1.1, 2.25, 2.55);

    this.rimLight = new THREE.DirectionalLight('#7A8CFF', initialState.rimIntensity * 1.4);
    this.updateRimLightVectors();

    this.scene.add(ambient, hemi, keyLight, this.rimLight);

    // 4. Midnight Piano Gradient Backdrop & Drifting Moonlight Motes
    this.pianoBackdrop = createMidnightPianoBackdrop();
    this.scene.add(this.pianoBackdrop.mesh);

    this.particles = createFloatingLightParticles(76);
    this.particles.setVisible(initialState.particlesEnabled);
    this.scene.add(this.particles.object);

    // 5. Post-Processing Bloom Pipeline (used cleanly in Midnight Piano mode)
    this.composer = new EffectComposer(this.renderer);
    const renderPass = new RenderPass(this.scene, this.camera);
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(width, height),
      initialState.bloomStrength,
      0.45,
      0.96,
    );
    const outputPass = new OutputPass();
    this.composer.addPass(renderPass);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(outputPass);

    // 6. Default Mature VN Stylized Bust Avatar
    this.avatar = createStylizedVNAvatar();
    this.scene.add(this.avatar.root);

    // 7. Tracking Drivers & One-Euro Filter Channels
    this.demoDriver = new DemoTrackingDriver({
      talkingEnabled: initialState.demoTalking,
    });
    this.headFilter = new OneEuroFilterMap<'pitch' | 'yaw' | 'roll'>(
      initialState.filterParams,
    );
    this.exprFilter = new OneEuroFilterMap<keyof VrmExpressionWeights>({
      minCutoff: Math.max(1.8, initialState.filterParams.minCutoff * 1.6),
      beta: initialState.filterParams.beta * 1.4,
      dCutoff: initialState.filterParams.dCutoff,
    });

    this.faceTracker = new MediaPipeFaceTracker({
      onStatusChange: (status, message) => {
        if (status === 'error' && message) {
          this.callbacks.onStatusMessage?.({ level: 'warning', text: message });
        } else if (status === 'initializing' && message) {
          this.callbacks.onStatusMessage?.({ level: 'info', text: message });
        } else if (status === 'running') {
          this.callbacks.onStatusMessage?.(null);
        }
      },
    });

    this.audioLipSync = new AudioLipSyncDriver({
      onStatusChange: (status, message) => {
        if (status === 'error' && message) {
          this.callbacks.onStatusMessage?.({ level: 'warning', text: message });
        } else if (status === 'initializing' && message) {
          this.callbacks.onStatusMessage?.({ level: 'info', text: message });
        } else if (status === 'running') {
          this.callbacks.onStatusMessage?.(null);
        }
      },
    });

    this.applyBackgroundMode(initialState.backgroundMode);

    // 8. Responsive container observer
    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);

    // Kick off tracking mode if non-demo requested via URL params
    if (initialState.trackingMode !== 'demo') {
      void this.setTrackingMode(initialState.trackingMode);
    }

    this.emitTelemetry(true);
    this.startLoop();
  }

  private updateRimLightVectors(): void {
    sphericalDegToDirection(
      this.state.rimAzimuthDeg,
      this.state.rimElevationDeg,
      this.rimDirection,
    );
    this.rimLight.position.copy(this.rimDirection).multiplyScalar(3.2);
    this.rimLight.position.y += 1.35;
    this.rimLight.intensity = this.state.rimIntensity * 1.45;
  }

  private applyBackgroundMode(mode: BackgroundMode): void {
    if (mode === 'transparent') {
      this.pianoBackdrop.mesh.visible = false;
      this.scene.background = null;
      this.renderer.setClearColor(0x000000, 0);
    } else if (mode === 'chroma') {
      this.pianoBackdrop.mesh.visible = false;
      this.scene.background = this.chromaColor;
      this.renderer.setClearColor(0x00ff00, 1);
    } else {
      this.pianoBackdrop.mesh.visible = true;
      this.scene.background = null;
      this.renderer.setClearColor(0x070a15, 1);
    }
  }

  private handleResize(): void {
    if (this.disposed) return;
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
    this.composer.setSize(width, height);
    this.bloomPass.resolution.set(width, height);
  }

  updateState(partial: Partial<StudioRuntimeState>): void {
    const prevMode = this.state.trackingMode;
    this.state = {
      ...this.state,
      ...partial,
      filterParams: partial.filterParams
        ? { ...partial.filterParams }
        : this.state.filterParams,
    };

    if (partial.demoTalking !== undefined) {
      this.demoDriver.setTalkingEnabled(partial.demoTalking);
    }

    if (partial.filterParams) {
      this.headFilter.setParams(partial.filterParams);
      this.exprFilter.setParams({
        minCutoff: Math.max(1.8, partial.filterParams.minCutoff * 1.6),
        beta: partial.filterParams.beta * 1.4,
        dCutoff: partial.filterParams.dCutoff,
      });
    }

    if (
      partial.rimIntensity !== undefined ||
      partial.rimAzimuthDeg !== undefined ||
      partial.rimElevationDeg !== undefined
    ) {
      this.updateRimLightVectors();
    }

    if (partial.bloomStrength !== undefined) {
      this.bloomPass.strength = partial.bloomStrength;
    }

    if (partial.particlesEnabled !== undefined) {
      this.particles.setVisible(partial.particlesEnabled);
    }

    if (partial.backgroundMode !== undefined) {
      this.applyBackgroundMode(partial.backgroundMode);
    }

    if (partial.trackingMode !== undefined && partial.trackingMode !== prevMode) {
      void this.setTrackingMode(partial.trackingMode);
    }
  }

  async setTrackingMode(mode: TrackingMode): Promise<boolean> {
    this.state.trackingMode = mode;
    this.headFilter.reset();
    this.exprFilter.reset();

    if (mode !== 'webcam') {
      this.faceTracker.stop();
    }
    if (mode !== 'audio') {
      this.audioLipSync.stop();
    }

    if (mode === 'demo') {
      this.callbacks.onStatusMessage?.(null);
      return true;
    }

    if (mode === 'webcam') {
      return this.faceTracker.start();
    }

    return this.audioLipSync.start();
  }

  async loadVrmFile(file: File): Promise<void> {
    this.callbacks.onStatusMessage?.({
      level: 'info',
      text: `Loading ${file.name}...`,
    });
    try {
      const nextAvatar = await loadVrmFromFile(file);
      this.replaceAvatar(nextAvatar);
      this.callbacks.onStatusMessage?.(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.callbacks.onStatusMessage?.({
        level: 'error',
        text: `Failed to load VRM: ${msg}`,
      });
    }
  }

  async loadVrmBuffer(buffer: ArrayBuffer, fileName: string): Promise<void> {
    try {
      const nextAvatar = await loadVrmFromBuffer(buffer, fileName);
      this.replaceAvatar(nextAvatar);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.callbacks.onStatusMessage?.({
        level: 'warning',
        text: `Auto-load skipped for ${fileName}: ${msg}`,
      });
    }
  }

  useBuiltInVNAvatar(): void {
    const nextAvatar = createStylizedVNAvatar();
    this.replaceAvatar(nextAvatar);
    this.callbacks.onStatusMessage?.(null);
  }

  private replaceAvatar(next: AvatarInstance): void {
    this.scene.remove(this.avatar.root);
    this.avatar.dispose();
    this.avatar = next;
    this.scene.add(this.avatar.root);
    this.emitTelemetry(true);
  }

  applyCameraPose(pose: CameraPose): void {
    this.camera.position.set(...pose.position);
    this.controls.target.set(...pose.target);
    this.controls.update();
  }

  getCameraPose(): CameraPose {
    return {
      position: [
        Number(this.camera.position.x.toFixed(3)),
        Number(this.camera.position.y.toFixed(3)),
        Number(this.camera.position.z.toFixed(3)),
      ],
      target: [
        Number(this.controls.target.x.toFixed(3)),
        Number(this.controls.target.y.toFixed(3)),
        Number(this.controls.target.z.toFixed(3)),
      ],
    };
  }

  private emitTelemetry(hasSignal: boolean): void {
    this.callbacks.onTelemetry?.({
      fps: this.currentFps,
      hasSignal,
      audioLevel:
        this.state.trackingMode === 'audio'
          ? this.audioLipSync.getAudioLevel()
          : 0,
      avatarName: this.avatar.name,
      avatarKind: this.avatar.kind,
      vrmVersion: this.avatar.vrmVersion,
      blendshapeCount: this.avatar.blendshapeCount,
    });
  }

  private sampleActiveTracking(nowMs: number, elapsedSec: number): TrackingFrame {
    let raw: TrackingFrame;
    if (this.state.trackingMode === 'webcam') {
      raw = this.faceTracker.sample(nowMs);
    } else if (this.state.trackingMode === 'audio') {
      raw = this.audioLipSync.sample(elapsedSec);
    } else {
      raw = this.demoDriver.sample(elapsedSec);
    }

    if (!raw.hasSignal && this.state.trackingMode === 'webcam') {
      // Gently return to poised neutral when no face is currently visible
      raw = {
        timestampSec: elapsedSec,
        headRotation: createZeroHeadRotation(),
        expressions: createNeutralExpressionWeights(),
        hasSignal: false,
      };
    }

    const smoothedHead = {
      pitch: this.headFilter.filter('pitch', raw.headRotation.pitch, elapsedSec),
      yaw: this.headFilter.filter('yaw', raw.headRotation.yaw, elapsedSec),
      roll: this.headFilter.filter('roll', raw.headRotation.roll, elapsedSec),
    };

    const smoothedExpr = this.exprFilter.filterRecord(
      raw.expressions,
      elapsedSec,
    );

    return {
      timestampSec: elapsedSec,
      headRotation: smoothedHead,
      expressions: smoothedExpr,
      hasSignal: raw.hasSignal,
    };
  }

  private startLoop(): void {
    const tick = (nowMs: number): void => {
      if (this.disposed) return;
      this.rafId = requestAnimationFrame(tick);

      const deltaSec = Math.min(0.05, Math.max(0.001, (nowMs - this.lastPerfMs) / 1000));
      this.lastPerfMs = nowMs;
      const elapsedSec = (nowMs - this.startPerfMs) / 1000;

      // Update backdrop & floating moonlight particles
      (
        this.pianoBackdrop.mesh.material as THREE.ShaderMaterial
      ).uniforms.uTime.value = elapsedSec;
      this.particles.update(elapsedSec);

      // Sample tracking & update active avatar (VRM or Stylized Mature VN Heroine)
      const frame = this.sampleActiveTracking(nowMs, elapsedSec);
      const rimConfig: RimLightConfig = {
        intensity: this.state.rimIntensity,
        azimuthDeg: this.state.rimAzimuthDeg,
        elevationDeg: this.state.rimElevationDeg,
        direction: this.rimDirection,
        colorHex: '#7A8CFF',
      };

      this.avatar.update(deltaSec, frame, this.state.emotion, {
        springPhysicsEnabled: this.state.springPhysicsEnabled,
        elapsedSec,
        rimLight: rimConfig,
      });

      this.controls.update();

      // Render pipeline:
      // - 'transparent' mode: direct render preserving alpha=0 for OBS Browser Source
      // - 'chroma' mode: direct render keeping exact #00FF00 green key without bloom bleed
      // - 'piano' mode: optional subtle UnrealBloomPass over midnight concert gradient
      if (this.state.backgroundMode === 'piano' && this.state.bloomEnabled) {
        this.composer.render();
      } else {
        this.renderer.render(this.scene, this.camera);
      }

      // Throttled telemetry updates (~4Hz)
      this.fpsFrames += 1;
      const sinceReport = nowMs - this.fpsLastReportMs;
      if (sinceReport >= 250) {
        this.currentFps = Math.round((this.fpsFrames * 1000) / sinceReport);
        this.fpsFrames = 0;
        this.fpsLastReportMs = nowMs;
        this.emitTelemetry(frame.hasSignal);
      }
    };

    this.rafId = requestAnimationFrame(tick);
  }

  dispose(): void {
    this.disposed = true;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.resizeObserver.disconnect();
    this.faceTracker.dispose();
    this.audioLipSync.dispose();
    this.avatar.dispose();
    this.particles.dispose();
    this.pianoBackdrop.dispose();
    this.controls.dispose();
    this.composer.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}

import {
  AlphaMask,
  Application,
  Assets,
  Container,
  FillGradient,
  Graphics,
  Mesh,
  MeshGeometry,
  Sprite,
  Texture,
  type Ticker,
} from 'pixi.js';
import { HairPhysicsSystem, type HairHeadVelocity } from './hairPhysics';
import {
  buildSharedDeformAnchors,
  computeEyeOpenFactor,
  createGridMeshBuffers,
  deformLayerMesh,
  type LayerMeshBuffers,
  type SharedDeformAnchors,
} from './meshDeformer';
import {
  buildParallaxContext,
  solveLayerTransform,
  type ParallaxRigContext,
} from './parallaxSolver';
import {
  clamp,
  clampRig25DPose,
  createDefaultRig25DPose,
  createDefaultVisualOptions,
  lerp,
  type Point2D,
  type Rig25DDebugInfo,
  type Rig25DPose,
  type Rig25DVisualOptions,
  type RigData,
  type RigLayerDef,
  type SetPoseOptions,
} from './types';

interface RuntimeLayer {
  def: RigLayerDef;
  buffers: LayerMeshBuffers;
  geometry: MeshGeometry;
  mesh: Mesh<MeshGeometry>;
  texture: Texture;
  maskEntry?: {
    sourceLayerId: string;
    positions: Float32Array;
    geometry: MeshGeometry;
    mesh: Mesh<MeshGeometry>;
    effect: AlphaMask;
  };
}

interface AmbientMote {
  sprite: Sprite;
  normX: number;
  normY: number;
  speedY: number;
  driftAmp: number;
  driftFreq: number;
  phase: number;
  baseAlpha: number;
  baseScale: number;
}

const DEG_TO_RAD = Math.PI / 180;
const MOTE_COUNT = 24;

function isEyeWhiteId(id: string): boolean {
  return id === 'eye_white_l' || id === 'eye_white_r';
}

function isIrisId(id: string): boolean {
  return id === 'iris_l' || id === 'iris_r';
}

function isViewerLeftLayer(layer: RigLayerDef, canvasWidth: number): boolean {
  return layer.bbox.x + layer.bbox.width * 0.5 < canvasWidth * 0.5;
}

/**
 * Create a tiny soft radial-glow texture on an offscreen canvas for ambient background VFX
 * (midnight piano rim aura & floating light motes — strictly environment VFX, never character parts).
 */
function createRadialGlowTexture(size: number, innerColor: string, midColor: string): Texture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const half = size * 0.5;
    const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
    grad.addColorStop(0.0, innerColor);
    grad.addColorStop(0.38, midColor);
    grad.addColorStop(1.0, 'rgba(122, 140, 255, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = Texture.from(canvas);
  tex.source.style.scaleMode = 'linear';
  return tex;
}

function resolveAssetUrl(file: string, baseDirUrl: string): string {
  if (/^(https?:|blob:|data:|\/)/i.test(file)) {
    return file;
  }
  const normalizedBase = baseDirUrl.endsWith('/') ? baseDirUrl : `${baseDirUrl}/`;
  if (typeof window !== 'undefined' && window.location?.href) {
    return new URL(file, new URL(normalizedBase, window.location.href)).href;
  }
  return `${normalizedBase}${file}`;
}

async function loadLayerTexture(url: string): Promise<{ texture: Texture; owned: boolean }> {
  try {
    const loaded = await Assets.load<Texture>({
      src: url,
      data: {
        scaleMode: 'linear',
        autoGenerateMipmaps: true,
      },
    });
    loaded.source.style.scaleMode = 'linear';
    loaded.source.style.addressMode = 'clamp-to-edge';
    return { texture: loaded, owned: false };
  } catch {
    // Fallback for blob/custom URLs not registered with PixiJS Assets parser
    const img = new Image();
    img.crossOrigin = 'anonymous';
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error(`Failed to load layer texture: ${url}`));
      img.src = url;
    });
    const tex = Texture.from(img);
    tex.source.style.scaleMode = 'linear';
    tex.source.style.addressMode = 'clamp-to-edge';
    return { texture: tex, owned: true };
  }
}

/**
 * PixiJS v8 WebGL 2.5D Avatar Stage Engine.
 *
 * Renders ONLY real sliced/inpainted artwork PNGs from rig_data.json onto deformable
 * triangulated PixiJS Mesh geometries with real AlphaMask eye clipping, XYZ parallax,
 * spring-pendulum hair physics, and clean OBS background/VFX modes.
 */
export class Rig25DStage {
  private app: Application | null = null;

  private backgroundLayer: Container | null = null;
  private bgGraphics: Graphics | null = null;
  private rimGlowSprite: Sprite | null = null;
  private particleLayer: Container | null = null;
  private characterRoot: Container | null = null;

  private glowAuraTexture: Texture | null = null;
  private moteTexture: Texture | null = null;
  private motes: AmbientMote[] = [];

  private rigData: RigData | null = null;
  private runtimeLayers: RuntimeLayer[] = [];
  private runtimeLayerById = new Map<string, RuntimeLayer>();
  private ownedTextures: Texture[] = [];
  private parallaxCtx: ParallaxRigContext | null = null;
  private deformAnchors: SharedDeformAnchors | null = null;
  private hairPhysics: HairPhysicsSystem | null = null;
  private anchorScratch = new Map<string, Point2D>();

  private currentPose: Rig25DPose = createDefaultRig25DPose();
  private targetPose: Rig25DPose = createDefaultRig25DPose();
  private prevHeadState = { yaw: 0, pitch: 0, roll: 0 };
  private visualOptions: Rig25DVisualOptions = createDefaultVisualOptions();

  private viewportWidth = 1280;
  private viewportHeight = 720;
  private breathPhase = 0;
  private ready = false;
  private destroyed = false;
  private tickerBound = false;
  private deterministicHold = false;

  private readonly onTick = (ticker: Ticker): void => {
    if (this.destroyed || !this.app) return;
    const dt = Math.min(Math.max(ticker.deltaMS / 1000, 0), 0.1);
    this.stepFrame(dt);
  };

  async init(
    container: HTMLElement,
    rigUrl = '/character/rig_data.json',
  ): Promise<void> {
    if (this.destroyed) {
      throw new Error('Cannot initialize a destroyed Rig25DStage instance.');
    }

    const rect = container.getBoundingClientRect();
    this.viewportWidth = Math.max(1, Math.round(rect.width || container.clientWidth || 1280));
    this.viewportHeight = Math.max(1, Math.round(rect.height || container.clientHeight || 720));

    const app = new Application();
    const resolution =
      typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1;

    await app.init({
      width: this.viewportWidth,
      height: this.viewportHeight,
      backgroundAlpha: 0,
      backgroundColor: 0x000000,
      antialias: true,
      resolution,
      autoDensity: true,
      preserveDrawingBuffer: true,
      preference: 'webgl',
    });

    if (this.destroyed) {
      app.destroy({ removeView: true }, { children: true });
      return;
    }

    this.app = app;
    const canvas = app.canvas;
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.display = 'block';
    container.innerHTML = '';
    container.appendChild(canvas);

    // Stage hierarchy: background -> ambient rim & particles -> deformable 2.5D character meshes
    app.stage.sortableChildren = true;

    this.backgroundLayer = new Container({ label: 'background-layer', zIndex: 0 });
    this.bgGraphics = new Graphics({ label: 'background-backdrop' });
    this.backgroundLayer.addChild(this.bgGraphics);

    this.glowAuraTexture = createRadialGlowTexture(
      192,
      'rgba(122, 140, 255, 0.55)',
      'rgba(79, 208, 232, 0.18)',
    );
    this.rimGlowSprite = new Sprite({ texture: this.glowAuraTexture, label: 'piano-rim-aura' });
    this.rimGlowSprite.anchor.set(0.5, 0.5);
    this.backgroundLayer.addChild(this.rimGlowSprite);

    this.particleLayer = new Container({ label: 'piano-particles', zIndex: 1 });
    this.initAmbientMotes();

    this.characterRoot = new Container({ label: 'character-25d-root', zIndex: 10 });
    this.characterRoot.sortableChildren = true;

    app.stage.addChild(this.backgroundLayer);
    app.stage.addChild(this.particleLayer);
    app.stage.addChild(this.characterRoot);

    this.rebuildBackground();

    if (rigUrl) {
      await this.loadRig(rigUrl);
    }

    if (this.destroyed) return;

    if (!this.tickerBound) {
      app.ticker.add(this.onTick);
      this.tickerBound = true;
    }

    this.applyCameraTransform();
    this.updateCharacterMeshes();
    app.renderer.render(app.stage);
  }

  /**
   * Load (or hot-swap) a RigData manifest and all artwork PNG layer textures.
   */
  async loadRig(rigUrlOrData: string | RigData, assetBaseUrl?: string): Promise<void> {
    if (this.destroyed) return;

    let data: RigData;
    let baseDir: string;

    if (typeof rigUrlOrData === 'string') {
      const response = await fetch(rigUrlOrData);
      if (!response.ok) {
        throw new Error(`Failed to fetch rig data (${response.status}): ${rigUrlOrData}`);
      }
      data = (await response.json()) as RigData;
      const lastSlash = rigUrlOrData.lastIndexOf('/');
      baseDir = assetBaseUrl ?? (lastSlash >= 0 ? rigUrlOrData.slice(0, lastSlash + 1) : '/');
    } else {
      data = rigUrlOrData;
      baseDir = assetBaseUrl ?? '/character/';
    }

    if (this.destroyed) return;

    // Sort layers strictly bottom-to-top by z_index
    const sortedLayers = [...data.layers].sort((a, b) => a.z_index - b.z_index);

    // Preload all PNG layer textures in parallel
    const loadedTextures = await Promise.all(
      sortedLayers.map((layer) => loadLayerTexture(resolveAssetUrl(layer.file, baseDir))),
    );

    if (this.destroyed) {
      for (const item of loadedTextures) {
        if (item.owned) item.texture.destroy(true);
      }
      return;
    }

    this.clearCharacterLayers();

    this.rigData = {
      ...data,
      layers: sortedLayers,
    };
    this.parallaxCtx = buildParallaxContext(this.rigData);
    this.deformAnchors = buildSharedDeformAnchors(this.rigData);
    this.hairPhysics = new HairPhysicsSystem(this.rigData);

    const root = this.characterRoot;
    if (!root) return;

    // 1. Construct one PixiJS v8 deformable triangulated Mesh per artwork layer
    for (let i = 0; i < sortedLayers.length; i++) {
      const def = sortedLayers[i];
      const { texture, owned } = loadedTextures[i];
      if (owned) {
        this.ownedTextures.push(texture);
      }

      const buffers = createGridMeshBuffers(def.bbox, def.mesh_grid.cols, def.mesh_grid.rows);
      const geometry = new MeshGeometry({
        positions: buffers.positions,
        uvs: buffers.uvs,
        indices: buffers.indices,
        shrinkBuffersToFit: false,
      });

      const mesh = new Mesh<MeshGeometry>({
        geometry,
        texture,
        label: def.id,
      });
      mesh.zIndex = def.z_index;
      mesh.alpha = def.default_opacity ?? 1;

      root.addChild(mesh);

      const runtimeLayer: RuntimeLayer = {
        def,
        buffers,
        geometry,
        mesh,
        texture,
      };
      this.runtimeLayers.push(runtimeLayer);
      this.runtimeLayerById.set(def.id, runtimeLayer);
    }

    // 2. Attach real PixiJS v8 AlphaMask clipping for layers with mask_by (e.g. iris_l -> eye_white_l)
    for (const entry of this.runtimeLayers) {
      const maskSourceId = entry.def.mask_by;
      if (!maskSourceId) continue;

      const sourceLayer = this.runtimeLayerById.get(maskSourceId);
      if (!sourceLayer) continue;

      const maskPositions = new Float32Array(sourceLayer.buffers.positions);
      const maskGeometry = new MeshGeometry({
        positions: maskPositions,
        uvs: new Float32Array(sourceLayer.buffers.uvs),
        indices: new Uint32Array(sourceLayer.buffers.indices),
        shrinkBuffersToFit: false,
      });

      const maskMesh = new Mesh<MeshGeometry>({
        geometry: maskGeometry,
        texture: sourceLayer.texture,
        label: `${entry.def.id}_alpha_mask`,
      });
      maskMesh.zIndex = entry.def.z_index;
      root.addChild(maskMesh);

      const alphaMask = new AlphaMask({ mask: maskMesh });
      entry.mesh.setMask({ channel: 'alpha', inverse: false });
      entry.mesh.addEffect(alphaMask);

      entry.maskEntry = {
        sourceLayerId: maskSourceId,
        positions: maskPositions,
        geometry: maskGeometry,
        mesh: maskMesh,
        effect: alphaMask,
      };
    }

    this.ready = true;
    if (this.visualOptions.physicsEnabled) {
      this.hairPhysics.settleAll(this.currentPose);
    } else {
      this.hairPhysics.resetAll();
    }

    this.applyCameraTransform();
    this.updateCharacterMeshes();
    this.app?.renderer.render(this.app.stage);
  }

  setPose(pose: Partial<Rig25DPose>, options?: SetPoseOptions): void {
    const merged = clampRig25DPose({
      ...this.targetPose,
      ...pose,
    });
    this.targetPose = merged;

    if (options?.immediate) {
      this.deterministicHold = true;
      this.currentPose = { ...merged };
      this.prevHeadState = {
        yaw: merged.yaw,
        pitch: merged.pitch,
        roll: merged.roll,
      };

      if (this.hairPhysics) {
        if (this.visualOptions.physicsEnabled) {
          this.hairPhysics.settleAll(this.currentPose);
        } else {
          this.hairPhysics.resetAll();
        }
      }

      if (this.ready && this.app) {
        this.updateCharacterMeshes();
        this.app.renderer.render(this.app.stage);
      }
    } else {
      this.deterministicHold = false;
    }
  }

  setVisualOptions(opts: Partial<Rig25DVisualOptions>): void {
    const prevBg = this.visualOptions.backgroundMode;
    const prevPhysics = this.visualOptions.physicsEnabled;

    this.visualOptions = {
      ...this.visualOptions,
      ...opts,
      rimIntensity: clamp(opts.rimIntensity ?? this.visualOptions.rimIntensity, 0, 1),
      zoom: clamp(opts.zoom ?? this.visualOptions.zoom, 0.35, 4.0),
      panX: Number.isFinite(opts.panX ?? this.visualOptions.panX)
        ? (opts.panX ?? this.visualOptions.panX)
        : 0,
      panY: Number.isFinite(opts.panY ?? this.visualOptions.panY)
        ? (opts.panY ?? this.visualOptions.panY)
        : 0,
    };

    if (!this.visualOptions.physicsEnabled && prevPhysics) {
      this.hairPhysics?.resetAll();
    } else if (this.visualOptions.physicsEnabled && !prevPhysics) {
      this.hairPhysics?.settleAll(this.currentPose);
    }

    if (prevBg !== this.visualOptions.backgroundMode || opts.rimIntensity !== undefined || opts.particlesEnabled !== undefined) {
      this.rebuildBackground();
    }

    this.applyCameraTransform();
    if (this.ready && this.app) {
      this.updateCharacterMeshes();
      this.app.renderer.render(this.app.stage);
    }
  }

  getPose(): Rig25DPose {
    return { ...this.currentPose };
  }

  getVisualOptions(): Rig25DVisualOptions {
    return { ...this.visualOptions };
  }

  getDebugInfo(): Rig25DDebugInfo {
    return {
      ready: this.ready,
      layerCount: this.runtimeLayers.length,
      canvasWidth: this.rigData?.canvas_size.width ?? 0,
      canvasHeight: this.rigData?.canvas_size.height ?? 0,
      pose: { ...this.currentPose },
      mode: 'rig25d',
    };
  }

  resize(width: number, height: number): void {
    if (this.destroyed || !this.app) return;
    const safeW = Math.max(1, Math.round(width));
    const safeH = Math.max(1, Math.round(height));
    if (safeW === this.viewportWidth && safeH === this.viewportHeight) return;

    this.viewportWidth = safeW;
    this.viewportHeight = safeH;
    this.app.renderer.resize(safeW, safeH);
    this.rebuildBackground();
    this.applyCameraTransform();
    this.app.renderer.render(this.app.stage);
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.ready = false;

    if (this.app && this.tickerBound) {
      this.app.ticker.remove(this.onTick);
      this.tickerBound = false;
    }

    this.clearCharacterLayers();

    this.glowAuraTexture?.destroy(true);
    this.glowAuraTexture = null;
    this.moteTexture?.destroy(true);
    this.moteTexture = null;
    this.motes = [];

    if (this.app) {
      this.app.destroy({ removeView: true }, { children: true, texture: false });
      this.app = null;
    }

    this.backgroundLayer = null;
    this.bgGraphics = null;
    this.rimGlowSprite = null;
    this.particleLayer = null;
    this.characterRoot = null;
    this.rigData = null;
    this.parallaxCtx = null;
    this.deformAnchors = null;
    this.hairPhysics = null;
  }

  private stepFrame(dt: number): void {
    this.breathPhase += dt;

    // Update ambient light motes (only visible in piano mode when particles enabled)
    this.updateAmbientMotes(dt);

    if (!this.ready || !this.rigData) return;

    if (!this.deterministicHold) {
      const smooth = dt > 0 ? 1 - Math.exp(-dt * 22) : 1;
      this.currentPose = {
        yaw: lerp(this.currentPose.yaw, this.targetPose.yaw, smooth),
        pitch: lerp(this.currentPose.pitch, this.targetPose.pitch, smooth),
        roll: lerp(this.currentPose.roll, this.targetPose.roll, smooth),
        blinkLeft: lerp(this.currentPose.blinkLeft, this.targetPose.blinkLeft, smooth),
        blinkRight: lerp(this.currentPose.blinkRight, this.targetPose.blinkRight, smooth),
        eyeX: lerp(this.currentPose.eyeX, this.targetPose.eyeX, smooth),
        eyeY: lerp(this.currentPose.eyeY, this.targetPose.eyeY, smooth),
        mouthOpen: lerp(this.currentPose.mouthOpen, this.targetPose.mouthOpen, smooth),
        vowel: this.targetPose.vowel,
        expression: this.targetPose.expression,
        browLift: lerp(this.currentPose.browLift ?? 0, this.targetPose.browLift ?? 0, smooth),
        breathing: lerp(this.currentPose.breathing ?? 0, this.targetPose.breathing ?? 0, smooth),
      };

      if (this.hairPhysics && this.visualOptions.physicsEnabled && dt > 0) {
        const yawVel = (this.currentPose.yaw - this.prevHeadState.yaw) / dt;
        const pitchVel = (this.currentPose.pitch - this.prevHeadState.pitch) / dt;
        const rollVelRad = ((this.currentPose.roll - this.prevHeadState.roll) * DEG_TO_RAD) / dt;

        const canvasW = this.rigData.canvas_size.width;
        const canvasH = this.rigData.canvas_size.height;

        const headVelocity: HairHeadVelocity = {
          vx: (yawVel / 30) * canvasW * 0.04,
          vy: -(pitchVel / 20) * canvasH * 0.02,
          omega: rollVelRad,
          headRollRad: this.currentPose.roll * DEG_TO_RAD,
          yawNorm: this.currentPose.yaw / 30,
        };

        this.anchorScratch.clear();
        for (const layer of this.runtimeLayers) {
          if (layer.def.physics) {
            this.anchorScratch.set(layer.def.id, {
              x: layer.def.pivot.x,
              y: layer.def.pivot.y,
            });
          }
        }

        this.hairPhysics.stepAll(dt, this.anchorScratch, headVelocity, this.breathPhase);
      }

      this.prevHeadState = {
        yaw: this.currentPose.yaw,
        pitch: this.currentPose.pitch,
        roll: this.currentPose.roll,
      };
    }

    this.updateCharacterMeshes();
  }

  private updateCharacterMeshes(): void {
    if (!this.rigData || !this.parallaxCtx || !this.deformAnchors) return;

    const canvasSize = this.rigData.canvas_size;
    const pose = this.currentPose;

    // 1. Deform every layer's triangulated vertex positions in-place and upload to GPU
    for (const entry of this.runtimeLayers) {
      const def = entry.def;
      const transform = solveLayerTransform(pose, def, canvasSize, this.parallaxCtx);
      const hairOffsets =
        this.visualOptions.physicsEnabled && this.hairPhysics
          ? this.hairPhysics.getOffsets(def.id)
          : null;

      deformLayerMesh(def, entry.buffers, pose, transform, this.deformAnchors, hairOffsets);

      // Update vertex position buffer on GPU (also refreshes geometry bounds & mesh view)
      entry.geometry.getBuffer('aPosition').update();

      // Strict eye-blink zero-ghosting visibility & alpha control
      if (isEyeWhiteId(def.id) || isIrisId(def.id)) {
        const isLeft = isViewerLeftLayer(def, canvasSize.width);
        const blink = isLeft ? pose.blinkLeft : pose.blinkRight;
        const openFactor = computeEyeOpenFactor(blink);

        if (openFactor <= 0.02) {
          entry.mesh.visible = false;
          entry.mesh.alpha = 0;
        } else {
          entry.mesh.visible = true;
          // Smooth micro-fade right before lid seals to eliminate any sub-pixel flicker
          const edgeFade = blink > 0.86 ? clamp((0.95 - blink) / 0.09, 0, 1) : 1;
          entry.mesh.alpha = transform.opacity * edgeFade;
        }
      } else if (def.id === 'mouth_inside') {
        entry.mesh.visible = transform.opacity > 0.005;
        entry.mesh.alpha = transform.opacity;
      } else {
        entry.mesh.visible = transform.opacity > 0.002;
        entry.mesh.alpha = transform.opacity;
      }
    }

    // 2. Sync AlphaMask companion meshes directly from their deformed source sclera meshes
    for (const entry of this.runtimeLayers) {
      const mask = entry.maskEntry;
      if (!mask) continue;

      const source = this.runtimeLayerById.get(mask.sourceLayerId);
      if (!source) continue;

      mask.positions.set(source.buffers.positions);
      mask.geometry.getBuffer('aPosition').update();
    }
  }

  private applyCameraTransform(): void {
    if (!this.characterRoot || !this.rigData) return;
    const cw = this.rigData.canvas_size.width;
    const ch = this.rigData.canvas_size.height;
    const vw = this.viewportWidth;
    const vh = this.viewportHeight;

    // Fit entire 1500x2388 character cleanly inside viewport at zoom=1.0
    const baseFitScale = Math.min((vw * 0.92) / cw, (vh * 0.97) / ch);
    const scale = baseFitScale * this.visualOptions.zoom;

    this.characterRoot.scale.set(scale, scale);
    this.characterRoot.position.set(
      vw * 0.5 - cw * 0.5 * scale + this.visualOptions.panX,
      vh * 0.5 - ch * 0.48 * scale + this.visualOptions.panY,
    );

    // Keep piano rim aura gently centered behind character's head/shoulders
    if (this.rimGlowSprite) {
      const headX = this.parallaxCtx?.headPivot.x ?? cw * 0.51;
      const headY = (this.parallaxCtx?.headPivot.y ?? ch * 0.28) * 0.88;
      this.rimGlowSprite.position.set(
        this.characterRoot.position.x + headX * scale,
        this.characterRoot.position.y + headY * scale,
      );
      const auraSize = Math.max(vw, vh) * 0.72 * Math.min(1.4, Math.max(0.75, this.visualOptions.zoom));
      this.rimGlowSprite.width = auraSize;
      this.rimGlowSprite.height = auraSize;
    }
  }

  private rebuildBackground(): void {
    if (!this.app || !this.bgGraphics || !this.rimGlowSprite || !this.particleLayer) return;

    const w = this.viewportWidth;
    const h = this.viewportHeight;
    const mode = this.visualOptions.backgroundMode;

    this.bgGraphics.clear();

    if (mode === 'transparent') {
      this.app.renderer.background.color = 0x000000;
      this.app.renderer.background.alpha = 0;
      this.bgGraphics.visible = false;
      this.rimGlowSprite.visible = false;
      this.particleLayer.visible = false;
      return;
    }

    if (mode === 'chroma') {
      this.app.renderer.background.color = 0x00ff00;
      this.app.renderer.background.alpha = 1;
      this.bgGraphics.visible = true;
      this.bgGraphics.rect(0, 0, w, h).fill({ color: 0x00ff00, alpha: 1 });
      this.rimGlowSprite.visible = false;
      this.particleLayer.visible = false;
      return;
    }

    // Midnight piano VFX stage backdrop (matching ref_dress_piano.png palette)
    this.app.renderer.background.color = 0x070b1a;
    this.app.renderer.background.alpha = 1;
    this.bgGraphics.visible = true;

    const bgGrad = new FillGradient({
      type: 'linear',
      start: { x: 0.15, y: 0 },
      end: { x: 0.85, y: 1 },
      colorStops: [
        { offset: 0, color: '#050814' },
        { offset: 0.45, color: '#0C1430' },
        { offset: 0.82, color: '#16214A' },
        { offset: 1, color: '#1F2B5C' },
      ],
      textureSpace: 'local',
    });

    this.bgGraphics.rect(0, 0, w, h).fill(bgGrad);

    // Subtle soft concert-stage diagonal light wash (environmental only)
    const sheenGrad = new FillGradient({
      type: 'linear',
      start: { x: 0, y: 0 },
      end: { x: 0.7, y: 0.85 },
      colorStops: [
        { offset: 0, color: 'rgba(122, 140, 255, 0.14)' },
        { offset: 0.5, color: 'rgba(79, 208, 232, 0.04)' },
        { offset: 1, color: 'rgba(5, 8, 20, 0)' },
      ],
      textureSpace: 'local',
    });
    this.bgGraphics.rect(0, 0, w, h).fill(sheenGrad);

    this.rimGlowSprite.visible = this.visualOptions.rimIntensity > 0.01;
    this.rimGlowSprite.alpha = this.visualOptions.rimIntensity * 0.42;

    this.particleLayer.visible = this.visualOptions.particlesEnabled;
  }

  private initAmbientMotes(): void {
    if (!this.particleLayer) return;

    this.moteTexture = createRadialGlowTexture(
      48,
      'rgba(235, 242, 255, 0.95)',
      'rgba(122, 140, 255, 0.35)',
    );

    const tints = [0x9fb4ff, 0x7a8cff, 0x4fd0e8, 0xe8eeff];
    this.motes = [];

    for (let i = 0; i < MOTE_COUNT; i++) {
      // Deterministic Halton-like scatter so initial frame looks balanced
      const normX = ((i * 0.6180339887) % 1 + 1) % 1;
      const normY = ((i * 0.3819660113 + 0.17) % 1 + 1) % 1;
      const sprite = new Sprite({ texture: this.moteTexture, label: `mote_${i}` });
      sprite.anchor.set(0.5, 0.5);
      sprite.tint = tints[i % tints.length];
      const baseScale = 0.18 + ((i * 19) % 10) * 0.045;
      sprite.scale.set(baseScale);

      const mote: AmbientMote = {
        sprite,
        normX,
        normY,
        speedY: 0.012 + ((i * 13) % 9) * 0.0028,
        driftAmp: 12 + ((i * 7) % 18),
        driftFreq: 0.45 + ((i * 11) % 7) * 0.12,
        phase: i * 0.83,
        baseAlpha: 0.22 + ((i * 17) % 10) * 0.045,
        baseScale,
      };
      sprite.position.set(normX * this.viewportWidth, normY * this.viewportHeight);
      sprite.alpha = mote.baseAlpha;
      this.particleLayer.addChild(sprite);
      this.motes.push(mote);
    }
  }

  private updateAmbientMotes(dt: number): void {
    if (
      !this.particleLayer ||
      !this.particleLayer.visible ||
      this.visualOptions.backgroundMode !== 'piano' ||
      !this.visualOptions.particlesEnabled
    ) {
      return;
    }

    const w = this.viewportWidth;
    const h = this.viewportHeight;

    for (const mote of this.motes) {
      mote.normY -= mote.speedY * dt;
      if (mote.normY < -0.05) {
        mote.normY = 1.05;
      }
      const x = mote.normX * w + Math.sin(this.breathPhase * mote.driftFreq + mote.phase) * mote.driftAmp;
      const y = mote.normY * h;
      const twinkle = 0.6 + 0.4 * Math.sin(this.breathPhase * (mote.driftFreq * 1.9) + mote.phase * 2.1);

      mote.sprite.position.set(x, y);
      mote.sprite.alpha = mote.baseAlpha * twinkle * (0.55 + 0.45 * this.visualOptions.rimIntensity);
    }
  }

  private clearCharacterLayers(): void {
    for (const entry of this.runtimeLayers) {
      if (entry.maskEntry) {
        entry.mesh.removeEffect(entry.maskEntry.effect);
        entry.maskEntry.effect.destroy();
        entry.maskEntry.mesh.destroy();
        entry.maskEntry.geometry.destroy();
      }
      entry.mesh.destroy();
      entry.geometry.destroy();
    }
    this.runtimeLayers = [];
    this.runtimeLayerById.clear();
    for (const tex of this.ownedTextures) {
      tex.destroy(true);
    }
    this.ownedTextures = [];
    if (this.characterRoot) {
      this.characterRoot.removeChildren();
    }
  }
}

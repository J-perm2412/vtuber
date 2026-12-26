/**
 * PixiJS v8 2.5D Live2D-Grade WebGL Stage Engine.
 *
 * Driven by `bindings.json`, `Live2DParameterBus`, `Live2DDeformerTree`
 * (`RotationDeformer` + 4x4 `WarpDeformer` + 3x3 Keyform Corner Synthesis),
 * and `Live2DPhysicsEngine` (multi-point damped harmonic pendulum).
 *
 * Zero-Destruction Neutral Guarantee:
 *   At default neutral parameters (angles = 0, EyeOpen = 1, MouthOpen = 0, EyeBall = 0),
 *   vertex displacement is identically 0.0 and all expression/blink/gaze overlays have
 *   alpha = 0.0, rendering 100% pure source artwork pixels.
 */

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
import { Live2DDeformerTree } from './deformerTree';
import { EyeOpenBouncePhysics, Live2DMotionPlayer } from './idleAnimator';
import { Live2DParameterBus } from './parameters';
import { Live2DPhysicsEngine } from './physicsEngine';
import {
  createDefaultRig25DPose,
  createDefaultVisualOptions,
  type BindingsData,
  type MotionPresetId,
  type PartBinding,
  type Rig25DDebugInfo,
  type Rig25DPose,
  type Rig25DVisualOptions,
  type SetPoseOptions,
} from './types';

interface GridBuffers {
  cols: number;
  rows: number;
  basePositions: Float32Array;
  positions: Float32Array;
  uvs: Float32Array;
  indices: Uint32Array;
}

interface RuntimePart {
  def: PartBinding;
  buffers: GridBuffers;
  geometry: MeshGeometry;
  mesh: Mesh<MeshGeometry>;
  texture: Texture;
  shadowMesh?: Mesh<MeshGeometry>;
  shadowGeometry?: MeshGeometry;
  shadowPositions?: Float32Array;
  maskEntry?: {
    sourcePartId: string;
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
  driftPhase: number;
  driftAmp: number;
  baseAlpha: number;
  baseScale: number;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / Math.max(1e-6, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** 2.2x wider expressive iris gaze ratios relative to canvas width (~30px X, ~20px Y on 1356w). */
export const GAZE_SHIFT_RATIO_X = 0.022;
export const GAZE_SHIFT_RATIO_Y = 0.015;

export interface HeadFacialMicroDeformOptions {
  canvasWidth: number;
  canvasHeight: number;
  eyeL: { x: number; y: number };
  eyeR: { x: number; y: number };
  eyeX: number;
  eyeY: number;
  browLY: number;
  browRY: number;
  eyeSmile: number;
  expression: Rig25DPose['expression'];
}

/**
 * Localized smooth Gaussian facial micro-deformations inside `HeadUnified`:
 *  1. Dynamic Eyebrow Mobility (`ParamBrowLY / ParamBrowRY` + expression worried/surprised shaping).
 *  2. Live2D Eye-Smile lower eyelid crescent lift (`gentle_smile` / `blush`).
 *  3. Subtle Eye-Socket micro-follow tracking strong iris gaze.
 *
 * Zero-Destruction Neutral Guarantee:
 *   When `eyeX=0, eyeY=0, browLY=0, browRY=0, eyeSmile=0, expression='calm'`,
 *   returns exact `(vx, vy)` with identically `0.0` displacement.
 */
export function evaluateHeadFacialMicroDeform(
  vx: number,
  vy: number,
  opts: HeadFacialMicroDeformOptions,
): { x: number; y: number } {
  const gazeMag = Math.hypot(opts.eyeX, opts.eyeY);
  const hasBrow =
    Math.abs(opts.browLY) > 1e-4 ||
    Math.abs(opts.browRY) > 1e-4 ||
    opts.expression === 'melancholic';
  const hasEyeSmile = opts.eyeSmile > 1e-4;
  const hasGaze = gazeMag > 0.015;

  if (!hasBrow && !hasEyeSmile && !hasGaze) {
    return { x: vx, y: vy };
  }

  let outX = vx;
  let outY = vy;
  const cw = opts.canvasWidth;
  const ch = opts.canvasHeight;

  // 1. Dynamic Eyebrow Mobility (strictly localized over left & right eyebrow zones ~84px above eyes on 2160p)
  if (hasBrow) {
    const browOffsetY = ch * 0.039;
    const sigmaX = cw * 0.046;
    const sigmaY = ch * 0.015;
    const sadWeight = opts.expression === 'melancholic' ? 1.0 : 0.0;

    const applyBrow = (eye: { x: number; y: number }, browParam: number, innerSign: number): void => {
      const bx = eye.x;
      const by = eye.y - browOffsetY;
      const dx = vx - bx;
      const dy = vy - by;
      const distSq = (dx * dx) / (sigmaX * sigmaX) + (dy * dy) / (sigmaY * sigmaY);
      if (distSq > 7.5) return;
      const w = Math.exp(-0.5 * distSq);
      // Vertical brow lift (-Y = up, +Y = down)
      outY -= browParam * ch * 0.011 * w;
      // Classic VN melancholic worried brow: inner brow tilts UP (-Y), outer brow tilts DOWN (+Y)
      if (sadWeight > 0) {
        const tilt = clamp((dx * innerSign) / sigmaX, -1, 1);
        outY -= tilt * ch * 0.0062 * sadWeight * w;
      }
    };

    applyBrow(opts.eyeL, opts.browLY, 1);
    applyBrow(opts.eyeR, opts.browRY, -1);
  }

  // 2. Live2D Eye-Smile Deformation (warm crescent lift on lower eyelid curve)
  if (hasEyeSmile) {
    const lowerOffsetY = ch * 0.015;
    const sigmaX = cw * 0.036;
    const sigmaY = ch * 0.011;
    const applyEyeSmile = (eye: { x: number; y: number }): void => {
      const dx = vx - eye.x;
      const dy = vy - (eye.y + lowerOffsetY);
      const distSq = (dx * dx) / (sigmaX * sigmaX) + (dy * dy) / (sigmaY * sigmaY);
      if (distSq > 7.5) return;
      const w = Math.exp(-0.5 * distSq);
      outY -= opts.eyeSmile * ch * 0.0044 * w;
    };
    applyEyeSmile(opts.eyeL);
    applyEyeSmile(opts.eyeR);
  }

  // 3. Subtle Eye-Socket Micro-Follow on strong gaze
  if (hasGaze) {
    const sigmaX = cw * 0.052;
    const sigmaY = ch * 0.026;
    const shiftX = opts.eyeX * cw * GAZE_SHIFT_RATIO_X * 0.18;
    const shiftY = -opts.eyeY * cw * GAZE_SHIFT_RATIO_Y * 0.18;
    const applySocket = (eye: { x: number; y: number }): void => {
      const dx = vx - eye.x;
      const dy = vy - eye.y;
      const distSq = (dx * dx) / (sigmaX * sigmaX) + (dy * dy) / (sigmaY * sigmaY);
      if (distSq > 7.5) return;
      const w = Math.exp(-0.5 * distSq);
      outX += shiftX * w;
      outY += shiftY * w;
    };
    applySocket(opts.eyeL);
    applySocket(opts.eyeR);
  }

  return { x: outX, y: outY };
}

function createGridBuffers(bbox: { x: number; y: number; width: number; height: number }, cols: number, rows: number): GridBuffers {
  const c = Math.max(2, cols);
  const r = Math.max(2, rows);
  const vCount = (c + 1) * (r + 1);
  const basePositions = new Float32Array(vCount * 2);
  const positions = new Float32Array(vCount * 2);
  const uvs = new Float32Array(vCount * 2);

  let ptr = 0;
  for (let iy = 0; iy <= r; iy++) {
    const v = iy / r;
    const py = bbox.y + v * bbox.height;
    for (let ix = 0; ix <= c; ix++) {
      const u = ix / c;
      const px = bbox.x + u * bbox.width;
      basePositions[ptr] = px;
      basePositions[ptr + 1] = py;
      positions[ptr] = px;
      positions[ptr + 1] = py;
      uvs[ptr] = u;
      uvs[ptr + 1] = v;
      ptr += 2;
    }
  }

  const indices = new Uint32Array(c * r * 6);
  let iPtr = 0;
  const stride = c + 1;
  for (let iy = 0; iy < r; iy++) {
    for (let ix = 0; ix < c; ix++) {
      const a = iy * stride + ix;
      const b = a + 1;
      const d = a + stride;
      const e = d + 1;
      indices[iPtr++] = a;
      indices[iPtr++] = b;
      indices[iPtr++] = d;
      indices[iPtr++] = b;
      indices[iPtr++] = e;
      indices[iPtr++] = d;
    }
  }

  return { cols: c, rows: r, basePositions, positions, uvs, indices };
}

function createSoftMoteTexture(): Texture {
  const canvas = document.createElement('canvas');
  canvas.width = 32;
  canvas.height = 32;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(16, 16, 1, 16, 16, 15);
    grad.addColorStop(0, 'rgba(198, 224, 255, 0.95)');
    grad.addColorStop(0.45, 'rgba(122, 140, 255, 0.45)');
    grad.addColorStop(1, 'rgba(122, 140, 255, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 32, 32);
  }
  return Texture.from(canvas);
}

export class Rig25DStage {
  private app: Application | null = null;
  private bgLayer: Container | null = null;
  private bgGraphics: Graphics | null = null;
  private rimAura: Graphics | null = null;
  private moteLayer: Container | null = null;
  private avatarContainer: Container | null = null;

  private bindings: BindingsData | null = null;
  private bus = new Live2DParameterBus();
  private deformerTree: Live2DDeformerTree | null = null;
  private physicsEngine: Live2DPhysicsEngine | null = null;
  private motionPlayer = new Live2DMotionPlayer();
  private eyeBounce = new EyeOpenBouncePhysics();
  private runtimeParts: RuntimePart[] = [];
  private partMap = new Map<string, RuntimePart>();
  private motes: AmbientMote[] = [];
  private moteTexture: Texture | null = null;
  private ownedTextures: Texture[] = [];

  private targetPose: Rig25DPose = createDefaultRig25DPose();
  private currentPose: Rig25DPose = createDefaultRig25DPose();
  private effectivePose: Rig25DPose = createDefaultRig25DPose();
  private cursorLookEnabled = false;
  private cursorTargetX = 0;
  private cursorTargetY = 0;
  private cursorCurrentX = 0;
  private cursorCurrentY = 0;
  private visualOptions: Rig25DVisualOptions = createDefaultVisualOptions('piano');
  private ready = false;
  private destroyed = false;
  private elapsedSec = 0;
  private width = 1280;
  private height = 720;

  async init(container: HTMLElement, bindingsUrl = '/character/bindings.json'): Promise<void> {
    this.width = Math.max(1, container.clientWidth || window.innerWidth || 1280);
    this.height = Math.max(1, container.clientHeight || window.innerHeight || 720);

    const app = new Application();
    await app.init({
      width: this.width,
      height: this.height,
      backgroundAlpha: 0,
      antialias: true,
      autoDensity: true,
      resolution: Math.max(window.devicePixelRatio || 1, 2),
      preserveDrawingBuffer: true,
    });

    if (this.destroyed) {
      app.destroy(true, { children: true });
      return;
    }

    this.app = app;
    const canvas = app.canvas;
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.display = 'block';
    container.innerHTML = '';
    container.appendChild(canvas);

    this.bgLayer = new Container();
    this.bgGraphics = new Graphics();
    this.rimAura = new Graphics();
    this.moteLayer = new Container();
    this.avatarContainer = new Container();

    this.bgLayer.addChild(this.bgGraphics);
    this.bgLayer.addChild(this.rimAura);
    app.stage.addChild(this.bgLayer);
    app.stage.addChild(this.moteLayer);
    app.stage.addChild(this.avatarContainer);

    this.initMotes();
    this.redrawBackdrop();

    await this.loadBindings(bindingsUrl);

    app.ticker.add(this.onTick);
  }

  async loadBindings(
    bindingsUrlOrData: string | BindingsData,
    customTextures?: Map<string, Texture>,
    assetBaseUrl = '/character',
  ): Promise<void> {
    if (!this.app || !this.avatarContainer) return;

    let data: BindingsData;
    let baseUrl = assetBaseUrl;
    if (typeof bindingsUrlOrData === 'string') {
      const resp = await fetch(bindingsUrlOrData);
      if (!resp.ok) {
        throw new Error(`Failed to fetch bindings.json (${resp.status})`);
      }
      data = (await resp.json()) as BindingsData;
      const slash = bindingsUrlOrData.lastIndexOf('/');
      baseUrl = slash >= 0 ? bindingsUrlOrData.slice(0, slash) : '/character';
    } else {
      data = bindingsUrlOrData;
    }

    this.clearParts();
    this.bindings = data;
    this.deformerTree = new Live2DDeformerTree(data.deformer_tree, data.landmarks);
    this.physicsEngine = new Live2DPhysicsEngine(data.physics);
    this.eyeBounce.reset();

    const sortedParts = [...data.parts].sort((a, b) => a.z_index - b.z_index);

    // Load all textures cleanly
    const loadedTextures = new Map<string, Texture>();
    await Promise.all(
      sortedParts.map(async (part) => {
        if (customTextures?.has(part.id)) {
          loadedTextures.set(part.id, customTextures.get(part.id)!);
          return;
        }
        const url =
          part.file.startsWith('blob:') || part.file.startsWith('http') || part.file.startsWith('/')
            ? part.file
            : `${baseUrl}/${part.file}`;
        const tex = (await Assets.load(url)) as Texture;
        if (tex.source) {
          tex.source.autoGenerateMipmaps = true;
          tex.source.scaleMode = 'linear';
          tex.source.mipmapFilter = 'linear';
          tex.source.maxAnisotropy = 4;
          if (typeof tex.source.updateMipmaps === 'function') {
            tex.source.updateMipmaps();
          }
        }
        loadedTextures.set(part.id, tex);
        this.ownedTextures.push(tex);
      }),
    );

    if (this.destroyed || !this.avatarContainer) return;

    // Create PixiJS v8 Mesh + MeshGeometry per part
    for (const part of sortedParts) {
      const texture = loadedTextures.get(part.id);
      if (!texture) continue;

      const buffers = createGridBuffers(part.bbox, part.mesh_grid.cols, part.mesh_grid.rows);
      const geometry = new MeshGeometry({
        positions: buffers.positions,
        uvs: buffers.uvs,
        indices: buffers.indices,
      });
      const mesh = new Mesh({ geometry, texture });
      mesh.alpha = part.default_opacity;
      mesh.visible = part.default_opacity > 0.001;

      // Optional subtle contact shadow for SideHairL/R over torso
      let shadowMesh: Mesh<MeshGeometry> | undefined;
      let shadowGeometry: MeshGeometry | undefined;
      let shadowPositions: Float32Array | undefined;
      if ((part.contact_shadow_alpha ?? 0) > 0) {
        shadowPositions = new Float32Array(buffers.positions);
        shadowGeometry = new MeshGeometry({
          positions: shadowPositions,
          uvs: new Float32Array(buffers.uvs),
          indices: new Uint32Array(buffers.indices),
        });
        shadowMesh = new Mesh({ geometry: shadowGeometry, texture });
        shadowMesh.tint = 0x090e20;
        shadowMesh.alpha = 0;
        shadowMesh.visible = false;
        this.avatarContainer.addChild(shadowMesh);
      }

      this.avatarContainer.addChild(mesh);

      const runtimePart: RuntimePart = {
        def: part,
        buffers,
        geometry,
        mesh,
        texture,
        shadowMesh,
        shadowGeometry,
        shadowPositions,
      };
      this.runtimeParts.push(runtimePart);
      this.partMap.set(part.id, runtimePart);
    }

    // Wire PixiJS v8 AlphaMask for IrisL/R clipped strictly by EyeGazePatchL/R
    for (const part of this.runtimeParts) {
      if (!part.def.mask_by) continue;
      const src = this.partMap.get(part.def.mask_by);
      if (!src) continue;
      const maskPositions = new Float32Array(src.buffers.positions);
      const maskGeometry = new MeshGeometry({
        positions: maskPositions,
        uvs: new Float32Array(src.buffers.uvs),
        indices: new Uint32Array(src.buffers.indices),
      });
      const maskMesh = new Mesh({ geometry: maskGeometry, texture: src.texture });
      maskMesh.renderable = false;
      this.avatarContainer.addChild(maskMesh);
      const effect = new AlphaMask({ mask: maskMesh });
      part.mesh.effects = [effect];
      part.maskEntry = {
        sourcePartId: src.def.id,
        positions: maskPositions,
        geometry: maskGeometry,
        mesh: maskMesh,
        effect,
      };
    }

    this.ready = true;
    this.updateAvatarTransform();
    this.setPose(this.targetPose, { immediate: true });
  }

  setPose(pose: Partial<Rig25DPose>, options?: SetPoseOptions): void {
    this.targetPose = {
      ...this.targetPose,
      ...pose,
    };
    if (options?.immediate) {
      this.motionPlayer.stop();
      this.eyeBounce.reset();
      this.cursorCurrentX = 0;
      this.cursorCurrentY = 0;
      this.currentPose = { ...this.targetPose };
      this.effectivePose = { ...this.targetPose };
      this.bus.applyRig25DPose(this.effectivePose);
      this.physicsEngine?.settle(this.bus, this.visualOptions.physicsEnabled);
      this.applyDeformation();
      if (this.app) {
        this.app.renderer.render(this.app.stage);
      }
    }
  }

  playMotion(id: MotionPresetId): void {
    this.motionPlayer.play(id);
  }

  stopMotion(): void {
    this.motionPlayer.stop();
  }

  getActiveMotion(): MotionPresetId | null {
    return this.motionPlayer.getActiveMotion();
  }

  setCursorLookAt(normX: number, normY: number, enabled: boolean): void {
    this.cursorLookEnabled = enabled;
    if (enabled) {
      this.cursorTargetX = clamp(normX, -1, 1);
      this.cursorTargetY = clamp(normY, -1, 1);
    } else {
      this.cursorTargetX = 0;
      this.cursorTargetY = 0;
    }
  }

  setVisualOptions(opts: Partial<Rig25DVisualOptions>): void {
    this.visualOptions = { ...this.visualOptions, ...opts };
    this.redrawBackdrop();
    this.updateAvatarTransform();
    if (this.moteLayer) {
      this.moteLayer.visible =
        this.visualOptions.particlesEnabled && this.visualOptions.backgroundMode === 'piano';
    }
    if (this.ready) {
      this.applyDeformation();
      this.app?.renderer.render(this.app.stage);
    }
  }

  getPose(): Rig25DPose {
    return { ...this.currentPose };
  }

  getVisualOptions(): Rig25DVisualOptions {
    return { ...this.visualOptions };
  }

  getParameterSnapshot(): Record<string, number> {
    return { ...this.bus.snapshot() };
  }

  getDebugInfo(): Rig25DDebugInfo {
    return {
      ready: this.ready,
      layerCount: this.runtimeParts.length,
      canvasWidth: this.bindings?.canvas_size.width ?? 0,
      canvasHeight: this.bindings?.canvas_size.height ?? 0,
      ingestionMode: this.bindings?.ingestion_mode ?? 'unknown',
      pose: this.getPose(),
      parameters: this.getParameterSnapshot(),
      mode: 'rig25d',
    };
  }

  resize(width: number, height: number): void {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    if (this.app) {
      this.app.renderer.resize(this.width, this.height);
    }
    this.redrawBackdrop();
    this.updateAvatarTransform();
  }

  destroy(): void {
    this.destroyed = true;
    if (this.app) {
      this.app.ticker.remove(this.onTick);
      this.clearParts();
      this.moteTexture?.destroy(true);
      this.moteTexture = null;
      this.app.destroy(true, { children: true });
      this.app = null;
    }
  }

  private clearParts(): void {
    for (const part of this.runtimeParts) {
      part.mesh.destroy();
      part.geometry.destroy();
      part.shadowMesh?.destroy();
      part.shadowGeometry?.destroy();
      part.maskEntry?.mesh.destroy();
      part.maskEntry?.geometry.destroy();
    }
    this.runtimeParts = [];
    this.partMap.clear();
  }

  private initMotes(): void {
    if (!this.moteLayer) return;
    this.moteTexture = createSoftMoteTexture();
    const count = 24;
    for (let i = 0; i < count; i++) {
      const sprite = new Sprite(this.moteTexture);
      sprite.anchor.set(0.5);
      const seed = (i * 1.6180339887) % 1;
      const baseScale = 0.22 + ((i * 37) % 10) * 0.045;
      sprite.scale.set(baseScale);
      const baseAlpha = 0.16 + ((i * 23) % 10) * 0.035;
      sprite.alpha = baseAlpha;
      this.moteLayer.addChild(sprite);
      this.motes.push({
        sprite,
        normX: seed,
        normY: ((i * 0.293) % 1),
        speedY: 0.014 + ((i * 19) % 10) * 0.0025,
        driftPhase: i * 1.3,
        driftAmp: 12 + (i % 5) * 6,
        baseAlpha,
        baseScale,
      });
    }
    this.moteLayer.visible =
      this.visualOptions.particlesEnabled && this.visualOptions.backgroundMode === 'piano';
  }

  private redrawBackdrop(): void {
    if (!this.bgGraphics || !this.rimAura) return;
    this.bgGraphics.clear();
    this.rimAura.clear();

    const { backgroundMode, rimIntensity } = this.visualOptions;
    if (backgroundMode === 'transparent') {
      return;
    }
    if (backgroundMode === 'chroma') {
      this.bgGraphics.rect(0, 0, this.width, this.height).fill({ color: 0x00ff00, alpha: 1 });
      return;
    }

    // Midnight Piano atmospheric gradient (matching ref_dress_piano.png)
    const grad = new FillGradient({
      type: 'linear',
      start: { x: 0, y: 0 },
      end: { x: 0, y: 1 },
      colorStops: [
        { offset: 0, color: '#070b18' },
        { offset: 0.52, color: '#0f1833' },
        { offset: 1, color: '#090d1c' },
      ],
    });
    this.bgGraphics.rect(0, 0, this.width, this.height).fill(grad);

    if (rimIntensity > 0.01) {
      const cx = this.width * 0.5 + this.visualOptions.panX * 0.4;
      const cy = this.height * 0.42 + this.visualOptions.panY * 0.4;
      const r = Math.max(this.width, this.height) * 0.44;
      const auraGrad = new FillGradient({
        type: 'radial',
        center: { x: 0.5, y: 0.5 },
        innerRadius: 0.02,
        outerCenter: { x: 0.5, y: 0.5 },
        outerRadius: 0.5,
        colorStops: [
          { offset: 0, color: `rgba(122, 140, 255, ${(0.22 * rimIntensity).toFixed(3)})` },
          { offset: 0.55, color: `rgba(79, 208, 232, ${(0.08 * rimIntensity).toFixed(3)})` },
          { offset: 1, color: 'rgba(10, 16, 36, 0)' },
        ],
      });
      this.rimAura.circle(cx, cy, r).fill(auraGrad);
    }
  }

  private updateAvatarTransform(): void {
    if (!this.avatarContainer || !this.bindings) return;
    const cw = this.bindings.canvas_size.width;
    const ch = this.bindings.canvas_size.height;

    // Frame portrait cleanly: show upper body + full head + long sidelocks
    const fitScale = Math.min((this.width * 0.92) / cw, (this.height * 1.18) / ch);
    const scale = fitScale * this.visualOptions.zoom;

    this.avatarContainer.scale.set(scale);
    // Align top of head cleanly near top margin (~5% from top)
    const offsetX = (this.width - cw * scale) * 0.5 + this.visualOptions.panX;
    const offsetY = this.height * 0.03 + this.visualOptions.panY;
    this.avatarContainer.position.set(offsetX, offsetY);
  }

  private readonly onTick = (ticker: Ticker): void => {
    if (!this.ready || this.destroyed) return;
    const dt = Math.min(ticker.deltaMS / 1000, 0.05);
    this.elapsedSec += dt;

    // Smoothly approach targetPose
    const alpha = 1 - Math.exp(-18 * dt);
    this.currentPose = {
      yaw: lerp(this.currentPose.yaw, this.targetPose.yaw, alpha),
      pitch: lerp(this.currentPose.pitch, this.targetPose.pitch, alpha),
      roll: lerp(this.currentPose.roll, this.targetPose.roll, alpha),
      blinkLeft: lerp(this.currentPose.blinkLeft, this.targetPose.blinkLeft, alpha),
      blinkRight: lerp(this.currentPose.blinkRight, this.targetPose.blinkRight, alpha),
      eyeX: lerp(this.currentPose.eyeX, this.targetPose.eyeX, alpha),
      eyeY: lerp(this.currentPose.eyeY, this.targetPose.eyeY, alpha),
      mouthOpen: lerp(this.currentPose.mouthOpen, this.targetPose.mouthOpen, alpha),
      vowel: this.targetPose.vowel,
      expression: this.targetPose.expression,
      browLift: lerp(this.currentPose.browLift ?? 0, this.targetPose.browLift ?? 0, alpha),
      breathing: lerp(this.currentPose.breathing ?? 0, this.targetPose.breathing ?? 0, alpha),
    };

    // Smoothly approach gentle cursor look-at offsets (decays cleanly to 0 when disabled)
    const cursorAlpha = 1 - Math.exp(-9 * dt);
    const desiredCursorX = this.cursorLookEnabled ? this.cursorTargetX : 0;
    const desiredCursorY = this.cursorLookEnabled ? this.cursorTargetY : 0;
    this.cursorCurrentX = lerp(this.cursorCurrentX, desiredCursorX, cursorAlpha);
    this.cursorCurrentY = lerp(this.cursorCurrentY, desiredCursorY, cursorAlpha);
    if (!this.cursorLookEnabled && Math.abs(this.cursorCurrentX) < 1e-4) this.cursorCurrentX = 0;
    if (!this.cursorLookEnabled && Math.abs(this.cursorCurrentY) < 1e-4) this.cursorCurrentY = 0;

    // Sample active Live2D gesture motion clip (if playing)
    const motionDelta = this.motionPlayer.sample(dt);

    // Blend base pose + subtle cursor look-at + active motion clip
    const cursorYaw = this.cursorCurrentX * 7.5;
    const cursorPitch = this.cursorCurrentY * 5.0;
    const cursorEyeX = this.cursorCurrentX * 0.45;
    const cursorEyeY = this.cursorCurrentY * 0.35;

    this.effectivePose = {
      yaw: clamp(this.currentPose.yaw + cursorYaw + (motionDelta?.yaw ?? 0), -30, 30),
      pitch: clamp(this.currentPose.pitch + cursorPitch + (motionDelta?.pitch ?? 0), -30, 30),
      roll: clamp(this.currentPose.roll + (motionDelta?.roll ?? 0), -30, 30),
      blinkLeft: clamp(Math.max(this.currentPose.blinkLeft, motionDelta?.blinkLeft ?? 0), 0, 1),
      blinkRight: clamp(Math.max(this.currentPose.blinkRight, motionDelta?.blinkRight ?? 0), 0, 1),
      eyeX: clamp(this.currentPose.eyeX + cursorEyeX + (motionDelta?.eyeX ?? 0), -1, 1),
      eyeY: clamp(this.currentPose.eyeY + cursorEyeY + (motionDelta?.eyeY ?? 0), -1, 1),
      mouthOpen: clamp(Math.max(this.currentPose.mouthOpen, motionDelta?.mouthOpen ?? 0), 0, 1),
      vowel: motionDelta?.vowel ?? this.currentPose.vowel,
      expression: motionDelta?.expression ?? this.currentPose.expression,
      browLift: clamp((this.currentPose.browLift ?? 0) + (motionDelta?.browLift ?? 0), -1, 1),
      breathing: clamp((this.currentPose.breathing ?? 0) + (motionDelta?.breathing ?? 0), 0, 1),
    };

    this.bus.applyRig25DPose(this.effectivePose);
    this.eyeBounce.step(dt, this.bus.get('ParamEyeLOpen'), this.bus.get('ParamEyeROpen'));
    this.physicsEngine?.step(dt, this.bus, this.visualOptions.physicsEnabled);
    this.applyDeformation();

    // Animate ambient moonlight motes in Midnight Piano mode
    if (this.moteLayer && this.moteLayer.visible) {
      for (const m of this.motes) {
        m.normY -= m.speedY * dt;
        if (m.normY < -0.05) m.normY = 1.05;
        const x = m.normX * this.width + Math.sin(this.elapsedSec * 0.7 + m.driftPhase) * m.driftAmp;
        const y = m.normY * this.height;
        m.sprite.position.set(x, y);
        m.sprite.alpha = m.baseAlpha * (0.65 + 0.35 * Math.sin(this.elapsedSec * 1.4 + m.driftPhase));
      }
    }
  };

  private applyDeformation(): void {
    if (!this.deformerTree || !this.bindings) return;
    const params = this.bus.snapshot();
    this.deformerTree.update(params);

    const eyeBounce = this.eyeBounce.sample();
    const eyeLOpen = params.ParamEyeLOpen;
    const eyeROpen = params.ParamEyeROpen;
    const blinkL = clamp(1 - eyeLOpen, 0, 1);
    const blinkR = clamp(1 - eyeROpen, 0, 1);
    const eyeX = params.ParamEyeBallX;
    const eyeY = params.ParamEyeBallY;
    const gazeMag = Math.hypot(eyeX, eyeY);
    const expr = this.effectivePose.expression;
    const vowel = this.effectivePose.vowel;
    const mouthOpen = params.ParamMouthOpenY;

    // Expression-responsive iris scale (strictly 1.0 at calm neutral)
    let exprIrisScale = 1.0;
    if (expr === 'surprised') exprIrisScale = 0.94;
    else if (expr === 'gentle_smile') exprIrisScale = 1.03;
    else if (expr === 'blush') exprIrisScale = 1.025;
    const exprIrisActive = Math.abs(exprIrisScale - 1.0) > 1e-4;

    // Warm Live2D eye-smile factor (strictly 0.0 at calm neutral)
    const eyeSmileBase =
      expr === 'gentle_smile' ? 1.0 : expr === 'blush' ? 0.65 : 0.0;
    const eyeSmile = eyeSmileBase * (1 - Math.max(blinkL, blinkR));

    const bounceActive =
      Math.abs(eyeBounce.irisScaleL - 1.0) > 1e-4 || Math.abs(eyeBounce.irisScaleR - 1.0) > 1e-4;
    const gazeAlphaBase =
      gazeMag > 0.015 || bounceActive || exprIrisActive
        ? clamp(
            Math.max(
              gazeMag > 0.015 ? (gazeMag - 0.015) / 0.12 : 0,
              bounceActive || exprIrisActive ? 0.9 : 0,
            ),
            0,
            1,
          )
        : 0;

    const canvasW = this.bindings.canvas_size.width;
    const canvasH = this.bindings.canvas_size.height;
    const gazeShiftMaxX = canvasW * GAZE_SHIFT_RATIO_X;
    const gazeShiftMaxY = canvasW * GAZE_SHIFT_RATIO_Y;

    const headCfg = this.bindings.deformer_tree.head_xy_warp;
    const yawNorm = clamp(params.ParamAngleX / (headCfg.yaw_max_deg || 26), -1, 1);
    const pitchNorm = clamp(params.ParamAngleY / (headCfg.pitch_max_deg || 20), -1, 1);
    const rollNorm = clamp(params.ParamAngleZ / (headCfg.roll_max_deg || 18), -1, 1);
    const chinY = this.deformerTree.getChinY();
    const hairBounceY = this.physicsEngine?.getHairBounceY() ?? 0;

    const eyeL = this.bindings.landmarks?.eye_l ?? { x: canvasW * 0.44, y: canvasH * 0.18 };
    const eyeR = this.bindings.landmarks?.eye_r ?? { x: canvasW * 0.60, y: canvasH * 0.18 };
    const headMicroOpts: HeadFacialMicroDeformOptions = {
      canvasWidth: canvasW,
      canvasHeight: canvasH,
      eyeL,
      eyeR,
      eyeX,
      eyeY,
      browLY: params.ParamBrowLY,
      browRY: params.ParamBrowRY,
      eyeSmile,
      expression: expr,
    };

    for (const part of this.runtimeParts) {
      const { def, buffers } = part;
      const role = def.role;

      // 1. Determine overlay visibility & opacity (strictly 0.0 at neutral for all overlays!)
      let targetAlpha = def.default_opacity;
      if (role === 'eye_gaze_patch_l' || role === 'iris_l') {
        const partialBlink = blinkL > 0.02 && blinkL < 0.85 ? smoothstep(0.02, 0.24, blinkL) : 0;
        const activeAlpha = Math.max(gazeAlphaBase, partialBlink);
        targetAlpha = activeAlpha * (1 - smoothstep(0.58, 0.90, blinkL));
      } else if (role === 'eye_gaze_patch_r' || role === 'iris_r') {
        const partialBlink = blinkR > 0.02 && blinkR < 0.85 ? smoothstep(0.02, 0.24, blinkR) : 0;
        const activeAlpha = Math.max(gazeAlphaBase, partialBlink);
        targetAlpha = activeAlpha * (1 - smoothstep(0.58, 0.90, blinkR));
      } else if (role === 'blink_l') {
        targetAlpha = blinkL <= 0.02 ? 0 : clamp((blinkL - 0.02) / 0.52, 0, 1);
      } else if (role === 'blink_r') {
        targetAlpha = blinkR <= 0.02 ? 0 : clamp((blinkR - 0.02) / 0.52, 0, 1);
      } else if (role === 'chin_shadow') {
        const headMotionMag = Math.abs(yawNorm) + Math.abs(pitchNorm);
        targetAlpha = headMotionMag <= 0.02 ? 0 : clamp((headMotionMag - 0.02) * 0.36, 0, 0.40);
      } else if (role === 'mouth_overlay') {
        targetAlpha = mouthOpen <= 0.04 ? 0 : clamp((mouthOpen - 0.04) / 0.35, 0, 1);
      } else if (role === 'smile_overlay') {
        targetAlpha = expr === 'gentle_smile' && mouthOpen < 0.25 ? 1 - mouthOpen * 3.0 : 0;
      } else if (role === 'blush_overlay') {
        if (expr === 'blush') targetAlpha = 1.0;
        else if (expr === 'gentle_smile') targetAlpha = 0.55;
        else if (expr === 'melancholic') targetAlpha = 0.4;
        else targetAlpha = 0;
      } else if (role === 'sad_overlay') {
        targetAlpha = expr === 'melancholic' ? (1 - Math.max(blinkL, blinkR)) : 0;
      } else if (role === 'surprised_overlay') {
        targetAlpha = expr === 'surprised' ? (1 - Math.max(blinkL, blinkR)) * 0.9 : 0;
      }

      targetAlpha = clamp(targetAlpha, 0, 1);
      part.mesh.alpha = targetAlpha;
      part.mesh.visible = targetAlpha > 0.002;
      if (!part.mesh.visible && !part.shadowMesh) {
        continue;
      }

      // 2. Transform every grid vertex through local part motion + hierarchical deformer tree
      const base = buffers.basePositions;
      const out = buffers.positions;
      const uvs = buffers.uvs;
      const vCount = base.length / 2;

      const chain = def.physics_param ? this.physicsEngine?.getChain(def.physics_param) : undefined;
      const hairParamVal = def.physics_param ? (params[def.physics_param as keyof typeof params] ?? 0) : 0;
      const hasPhysicsBend = Boolean(chain && Math.abs(hairParamVal) > 1e-5);
      const maxBendPx = role === 'back_hair' ? canvasW * 0.036 : canvasW * 0.042;
      const isSideHair = role === 'side_hair_l' || role === 'side_hair_r';
      const isBackHair = role === 'back_hair';

      // Vowel shape scaling factors for MouthOverlay
      let mouthScaleX = 1.0;
      let mouthScaleY = 1.0;
      if (role === 'mouth_overlay' && mouthOpen > 0.04) {
        mouthScaleY = 0.55 + mouthOpen * 0.55;
        if (vowel === 'a') { mouthScaleX = 1.08; mouthScaleY *= 1.06; }
        else if (vowel === 'i') { mouthScaleX = 1.24; mouthScaleY *= 0.62; }
        else if (vowel === 'u') { mouthScaleX = 0.72; mouthScaleY *= 0.82; }
        else if (vowel === 'e') { mouthScaleX = 1.18; mouthScaleY *= 0.84; }
        else if (vowel === 'o') { mouthScaleX = 0.88; mouthScaleY *= 1.08; }
      }

      const pivX = def.pivot.x;
      const pivY = def.pivot.y;
      const irisScale =
        role === 'iris_l'
          ? eyeBounce.irisScaleL * exprIrisScale
          : role === 'iris_r'
            ? eyeBounce.irisScaleR * exprIrisScale
            : 1.0;

      for (let i = 0; i < vCount; i++) {
        let vx = base[i * 2];
        let vy = base[i * 2 + 1];
        const uCoord = uvs[i * 2];
        const vCoord = uvs[i * 2 + 1];

        // Localized eyebrow mobility, Live2D eye-smile, and eye-socket gaze micro-follow on HeadUnified
        if (role === 'head_unified') {
          const micro = evaluateHeadFacialMicroDeform(vx, vy, headMicroOpts);
          vx = micro.x;
          vy = micro.y;
        }

        // Physical eyelid closing + Live2D eye-smile crescent lift on EyeGazePatchL/R
        if (role === 'eye_gaze_patch_l' || role === 'eye_gaze_patch_r') {
          const b = role === 'eye_gaze_patch_l' ? blinkL : blinkR;
          if (b > 0.01) {
            const lidY = def.bbox.y + def.bbox.height * 0.74;
            const closeT = smoothstep(0.0, 0.85, b);
            const upperLidW = 1 - smoothstep(0.55, 0.96, vCoord);
            vy = lerp(vy, lidY + (vy - lidY) * 0.16, closeT * upperLidW);
          }
          if (eyeSmile > 1e-4 && vCoord > 0.52) {
            const arch = Math.cos((uCoord - 0.5) * Math.PI);
            const lowerW = smoothstep(0.52, 0.88, vCoord);
            vy -= eyeSmile * def.bbox.height * 0.12 * arch * lowerW;
          }
          if (gazeMag > 0.015) {
            vx += eyeX * gazeShiftMaxX * 0.14;
            vy -= eyeY * gazeShiftMaxY * 0.14;
          }
        }

        // Expressive 2.2x iris gaze + sparkle/expression scale + physical blink follow inside AlphaMask
        if (role === 'iris_l' || role === 'iris_r') {
          const b = role === 'iris_l' ? blinkL : blinkR;
          if (Math.abs(irisScale - 1.0) > 1e-4) {
            vx = pivX + (vx - pivX) * irisScale;
            vy = pivY + (vy - pivY) * irisScale;
          }
          vx += eyeX * gazeShiftMaxX;
          vy -= eyeY * gazeShiftMaxY;
          if (b > 0.01) {
            const lidY = def.bbox.y + def.bbox.height * 0.74;
            const closeT = smoothstep(0.0, 0.85, b);
            vy = lerp(vy, lidY + (vy - lidY) * 0.25, closeT * 0.65);
          }
          if (eyeSmile > 1e-4) {
            vy -= eyeSmile * def.bbox.height * 0.045;
          }
        }

        // Physical curved eyelid closing on BlinkOverlayL/R (strictly inside eye socket, never over bangs!)
        if ((role === 'blink_l' || role === 'blink_r') && targetAlpha > 0.01) {
          const b = role === 'blink_l' ? blinkL : blinkR;
          const openProgress = 1 - b;
          const arch = Math.cos((uCoord - 0.5) * Math.PI);
          const lidPin = smoothstep(0.15, 0.55, vCoord);
          // Squeeze strictly inward toward eye center (pulls top edge away from bangs, exact 1.0 at b = 1.0)
          const squeeze = lerp(0.86, 1.0, b);
          vy = pivY + (vy - pivY) * squeeze;
          vy += openProgress * def.bbox.height * 0.05 * arch * lidPin;
        }

        // ChinShadow slides across the neck cylinder under the chin on Yaw/Pitch
        if (role === 'chin_shadow' && targetAlpha > 0.002) {
          vx += yawNorm * headCfg.yaw_shift_px * 0.32;
          vy += -pitchNorm * headCfg.pitch_shift_px * 0.18 + Math.abs(yawNorm) * 4.0;
        }

        // Vowel mouth shaping around mouth pivot
        if (role === 'mouth_overlay' && mouthOpen > 0.04) {
          vx = pivX + (vx - pivX) * mouthScaleX;
          vy = pivY + (vy - pivY) * mouthScaleY;
        }

        // Temple-anchored SideHairL/R:
        //  - Roots (v = 0..0.15) pinned 100% to HeadXYWarp at temple with subtle near/far perspective X-shift
        //  - Lower strand (v > 0.15) smoothly transitions into curved pendulum swing + augmented hair bounce
        if (isSideHair) {
          const rootAnchor = 1 - smoothstep(0.15, 0.36, vCoord);
          if (Math.abs(yawNorm) > 1e-5) {
            const sideSign = role === 'side_hair_l' ? -1 : 1;
            const farTuck = sideSign * yawNorm > 0 ? -sideSign * Math.abs(yawNorm) * 5.2 : sideSign * Math.abs(yawNorm) * 2.2;
            vx += farTuck * (0.45 + 0.55 * rootAnchor);
          }
          if (vCoord > 0.15) {
            const strandT = (vCoord - 0.15) / 0.85;
            const swayWeight = smoothstep(0.15, 0.34, vCoord);
            if (hasPhysicsBend && chain) {
              const bend = chain.sampleBend(strandT) * swayWeight;
              vx += bend * maxBendPx;
              vy += Math.abs(bend) * maxBendPx * 0.10 * strandT;
            }
            if (Math.abs(hairBounceY) > 1e-4) {
              vy += hairBounceY * canvasH * 0.0045 * swayWeight * strandT;
            }
            if (Math.abs(rollNorm) > 1e-5) {
              vy += Math.abs(rollNorm) * canvasW * 0.004 * swayWeight * strandT;
            }
          }
        } else if (hasPhysicsBend && chain) {
          // Multi-point curved pendulum mesh bend
          // For BackHair, keep upper crown (vy <= chinY) 100% locked with zero physics detachment
          const crownMask = isBackHair ? smoothstep(chinY, chinY + 180, vy) : 1.0;
          if (crownMask > 1e-4) {
            const bend = chain.sampleBend(vCoord) * crownMask;
            vx += bend * maxBendPx;
            vy += Math.abs(bend) * maxBendPx * 0.08 * vCoord * crownMask;
            if (Math.abs(hairBounceY) > 1e-4) {
              vy += hairBounceY * canvasH * 0.0038 * vCoord * crownMask;
            }
          }
        }

        // Hierarchical Live2D Deformer Tree evaluation (exact identity at neutral!)
        const warped = this.deformerTree.transformVertex(
          vx,
          vy,
          def.deformer_parent,
          def.depth_z,
          vCoord,
        );
        out[i * 2] = warped.x;
        out[i * 2 + 1] = warped.y;
      }

      const posAttr = part.geometry.getAttribute('aPosition');
      posAttr.buffer.update();

      // Subtle contact shadow under swaying SideHairL/R (0 at neutral so neutral SSIM stays lossless!)
      if (part.shadowMesh && part.shadowPositions && part.shadowGeometry) {
        const swayMag = Math.abs(hairParamVal) + Math.abs(params.ParamAngleX) / 30;
        const shadowAlpha = swayMag > 0.02 ? (def.contact_shadow_alpha ?? 0.14) * clamp(swayMag * 2.5, 0, 1) : 0;
        part.shadowMesh.alpha = shadowAlpha;
        part.shadowMesh.visible = shadowAlpha > 0.002;
        if (part.shadowMesh.visible) {
          const offX = role === 'side_hair_l' ? 7 : -7;
          const offY = 5;
          for (let i = 0; i < vCount; i++) {
            part.shadowPositions[i * 2] = out[i * 2] + offX;
            part.shadowPositions[i * 2 + 1] = out[i * 2 + 1] + offY;
          }
          part.shadowGeometry.getAttribute('aPosition').buffer.update();
        }
      }
    }

    // Sync AlphaMask geometries to their deformed sclera backing meshes
    for (const part of this.runtimeParts) {
      if (!part.maskEntry) continue;
      const src = this.partMap.get(part.maskEntry.sourcePartId);
      if (!src) continue;
      part.maskEntry.positions.set(src.buffers.positions);
      part.maskEntry.geometry.getAttribute('aPosition').buffer.update();
    }
  }
}

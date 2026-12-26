import {
  Application,
  Container,
  FillGradient,
  Graphics,
  Ticker,
  extensions,
} from 'pixi.js';
import {
  Live2DModel,
  Live2DPlugin,
  MotionPriority,
  configureCubismSDK,
  type CubismInternalModel,
} from 'untitled-pixi-live2d-engine/cubism';
import {
  createDefaultRig25DPose,
  createDefaultVisualOptions,
  type Rig25DPose,
  type Rig25DVisualOptions,
  type SetPoseOptions,
} from '../rig25d/types';
import { mapPoseToCubismParams } from './paramMapper';
import type {
  AvatarModelId,
  Live2DCubismDebugInfo,
  NativeMotionGroupInfo,
} from './types';

interface AmbientParticle {
  x: number;
  y: number;
  radius: number;
  speedY: number;
  driftAmp: number;
  driftFreq: number;
  phase: number;
  alpha: number;
}

interface LoadModelMeta {
  modelId: AvatarModelId;
  modelName: string;
}

type CubismPhysicsLike = NonNullable<CubismInternalModel['physics']>;

let cubismEngineBootstrapped = false;

function ensureCubismEngineBootstrapped(): void {
  if (cubismEngineBootstrapped) return;
  extensions.add(Live2DPlugin);
  configureCubismSDK({ memorySizeMB: 32 });
  Live2DModel.registerTicker(Ticker);
  cubismEngineBootstrapped = true;
}

function assertCubismCoreLoaded(): void {
  const core = (
    globalThis as unknown as { Live2DCubismCore?: unknown }
  ).Live2DCubismCore;
  if (!core) {
    throw new Error(
      'Live2DCubismCore WebAssembly runtime is not loaded. Verify /live2d/live2dcubismcore.min.js is included in index.html.',
    );
  }
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export class Live2DCubismStage {
  private app: Application | null = null;
  private container: HTMLElement | null = null;
  private bgLayer = new Container();
  private modelLayer = new Container();
  private fxLayer = new Container();
  private bgGraphics = new Graphics();
  private rimGraphics = new Graphics();
  private particleGraphics = new Graphics();

  private model: Live2DModel<CubismInternalModel> | null = null;
  private modelPhysics: CubismPhysicsLike | null = null;
  private paramIndexMap = new Map<string, number>();
  private lastAppliedParams: Record<string, number> = {};

  private modelId: AvatarModelId = 'kazusa_live2d';
  private modelName = 'Touma Kazusa';
  private availableMotions: NativeMotionGroupInfo[] = [];
  private availableExpressions: string[] = [];
  private activeNativeMotionGroup: string | null = null;
  private activeNativeExpression: string | null = null;

  private viewportWidth = 1280;
  private viewportHeight = 720;
  private ready = false;
  private destroyed = false;

  private currentPose: Rig25DPose = createDefaultRig25DPose();
  private visualOptions: Rig25DVisualOptions =
    createDefaultVisualOptions('piano');
  private suppressAutoMotions = false;

  private cursorEnabled = false;
  private cursorTarget = { x: 0, y: 0 };
  private cursorSmoothed = { x: 0, y: 0 };

  private particles: AmbientParticle[] = [];
  private elapsedSec = 0;
  private lastModelUpdateMs = 0;

  private tickerCallback: ((ticker: Ticker) => void) | null = null;

  public async init(
    container: HTMLElement,
    initialModelSource: string | File[],
    meta: LoadModelMeta = {
      modelId: 'kazusa_live2d',
      modelName: 'Touma Kazusa',
    },
  ): Promise<void> {
    assertCubismCoreLoaded();
    ensureCubismEngineBootstrapped();

    this.container = container;
    const rect = container.getBoundingClientRect();
    this.viewportWidth = Math.max(320, Math.round(rect.width || 1280));
    this.viewportHeight = Math.max(240, Math.round(rect.height || 720));

    const app = new Application();
    await app.init({
      width: this.viewportWidth,
      height: this.viewportHeight,
      backgroundAlpha: 0,
      antialias: true,
      autoDensity: true,
      resolution: Math.max(window.devicePixelRatio || 1, 2),
      preserveDrawingBuffer: true,
      preference: 'webgl',
    });

    if (this.destroyed) {
      app.destroy(true, { children: true });
      return;
    }

    this.app = app;
    const canvas = app.canvas;
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    container.innerHTML = '';
    container.appendChild(canvas);

    this.bgLayer.addChild(this.bgGraphics);
    this.bgLayer.addChild(this.rimGraphics);
    this.fxLayer.addChild(this.particleGraphics);

    app.stage.addChild(this.bgLayer);
    app.stage.addChild(this.modelLayer);
    app.stage.addChild(this.fxLayer);

    this.initParticles();
    this.redrawBackground();

    this.tickerCallback = (ticker: Ticker) => {
      const dtSec = Math.min(ticker.deltaMS / 1000, 0.05);
      this.elapsedSec += dtSec;

      // Smooth cursor look-at interpolation
      const followRate = 1 - Math.exp(-8 * dtSec);
      const tx = this.cursorEnabled ? this.cursorTarget.x : 0;
      const ty = this.cursorEnabled ? this.cursorTarget.y : 0;
      this.cursorSmoothed.x = lerp(this.cursorSmoothed.x, tx, followRate);
      this.cursorSmoothed.y = lerp(this.cursorSmoothed.y, ty, followRate);

      // Update ambient particles
      this.updateParticles(dtSec);

      // Sync active motion indicator when a one-shot motion finishes
      if (this.activeNativeMotionGroup && !this.isUserMotionActive()) {
        this.activeNativeMotionGroup = null;
      }
    };
    app.ticker.add(this.tickerCallback);

    await this.loadModel(initialModelSource, meta);
  }

  public async loadModel(
    source: string | File[],
    meta: LoadModelMeta,
  ): Promise<void> {
    assertCubismCoreLoaded();
    if (!this.app || this.destroyed) return;

    this.unloadCurrentModel();

    const loaded = (await Live2DModel.from(source as unknown as string, {
      autoInteract: false,
      autoUpdate: true,
    })) as Live2DModel<CubismInternalModel>;

    if (this.destroyed || !this.app) {
      loaded.destroy({ children: true, texture: true });
      return;
    }

    this.model = loaded;
    this.modelId = meta.modelId;
    this.modelName = meta.modelName;
    this.activeNativeMotionGroup = null;
    this.activeNativeExpression = null;

    const internal = loaded.internalModel;
    this.indexModelParameters(internal);
    this.discoverMotionsAndExpressions(internal);

    // Detach native physics so we evaluate it INSIDE beforeModelUpdate AFTER setting face/head parameters!
    this.modelPhysics = internal.physics ?? null;
    internal.physics = undefined;

    // Disable Cubism's autonomous random eye blink so our tracking / Pose Lab blink is exact
    internal.eyeBlink = undefined;

    // Hook into beforeModelUpdate (runs right before coreModel.update())
    internal.on('beforeModelUpdate', this.handleBeforeModelUpdate);

    // Enable click hit-area handling
    loaded.on('hit', (hitAreas: string[]) => {
      this.handleHitAreas(hitAreas);
    });

    loaded.anchor.set(0.5, 0.34);
    this.modelLayer.addChild(loaded);
    this.layoutModel();

    this.ready = true;
    this.lastModelUpdateMs = performance.now();

    // Apply initial pose immediately so first rendered frame matches current studio state
    this.applyParametersToCore(0.016);
    internal.coreModel.update();
    this.app.renderer.render(this.app.stage);
  }

  private unloadCurrentModel(): void {
    this.ready = false;
    this.paramIndexMap.clear();
    this.lastAppliedParams = {};
    this.availableMotions = [];
    this.availableExpressions = [];
    this.activeNativeMotionGroup = null;
    this.activeNativeExpression = null;

    if (this.model) {
      const internal = this.model.internalModel;
      if (internal) {
        internal.off('beforeModelUpdate', this.handleBeforeModelUpdate);
        if (this.modelPhysics && !internal.physics) {
          internal.physics = this.modelPhysics;
        }
      }
      this.modelLayer.removeChild(this.model);
      this.model.destroy({ children: true, texture: true });
      this.model = null;
    }
    this.modelPhysics = null;
  }

  private indexModelParameters(internal: CubismInternalModel): void {
    this.paramIndexMap.clear();
    const core = internal.coreModel;
    const count = core.getParameterCount();
    for (let i = 0; i < count; i++) {
      const handle = core.getParameterId(i);
      const idStr = handle?.getString?.()?.s;
      if (idStr) {
        this.paramIndexMap.set(idStr, i);
      }
    }
  }

  private discoverMotionsAndExpressions(internal: CubismInternalModel): void {
    const motionsObj = internal.settings?.motions ?? {};
    this.availableMotions = Object.entries(motionsObj)
      .filter(([, list]) => Array.isArray(list) && list.length > 0)
      .map(([group, list]) => ({ group, count: list.length }));

    const exprList = internal.settings?.expressions ?? [];
    this.availableExpressions = exprList
      .map((entry, idx) => {
        const record = entry as unknown as {
          Name?: string;
          name?: string;
          File?: string;
        };
        return record.Name ?? record.name ?? `Expr_${idx + 1}`;
      })
      .filter((name): name is string => Boolean(name));
  }

  private isUserMotionActive(): boolean {
    const internal = this.model?.internalModel;
    if (!internal) return false;
    const mm = internal.motionManager;
    if (!mm || mm.isFinished()) return false;
    const currentGroup = mm.state.currentGroup;
    if (!currentGroup) return false;
    const idleGroup = mm.groups.idle;
    return currentGroup !== idleGroup;
  }

  private handleBeforeModelUpdate = (): void => {
    const nowMs = performance.now();
    const dtSec = clamp((nowMs - this.lastModelUpdateMs) / 1000, 0.001, 0.05);
    this.lastModelUpdateMs = nowMs;
    this.applyParametersToCore(dtSec);
  };

  private applyParametersToCore(dtSec: number): void {
    const internal = this.model?.internalModel;
    if (!internal) return;
    const core = internal.coreModel;

    const cursorOffset =
      !this.suppressAutoMotions && this.cursorEnabled
        ? this.cursorSmoothed
        : undefined;
    const mapped = mapPoseToCubismParams(this.currentPose, cursorOffset);
    this.lastAppliedParams = mapped;

    const userMotionPlaying =
      !this.suppressAutoMotions && this.isUserMotionActive();
    const hasNativeExpression = this.activeNativeExpression !== null;

    // When a native one-shot motion (e.g. TapBody) is playing, preserve its body/head choreography
    // while keeping eyes and mouth responsive. When a native .exp3.json expression is active,
    // let it own smile/cheek/brow/mouthForm unless in deterministic Pose Lab mode.
    const expressionOwnedIds = new Set([
      'ParamEyeLSmile',
      'ParamEyeRSmile',
      'ParamMouthForm',
      'ParamCheek',
      'ParamBrowLY',
      'ParamBrowRY',
    ]);
    const bodyHeadIds = new Set([
      'ParamAngleX',
      'ParamAngleY',
      'ParamAngleZ',
      'ParamBodyAngleX',
      'ParamBodyAngleY',
      'ParamBodyAngleZ',
    ]);

    for (const [paramId, value] of Object.entries(mapped)) {
      const idx = this.paramIndexMap.get(paramId);
      if (idx === undefined) continue;

      if (hasNativeExpression && !this.suppressAutoMotions && expressionOwnedIds.has(paramId)) {
        continue;
      }

      const weight =
        userMotionPlaying && bodyHeadIds.has(paramId) ? 0.25 : 1.0;
      core.setParameterValueByIndex(idx, value, weight);
    }

    // Evaluate real Live2D Cubism .physics3.json AFTER setting head/body parameters!
    if (this.visualOptions.physicsEnabled && this.modelPhysics) {
      this.modelPhysics.evaluate(core, dtSec);
    }
  }

  public setPose(pose: Rig25DPose, options: SetPoseOptions = {}): void {
    this.currentPose = { ...pose };

    if (!this.model || !this.app || !this.ready) return;

    if (options.immediate) {
      this.suppressAutoMotions = true;
      this.cursorEnabled = false;
      this.cursorTarget = { x: 0, y: 0 };
      this.cursorSmoothed = { x: 0, y: 0 };
      this.model.stopMotions();
      this.activeNativeMotionGroup = null;

      // Step Cubism Core + Physics deterministically so Pose Lab & QA screenshots match exact parameters
      const internal = this.model.internalModel;
      const now = performance.now();
      for (let step = 0; step < 3; step++) {
        internal.update(16, now + step * 16);
      }
      this.app.renderer.render(this.app.stage);
    } else {
      this.suppressAutoMotions = false;
    }
  }

  public setCursorLookAt(normX: number, normY: number, enabled: boolean): void {
    this.cursorEnabled = enabled && !this.suppressAutoMotions;
    this.cursorTarget.x = clamp(normX, -1, 1);
    this.cursorTarget.y = clamp(normY, -1, 1);
  }

  public async playNativeMotion(
    group: string,
    index?: number,
  ): Promise<boolean> {
    if (!this.model || !this.ready) return false;
    this.suppressAutoMotions = false;
    this.activeNativeMotionGroup = group;
    try {
      const started = await this.model.motion(
        group,
        index,
        MotionPriority.FORCE,
      );
      if (!started) {
        this.activeNativeMotionGroup = null;
      }
      return started;
    } catch {
      this.activeNativeMotionGroup = null;
      return false;
    }
  }

  public stopNativeMotion(): void {
    if (!this.model) return;
    this.model.stopMotions();
    this.activeNativeMotionGroup = null;
  }

  public async setNativeExpression(name?: string | null): Promise<boolean> {
    if (!this.model || !this.ready) return false;
    const exprManager =
      this.model.internalModel?.motionManager?.expressionManager;
    if (!name) {
      exprManager?.resetExpression();
      this.activeNativeExpression = null;
      return true;
    }
    try {
      const ok = await this.model.expression(name);
      if (ok) {
        this.activeNativeExpression = name;
      }
      return ok;
    } catch {
      return false;
    }
  }

  public triggerTapAt(canvasLocalX: number, canvasLocalY: number): boolean {
    if (!this.model || !this.ready || this.suppressAutoMotions) return false;
    const hitAreas = this.model.hitTest(canvasLocalX, canvasLocalY);
    if (hitAreas.length > 0) {
      this.handleHitAreas(hitAreas);
      return true;
    }
    return false;
  }

  private handleHitAreas(hitAreas: string[]): void {
    if (this.availableMotions.length === 0) return;
    const lowerAreas = hitAreas.map((h) => h.toLowerCase());
    const matched =
      this.availableMotions.find((m) =>
        lowerAreas.some(
          (area) =>
            m.group.toLowerCase().includes(area) ||
            area.includes(m.group.toLowerCase()),
        ),
      ) ??
      this.availableMotions.find((m) =>
        m.group.toLowerCase().includes('tap'),
      ) ??
      this.availableMotions.find((m) => m.group.toLowerCase() !== 'idle');

    if (matched) {
      void this.playNativeMotion(matched.group);
    }
  }

  public getAvailableMotions(): NativeMotionGroupInfo[] {
    return this.availableMotions.map((m) => ({ ...m }));
  }

  public getAvailableExpressions(): string[] {
    return [...this.availableExpressions];
  }

  public getActiveNativeMotion(): string | null {
    return this.activeNativeMotionGroup;
  }

  public getActiveNativeExpression(): string | null {
    return this.activeNativeExpression;
  }

  public setVisualOptions(partial: Partial<Rig25DVisualOptions>): void {
    const prevBg = this.visualOptions.backgroundMode;
    const prevRim = this.visualOptions.rimIntensity;
    this.visualOptions = {
      ...this.visualOptions,
      ...partial,
    };

    if (
      this.visualOptions.backgroundMode !== prevBg ||
      this.visualOptions.rimIntensity !== prevRim
    ) {
      this.redrawBackground();
    }

    this.fxLayer.visible =
      this.visualOptions.backgroundMode === 'piano' &&
      this.visualOptions.particlesEnabled;

    this.layoutModel();

    if (this.app && this.ready && this.suppressAutoMotions) {
      this.app.renderer.render(this.app.stage);
    }
  }

  public resize(width: number, height: number): void {
    const w = Math.max(320, Math.round(width));
    const h = Math.max(240, Math.round(height));
    this.viewportWidth = w;
    this.viewportHeight = h;

    if (this.app) {
      this.app.renderer.resize(w, h);
    }

    this.redrawBackground();
    this.layoutModel();
    this.initParticles();

    if (this.app && this.ready && this.suppressAutoMotions) {
      this.app.renderer.render(this.app.stage);
    }
  }

  private layoutModel(): void {
    if (!this.model) return;
    const internal = this.model.internalModel;
    const origW = Math.max(1, internal?.originalWidth || 1000);
    const origH = Math.max(1, internal?.originalHeight || 1600);

    // VTuber upper-body / bust framing by default (full-body Live2D models framed head-to-waist)
    const targetHeightRatio = 1.48;
    const scaleByH = (this.viewportHeight * targetHeightRatio) / origH;
    const scaleByW = (this.viewportWidth * 1.15) / origW;
    const baseScale = Math.min(scaleByH, scaleByW);

    const scale = baseScale * this.visualOptions.zoom;
    this.model.scale.set(scale);
    this.model.position.set(
      this.viewportWidth * 0.5 + this.visualOptions.panX,
      this.viewportHeight * 0.49 + this.visualOptions.panY,
    );
  }

  private redrawBackground(): void {
    const w = this.viewportWidth;
    const h = this.viewportHeight;
    this.bgGraphics.clear();
    this.rimGraphics.clear();

    if (this.visualOptions.backgroundMode === 'transparent') {
      return;
    }

    if (this.visualOptions.backgroundMode === 'chroma') {
      this.bgGraphics.rect(0, 0, w, h).fill({ color: 0x00ff00, alpha: 1 });
      return;
    }

    // Midnight Piano concert-hall gradient + #7A8CFF rim aura
    const grad = new FillGradient(0, 0, 0, h);
    grad.addColorStop(0, 0x070b18);
    grad.addColorStop(0.52, 0x0e1630);
    grad.addColorStop(1, 0x151e3d);
    this.bgGraphics.rect(0, 0, w, h).fill(grad);

    const rimAlpha = clamp(this.visualOptions.rimIntensity, 0, 1) * 0.28;
    if (rimAlpha > 0.005) {
      const cx = w * 0.5 + this.visualOptions.panX * 0.35;
      const cy = h * 0.42 + this.visualOptions.panY * 0.35;
      const rOuter = Math.min(w, h) * 0.52;
      this.rimGraphics
        .circle(cx, cy, rOuter)
        .fill({ color: 0x7a8cff, alpha: rimAlpha * 0.45 });
      this.rimGraphics
        .circle(cx, cy - rOuter * 0.08, rOuter * 0.62)
        .fill({ color: 0x4fd0e8, alpha: rimAlpha * 0.28 });
    }
  }

  private initParticles(): void {
    const count = 24;
    this.particles = [];
    for (let i = 0; i < count; i++) {
      this.particles.push({
        x: Math.random() * this.viewportWidth,
        y: Math.random() * this.viewportHeight,
        radius: 1.2 + Math.random() * 2.2,
        speedY: 7 + Math.random() * 14,
        driftAmp: 12 + Math.random() * 24,
        driftFreq: 0.4 + Math.random() * 0.7,
        phase: Math.random() * Math.PI * 2,
        alpha: 0.14 + Math.random() * 0.32,
      });
    }
  }

  private updateParticles(dtSec: number): void {
    this.particleGraphics.clear();
    if (
      this.visualOptions.backgroundMode !== 'piano' ||
      !this.visualOptions.particlesEnabled
    ) {
      return;
    }

    const w = this.viewportWidth;
    const h = this.viewportHeight;

    for (const p of this.particles) {
      p.y -= p.speedY * dtSec;
      if (p.y < -12) {
        p.y = h + 12;
        p.x = Math.random() * w;
      }
      const drawX =
        p.x + Math.sin(this.elapsedSec * p.driftFreq + p.phase) * p.driftAmp;
      const pulse = 0.65 + 0.35 * Math.sin(this.elapsedSec * 1.6 + p.phase);
      this.particleGraphics
        .circle(drawX, p.y, p.radius)
        .fill({ color: 0x9cb4ff, alpha: p.alpha * pulse });
    }
  }

  public getDebugInfo(): Live2DCubismDebugInfo {
    const internal = this.model?.internalModel;
    const core = internal?.coreModel;
    const drawableCount = core ? core.getDrawableCount() : 0;
    const parameterCount = core ? core.getParameterCount() : 0;

    return {
      ready: this.ready,
      engine: 'live2d-cubism',
      mode: 'live2d-cubism',
      modelId: this.modelId,
      modelName: this.modelName,
      layerCount: drawableCount,
      parameterCount,
      drawableCount,
      canvasWidth: Math.round(internal?.originalWidth ?? this.viewportWidth),
      canvasHeight: Math.round(internal?.originalHeight ?? this.viewportHeight),
      ingestionMode: 'live2d-cubism4',
      pose: { ...this.currentPose },
      parameters: { ...this.lastAppliedParams },
      motions: this.getAvailableMotions(),
      expressions: this.getAvailableExpressions(),
    };
  }

  public destroy(): void {
    this.destroyed = true;
    this.unloadCurrentModel();

    if (this.app) {
      if (this.tickerCallback) {
        this.app.ticker.remove(this.tickerCallback);
        this.tickerCallback = null;
      }
      this.app.destroy(true, { children: true });
      this.app = null;
    }

    if (this.container) {
      this.container.innerHTML = '';
      this.container = null;
    }
  }
}

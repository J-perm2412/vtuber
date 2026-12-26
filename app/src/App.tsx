import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  isValidBindingsJson,
  type Live2DModelDescriptor,
} from './adapters/live2dAdapter';
import {
  Live2DCubismStage,
  extractLive2DFilesFromZip,
  getBuiltInAvatarModel,
  isBuiltInAvatarModelId,
  prepareDroppedLive2DFiles,
  type AvatarModelId,
  type BuiltInAvatarModelId,
  type Live2DCubismDebugInfo,
  type NativeMotionGroupInfo,
  type StageEngineType,
} from './live2d';
import { Rig25DStage } from './rig25d/Rig25DStage';
import {
  QA_POSE_PRESETS,
  type BindingsData,
  type MotionPresetId,
  type Rig25DDebugInfo,
  type Rig25DPose,
} from './rig25d/types';
import { AudioLipSyncDriver } from './tracking/audioLipSync';
import { DemoTrackingDriver } from './tracking/demoDriver';
import { MediaPipeFaceTracker } from './tracking/faceTracker';
import { clamp, computeIdleBreathing } from './tracking/headRotation';
import { Rig25DPoseFilter } from './tracking/oneEuroFilter';
import {
  createNeutralRig25DPose,
  isNamedPosePreset,
  type BackgroundMode,
  type ExpressionPreset,
  type NamedPosePreset,
  type TrackingMode,
} from './tracking/types';
import {
  ControlPanel,
  type ControlTab,
  type StudioControlsState,
} from './ui/ControlPanel';
import { DropOverlay } from './ui/DropOverlay';
import {
  buildObsBrowserSourceUrl,
  DEFAULT_CAMERA_PRESET,
  EXPRESSION_OPTIONS,
  loadCustomCameraPresets,
  parseInitialModelId,
  parseInitialQueryConfig,
  saveCustomCameraPresets,
  type CameraFraming,
  type CameraPresetItem,
} from './ui/presets';
import { TopBar, type StudioTelemetry } from './ui/TopBar';

export type StageDebugInfo = Live2DCubismDebugInfo | Rig25DDebugInfo;

export interface VtuberDebugState {
  ready: boolean;
  engine: StageEngineType;
  modelId: AvatarModelId;
  mode: TrackingMode;
  backgroundMode: BackgroundMode;
  hudVisible: boolean;
  pose: Rig25DPose;
  rigInfo: StageDebugInfo | null;
}

export interface VtuberDebugApi {
  setPose: (pose: Partial<Rig25DPose> | NamedPosePreset) => void;
  switchModel: (id: BuiltInAvatarModelId) => Promise<void>;
  playMotion: (groupOrId: string, index?: number) => Promise<boolean> | void;
  setExpression: (name: string | null) => Promise<boolean>;
  setBackground: (mode: BackgroundMode) => void;
  setHudVisible: (visible: boolean) => void;
  setCamera: (opts: Partial<CameraFraming>) => void;
  getState: () => VtuberDebugState;
}

declare global {
  interface Window {
    __VTUBER_DEBUG__?: VtuberDebugApi;
  }
}

const DEFAULT_25D_RIG_URL = '/character/bindings.json';

const HOTKEY_TO_EXPRESSION: Record<string, ExpressionPreset> = {
  '1': 'calm',
  '2': 'gentle_smile',
  '3': 'blush',
  '4': 'melancholic',
  '5': 'surprised',
  '0': 'calm',
};

const VALID_25D_MOTIONS = new Set<string>([
  'nod_greet',
  'shy_tilt',
  'happy_bounce',
  'sigh',
  'look_around',
]);

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  return (
    tag === 'input' ||
    tag === 'textarea' ||
    tag === 'select' ||
    target.isContentEditable
  );
}

function clampCameraFraming(framing: CameraFraming): CameraFraming {
  return {
    zoom: clamp(framing.zoom, 0.5, 2.4),
    panX: clamp(framing.panX, -650, 650),
    panY: clamp(framing.panY, -650, 650),
  };
}

interface WebkitFileSystemEntryLike {
  isFile: boolean;
  isDirectory: boolean;
  fullPath: string;
  file?: (cb: (file: File) => void, errCb?: (err: unknown) => void) => void;
  createReader?: () => {
    readEntries: (
      cb: (entries: WebkitFileSystemEntryLike[]) => void,
      errCb?: (err: unknown) => void,
    ) => void;
  };
}

async function readEntryRecursively(
  entry: WebkitFileSystemEntryLike,
  out: File[],
): Promise<void> {
  if (entry.isFile && entry.file) {
    const file = await new Promise<File | null>((resolve) => {
      entry.file?.(
        (f) => resolve(f),
        () => resolve(null),
      );
    });
    if (file) {
      const rel = entry.fullPath.replace(/^\/+/, '');
      if (rel && !file.webkitRelativePath) {
        Object.defineProperty(file, 'webkitRelativePath', {
          value: rel,
          writable: false,
          configurable: true,
          enumerable: true,
        });
      }
      out.push(file);
    }
    return;
  }

  if (entry.isDirectory && entry.createReader) {
    const reader = entry.createReader();
    const readBatch = (): Promise<WebkitFileSystemEntryLike[]> =>
      new Promise((resolve) => {
        reader.readEntries(
          (entries) => resolve(entries),
          () => resolve([]),
        );
      });
    let batch = await readBatch();
    while (batch.length > 0) {
      for (const child of batch) {
        await readEntryRecursively(child, out);
      }
      batch = await readBatch();
    }
  }
}

async function collectDroppedFiles(dataTransfer: DataTransfer): Promise<File[]> {
  const items = dataTransfer.items;
  if (items && items.length > 0) {
    const entries: WebkitFileSystemEntryLike[] = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i] as DataTransferItem & {
        webkitGetAsEntry?: () => WebkitFileSystemEntryLike | null;
      };
      const entry = item.webkitGetAsEntry?.();
      if (entry) entries.push(entry);
    }
    if (entries.some((e) => e.isDirectory)) {
      const collected: File[] = [];
      for (const entry of entries) {
        await readEntryRecursively(entry, collected);
      }
      if (collected.length > 0) return collected;
    }
  }
  return Array.from(dataTransfer.files ?? []);
}

export function App() {
  const initialQuery = useMemo(
    () =>
      parseInitialQueryConfig(
        typeof window !== 'undefined' ? window.location.search : '',
      ),
    [],
  );

  const initialModelId = useMemo<BuiltInAvatarModelId>(
    () =>
      parseInitialModelId(
        typeof window !== 'undefined' ? window.location.search : '',
      ),
    [],
  );

  const initialModelMeta = useMemo(
    () => getBuiltInAvatarModel(initialModelId),
    [initialModelId],
  );

  const isDebugQuery = useMemo(() => {
    if (typeof window === 'undefined') return false;
    const rawDebug = new URLSearchParams(window.location.search)
      .get('debug')
      ?.toLowerCase()
      .trim();
    return rawDebug === '1' || rawDebug === 'true';
  }, []);

  const initialPose = useMemo<Rig25DPose>(() => {
    if (initialQuery.initialPosePreset) {
      return { ...QA_POSE_PRESETS[initialQuery.initialPosePreset] };
    }
    return createNeutralRig25DPose();
  }, [initialQuery.initialPosePreset]);

  const [studioState, setStudioState] = useState<StudioControlsState>(() => ({
    trackingMode: initialQuery.trackingMode,
    demoTalking: true,
    cursorLookAt: !isDebugQuery && initialQuery.trackingMode === 'demo',
    physicsEnabled: true,
    filterParams: {
      minCutoff: 1.2,
      beta: 0.35,
      dCutoff: 1.0,
    },
    expression: initialPose.expression,
    backgroundMode: initialQuery.backgroundMode,
    rimIntensity: 0.65,
    particlesEnabled: initialQuery.backgroundMode === 'piano',
    camera: { ...DEFAULT_CAMERA_PRESET.framing },
  }));

  const [activeModelId, setActiveModelId] =
    useState<AvatarModelId>(initialModelId);
  const [isSwitchingModel, setIsSwitchingModel] = useState<boolean>(false);
  const [nativeMotions, setNativeMotions] = useState<NativeMotionGroupInfo[]>(
    [],
  );
  const [activeNativeMotion, setActiveNativeMotion] = useState<string | null>(
    null,
  );
  const [nativeExpressions, setNativeExpressions] = useState<string[]>([]);
  const [activeNativeExpression, setActiveNativeExpression] = useState<
    string | null
  >(null);

  const [manualPose, setManualPose] = useState<Rig25DPose>(initialPose);
  const [livePose, setLivePose] = useState<Rig25DPose>(initialPose);
  const [activeMotion, setActiveMotion] = useState<MotionPresetId | null>(null);
  const [hudVisible, setHudVisible] = useState<boolean>(initialQuery.hudVisible);
  const [hudToastVisible, setHudToastVisible] = useState<boolean>(false);
  const [panelOpen, setPanelOpen] = useState<boolean>(true);
  const [activeTab, setActiveTab] = useState<ControlTab>('tracking');
  const [showAlphaGrid, setShowAlphaGrid] = useState<boolean>(true);
  const [isDraggingFiles, setIsDraggingFiles] = useState<boolean>(false);
  const [isPanning, setIsPanning] = useState<boolean>(false);
  const [obsCopied, setObsCopied] = useState<boolean>(false);
  const [webglError, setWebglError] = useState<string | null>(null);
  const [live2dDescriptor, setLive2dDescriptor] =
    useState<Live2DModelDescriptor | null>(null);
  const [statusMessage, setStatusMessage] = useState<{
    level: 'info' | 'warning' | 'error';
    text: string;
  } | null>(null);

  const [customPresets, setCustomPresets] = useState<CameraPresetItem[]>(() =>
    loadCustomCameraPresets(),
  );
  const [activeCameraPresetId, setActiveCameraPresetId] = useState<
    string | null
  >(DEFAULT_CAMERA_PRESET.id);

  const [telemetry, setTelemetry] = useState<StudioTelemetry>({
    fps: 60,
    hasSignal: true,
    audioLevel: 0,
    rigReady: false,
    layerCount: 0,
    canvasWidth: 1280,
    canvasHeight: 720,
    rigLabel: initialModelMeta.label,
    isCustomSource: false,
    engine: initialModelMeta.engine,
  });

  // Synchronous refs for 60fps tracking loop, dual-engine switching, pointer drag, and __VTUBER_DEBUG__
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const cubismStageRef = useRef<Live2DCubismStage | null>(null);
  const rig25dStageRef = useRef<Rig25DStage | null>(null);
  const activeEngineRef = useRef<StageEngineType>(initialModelMeta.engine);
  const activeModelIdRef = useRef<AvatarModelId>(initialModelId);
  const loadNonceRef = useRef<number>(0);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const stateRef = useRef<StudioControlsState>(studioState);
  const manualPoseRef = useRef<Rig25DPose>(manualPose);
  const livePoseRef = useRef<Rig25DPose>(livePose);
  const activeMotionRef = useRef<MotionPresetId | null>(null);
  const activeNativeMotionRef = useRef<string | null>(null);
  const pointerNormRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const hudVisibleRef = useRef<boolean>(hudVisible);
  const rigReadyRef = useRef<boolean>(false);
  const dragDepthRef = useRef<number>(0);
  const toastTimerRef = useRef<number | null>(null);
  const customBlobUrlsRef = useRef<string[]>([]);
  const panStateRef = useRef<{
    active: boolean;
    pointerId: number;
    startX: number;
    startY: number;
    origPanX: number;
    origPanY: number;
    moved: boolean;
  }>({
    active: false,
    pointerId: -1,
    startX: 0,
    startY: 0,
    origPanX: 0,
    origPanY: 0,
    moved: false,
  });

  // Tracking drivers
  const demoDriverRef = useRef<DemoTrackingDriver | null>(null);
  const faceTrackerRef = useRef<MediaPipeFaceTracker | null>(null);
  const audioDriverRef = useRef<AudioLipSyncDriver | null>(null);
  const poseFilterRef = useRef<Rig25DPoseFilter | null>(null);

  const revokeCustomBlobUrls = useCallback(() => {
    for (const url of customBlobUrlsRef.current) {
      URL.revokeObjectURL(url);
    }
    customBlobUrlsRef.current = [];
  }, []);

  const syncDocumentBackground = useCallback((mode: BackgroundMode) => {
    if (typeof document === 'undefined') return;
    if (mode === 'chroma') {
      document.documentElement.style.background = '#00FF00';
      document.body.style.background = '#00FF00';
    } else {
      document.documentElement.style.background = 'transparent';
      document.body.style.background = 'transparent';
    }
  }, []);

  const pushVisualOptionsToStage = useCallback((next: StudioControlsState) => {
    const opts = {
      backgroundMode: next.backgroundMode,
      rimIntensity: next.rimIntensity,
      particlesEnabled:
        next.backgroundMode === 'piano' ? next.particlesEnabled : false,
      physicsEnabled: next.physicsEnabled,
      zoom: next.camera.zoom,
      panX: next.camera.panX,
      panY: next.camera.panY,
    };
    cubismStageRef.current?.setVisualOptions(opts);
    rig25dStageRef.current?.setVisualOptions(opts);
  }, []);

  const syncCursorLookAtToStage = useCallback(
    (next: StudioControlsState = stateRef.current) => {
      const enabled =
        !isDebugQuery && next.cursorLookAt && next.trackingMode === 'demo';
      const nx = enabled ? pointerNormRef.current.x : 0;
      const ny = enabled ? pointerNormRef.current.y : 0;
      cubismStageRef.current?.setCursorLookAt(nx, ny, enabled);
      rig25dStageRef.current?.setCursorLookAt(nx, ny, enabled);
    },
    [isDebugQuery],
  );

  const pushPoseToActiveStage = useCallback(
    (pose: Rig25DPose, options?: { immediate?: boolean }) => {
      if (activeEngineRef.current === 'live2d-cubism') {
        cubismStageRef.current?.setPose(pose, options);
      } else {
        rig25dStageRef.current?.setPose(pose, options);
      }
    },
    [],
  );

  const destroyBothStages = useCallback(() => {
    rigReadyRef.current = false;
    if (cubismStageRef.current) {
      cubismStageRef.current.destroy();
      cubismStageRef.current = null;
    }
    if (rig25dStageRef.current) {
      rig25dStageRef.current.destroy();
      rig25dStageRef.current = null;
    }
  }, []);

  const applyPostLoadSync = useCallback(
    (engine: StageEngineType, modelId: AvatarModelId, rigLabel: string, isCustomSource: boolean) => {
      rigReadyRef.current = true;
      activeEngineRef.current = engine;
      activeModelIdRef.current = modelId;
      setActiveModelId(modelId);

      pushVisualOptionsToStage(stateRef.current);
      syncCursorLookAtToStage(stateRef.current);

      if (stateRef.current.trackingMode === 'pose') {
        cubismStageRef.current?.stopNativeMotion();
        rig25dStageRef.current?.stopMotion();
        cubismStageRef.current?.setCursorLookAt(0, 0, false);
        rig25dStageRef.current?.setCursorLookAt(0, 0, false);
        pushPoseToActiveStage(manualPoseRef.current, { immediate: true });
      }

      if (engine === 'live2d-cubism' && cubismStageRef.current) {
        const info = cubismStageRef.current.getDebugInfo();
        setNativeMotions(info.motions);
        setNativeExpressions(info.expressions);
        setActiveNativeMotion(null);
        activeNativeMotionRef.current = null;
        setActiveNativeExpression(null);
        setActiveMotion(null);
        activeMotionRef.current = null;
        setTelemetry((prev) => ({
          ...prev,
          rigReady: info.ready,
          layerCount: info.drawableCount,
          canvasWidth: info.canvasWidth,
          canvasHeight: info.canvasHeight,
          rigLabel,
          isCustomSource,
          engine: 'live2d-cubism',
        }));
      } else if (rig25dStageRef.current) {
        const info = rig25dStageRef.current.getDebugInfo();
        setNativeMotions([]);
        setNativeExpressions([]);
        setActiveNativeMotion(null);
        activeNativeMotionRef.current = null;
        setActiveNativeExpression(null);
        setTelemetry((prev) => ({
          ...prev,
          rigReady: info.ready,
          layerCount: info.layerCount,
          canvasWidth: info.canvasWidth,
          canvasHeight: info.canvasHeight,
          rigLabel,
          isCustomSource,
          engine: 'rig25d',
        }));
      }
    },
    [pushPoseToActiveStage, pushVisualOptionsToStage, syncCursorLookAtToStage],
  );

  const loadCubismModel = useCallback(
    async (
      source: string | File[],
      meta: { modelId: AvatarModelId; label: string; isCustom: boolean },
    ): Promise<boolean> => {
      const container = viewportRef.current;
      if (!container) return false;

      const nonce = ++loadNonceRef.current;
      setIsSwitchingModel(true);
      setWebglError(null);
      setLive2dDescriptor(null);

      try {
        if (rig25dStageRef.current) {
          rigReadyRef.current = false;
          rig25dStageRef.current.destroy();
          rig25dStageRef.current = null;
        }

        if (!cubismStageRef.current) {
          const stage = new Live2DCubismStage();
          cubismStageRef.current = stage;
          await stage.init(container, source, {
            modelId: meta.modelId,
            modelName: meta.label,
          });
        } else {
          rigReadyRef.current = false;
          await cubismStageRef.current.loadModel(source, {
            modelId: meta.modelId,
            modelName: meta.label,
          });
        }

        if (nonce !== loadNonceRef.current) return false;
        applyPostLoadSync('live2d-cubism', meta.modelId, meta.label, meta.isCustom);
        return true;
      } catch (err: unknown) {
        if (nonce !== loadNonceRef.current) return false;
        const reason = err instanceof Error ? err.message : String(err);
        if (meta.modelId === 'kazusa_live2d') {
          setStatusMessage({
            level: 'warning',
            text: 'Local Kazusa.model3.json not found at /live2d/models/Kazusa/. Export assets/exports/character_live2d_ready.psd in Live2D Cubism Editor or drag-and-drop your .zip / folder here.',
          });
        } else {
          setStatusMessage({
            level: 'error',
            text: `Failed to load Live2D Cubism model "${meta.label}" (${reason}).`,
          });
        }
        return false;
      } finally {
        if (nonce === loadNonceRef.current) {
          setIsSwitchingModel(false);
        }
      }
    },
    [applyPostLoadSync],
  );

  const loadKazusa25DFallback = useCallback(
    async (
      bindingsSource: string | BindingsData = DEFAULT_25D_RIG_URL,
      label = 'Touma Kazusa (2.5D Preview)',
      isCustom = false,
      baseUrl?: string,
    ) => {
      const container = viewportRef.current;
      if (!container) return;

      const nonce = ++loadNonceRef.current;
      setIsSwitchingModel(true);
      setWebglError(null);
      setLive2dDescriptor(null);

      try {
        if (cubismStageRef.current) {
          rigReadyRef.current = false;
          cubismStageRef.current.destroy();
          cubismStageRef.current = null;
        }

        if (!rig25dStageRef.current) {
          const stage = new Rig25DStage();
          rig25dStageRef.current = stage;
          if (typeof bindingsSource === 'string') {
            await stage.init(container, bindingsSource);
          } else {
            await stage.init(container, DEFAULT_25D_RIG_URL);
            await stage.loadBindings(bindingsSource, undefined, baseUrl ?? '/character');
          }
        } else {
          rigReadyRef.current = false;
          await rig25dStageRef.current.loadBindings(
            bindingsSource,
            undefined,
            baseUrl ?? '/character',
          );
        }

        if (nonce !== loadNonceRef.current) return;
        applyPostLoadSync('rig25d', 'kazusa_25d', label, isCustom);
      } catch (err: unknown) {
        if (nonce !== loadNonceRef.current) return;
        const reason = err instanceof Error ? err.message : String(err);
        setStatusMessage({
          level: 'error',
          text: `Unable to load Touma Kazusa 2.5D Preview (${reason}).`,
        });
        if (!rigReadyRef.current) {
          setWebglError(
            `Unable to initialize Touma Kazusa WebGL Stage (${reason}). Verify WebGL support and /character/ assets.`,
          );
        }
      } finally {
        if (nonce === loadNonceRef.current) {
          setIsSwitchingModel(false);
        }
      }
    },
    [applyPostLoadSync],
  );

  const handleSelectBuiltInModel = useCallback(
    async (id: BuiltInAvatarModelId) => {
      revokeCustomBlobUrls();
      const option = getBuiltInAvatarModel(id);
      if (option.engine === 'live2d-cubism') {
        const ok = await loadCubismModel(option.modelUrl, {
          modelId: option.id,
          label: option.label,
          isCustom: false,
        });
        if (ok) {
          setStatusMessage({
            level: 'info',
            text: `Active avatar: ${option.label}.`,
          });
        } else {
          const fallback = getBuiltInAvatarModel('kazusa_25d');
          await loadKazusa25DFallback(fallback.modelUrl, fallback.label, false);
        }
      } else {
        await loadKazusa25DFallback(option.modelUrl, option.label, false);
        setStatusMessage({
          level: 'info',
          text: `Active avatar: ${option.label}.`,
        });
      }
    },
    [loadCubismModel, loadKazusa25DFallback, revokeCustomBlobUrls],
  );

  const handlePlayMotion = useCallback((id: MotionPresetId) => {
    const stage = rig25dStageRef.current;
    if (!stage) return;
    stage.playMotion(id);
    activeMotionRef.current = id;
    setActiveMotion(id);
  }, []);

  const handleStopMotion = useCallback(() => {
    rig25dStageRef.current?.stopMotion();
    activeMotionRef.current = null;
    setActiveMotion(null);
  }, []);

  const handlePlayNativeMotion = useCallback(
    async (group: string, index?: number): Promise<boolean> => {
      const stage = cubismStageRef.current;
      if (!stage) return false;
      activeNativeMotionRef.current = group;
      setActiveNativeMotion(group);
      const ok = await stage.playNativeMotion(group, index);
      if (!ok) {
        activeNativeMotionRef.current = null;
        setActiveNativeMotion(null);
      }
      return ok;
    },
    [],
  );

  const handleStopNativeMotion = useCallback(() => {
    cubismStageRef.current?.stopNativeMotion();
    activeNativeMotionRef.current = null;
    setActiveNativeMotion(null);
  }, []);

  const handleSelectNativeExpression = useCallback(
    async (name: string | null): Promise<boolean> => {
      const stage = cubismStageRef.current;
      if (!stage) return false;
      const ok = await stage.setNativeExpression(name);
      if (ok) {
        setActiveNativeExpression(name);
      }
      return ok;
    },
    [],
  );

  const updateStudioState = useCallback(
    (partial: Partial<StudioControlsState>) => {
      const prev = stateRef.current;
      const effectivePartial: Partial<StudioControlsState> = { ...partial };

      // Auto-suppress ambient particles in transparent/chroma OBS modes for spotless keying
      if (
        partial.backgroundMode !== undefined &&
        partial.backgroundMode !== prev.backgroundMode &&
        partial.particlesEnabled === undefined
      ) {
        effectivePartial.particlesEnabled = partial.backgroundMode === 'piano';
      }

      const next: StudioControlsState = {
        ...prev,
        ...effectivePartial,
        filterParams: effectivePartial.filterParams
          ? { ...effectivePartial.filterParams }
          : prev.filterParams,
        camera: effectivePartial.camera
          ? clampCameraFraming(effectivePartial.camera)
          : prev.camera,
      };

      stateRef.current = next;
      setStudioState(next);

      if (effectivePartial.demoTalking !== undefined) {
        demoDriverRef.current?.setTalkingEnabled(effectivePartial.demoTalking);
      }
      if (effectivePartial.filterParams !== undefined) {
        poseFilterRef.current?.setParams(effectivePartial.filterParams);
      }
      if (effectivePartial.backgroundMode !== undefined) {
        syncDocumentBackground(effectivePartial.backgroundMode);
      }

      // If user picks a VN hotkey expression, clear native .exp3.json override so hotkeys respond immediately
      if (
        effectivePartial.expression !== undefined &&
        activeEngineRef.current === 'live2d-cubism' &&
        cubismStageRef.current?.getActiveNativeExpression()
      ) {
        void cubismStageRef.current.setNativeExpression(null);
        setActiveNativeExpression(null);
      }

      pushVisualOptionsToStage(next);
      syncCursorLookAtToStage(next);

      if (
        effectivePartial.expression !== undefined &&
        next.trackingMode === 'pose'
      ) {
        const updatedPose: Rig25DPose = {
          ...manualPoseRef.current,
          expression: effectivePartial.expression,
        };
        manualPoseRef.current = updatedPose;
        livePoseRef.current = updatedPose;
        setManualPose(updatedPose);
        setLivePose(updatedPose);
        pushPoseToActiveStage(updatedPose, { immediate: true });
      }
    },
    [
      pushPoseToActiveStage,
      pushVisualOptionsToStage,
      syncCursorLookAtToStage,
      syncDocumentBackground,
    ],
  );

  const applyManualPose = useCallback(
    (
      poseOrPreset: Partial<Rig25DPose> | NamedPosePreset,
      options: { immediate?: boolean } = {},
    ) => {
      const nextPose: Rig25DPose =
        typeof poseOrPreset === 'string' && isNamedPosePreset(poseOrPreset)
          ? { ...QA_POSE_PRESETS[poseOrPreset] }
          : {
              ...manualPoseRef.current,
              ...(typeof poseOrPreset === 'object' ? poseOrPreset : {}),
            };

      manualPoseRef.current = nextPose;
      livePoseRef.current = nextPose;
      setManualPose(nextPose);
      setLivePose(nextPose);

      const prevState = stateRef.current;
      if (
        prevState.trackingMode !== 'pose' ||
        prevState.expression !== nextPose.expression
      ) {
        const nextState: StudioControlsState = {
          ...prevState,
          trackingMode: 'pose',
          expression: nextPose.expression,
        };
        stateRef.current = nextState;
        setStudioState(nextState);
      }

      cubismStageRef.current?.stopNativeMotion();
      rig25dStageRef.current?.stopMotion();
      activeMotionRef.current = null;
      activeNativeMotionRef.current = null;
      setActiveMotion(null);
      setActiveNativeMotion(null);
      cubismStageRef.current?.setCursorLookAt(0, 0, false);
      rig25dStageRef.current?.setCursorLookAt(0, 0, false);

      pushPoseToActiveStage(nextPose, { immediate: options.immediate });
    },
    [pushPoseToActiveStage],
  );

  // Sync document background on initial boot & mode transitions
  useEffect(() => {
    syncDocumentBackground(studioState.backgroundMode);
  }, [studioState.backgroundMode, syncDocumentBackground]);

  // Mount initial engine (Touma Kazusa 2.5D Preview by default; ?model=kazusa_live2d for local Cubism 4) & 60fps tracking loop
  useEffect(() => {
    const container = viewportRef.current;
    if (!container) return;

    let cancelled = false;
    let rafId = 0;

    const demoDriver = new DemoTrackingDriver({
      talkingEnabled: stateRef.current.demoTalking,
    });
    const poseFilter = new Rig25DPoseFilter(stateRef.current.filterParams);
    const faceTracker = new MediaPipeFaceTracker({
      onStatusChange: (status, message) => {
        if (cancelled) return;
        if (status === 'error' && message) {
          setStatusMessage({ level: 'warning', text: message });
        } else if (status === 'running') {
          setStatusMessage({
            level: 'info',
            text: 'Webcam MediaPipe FaceLandmarker active.',
          });
        }
      },
    });
    const audioDriver = new AudioLipSyncDriver({
      onStatusChange: (status, message) => {
        if (cancelled) return;
        if (status === 'error' && message) {
          setStatusMessage({ level: 'warning', text: message });
        } else if (status === 'running') {
          setStatusMessage({
            level: 'info',
            text: 'Microphone audio lip-sync active.',
          });
        }
      },
    });

    demoDriverRef.current = demoDriver;
    poseFilterRef.current = poseFilter;
    faceTrackerRef.current = faceTracker;
    audioDriverRef.current = audioDriver;

    // Boot directly into Touma Kazusa (2.5D Preview by default; 0 HTTP 404s on boot)
    if (initialModelMeta.engine === 'live2d-cubism') {
      void loadCubismModel(initialModelMeta.modelUrl, {
        modelId: initialModelMeta.id,
        label: initialModelMeta.label,
        isCustom: false,
      }).then((ok) => {
        if (!ok && !cancelled) {
          const fallback = getBuiltInAvatarModel('kazusa_25d');
          void loadKazusa25DFallback(fallback.modelUrl, fallback.label, false);
        }
      });
    } else {
      void loadKazusa25DFallback(
        initialModelMeta.modelUrl,
        initialModelMeta.label,
        false,
      );
    }

    // Responsive viewport resize
    const handleResize = () => {
      const rect = container.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const w = Math.round(rect.width);
        const h = Math.round(rect.height);
        cubismStageRef.current?.resize(w, h);
        rig25dStageRef.current?.resize(w, h);
      }
    };
    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(handleResize)
        : null;
    resizeObserver?.observe(container);
    window.addEventListener('resize', handleResize);

    // Real-time tracking & telemetry loop
    const startMs = performance.now();
    let frameCount = 0;
    let fpsWindowStart = startMs;
    let lastLivePoseSyncMs = startMs;

    const tick = (nowMs: number) => {
      if (cancelled) return;
      rafId = window.requestAnimationFrame(tick);

      frameCount += 1;
      const elapsedSec = (nowMs - startMs) / 1000;
      const current = stateRef.current;
      let hasSignal = true;
      let audioLevel = 0;

      if (rigReadyRef.current) {
        if (current.trackingMode === 'demo') {
          const pose = demoDriver.sampleRig25DPose(
            elapsedSec,
            current.expression,
          );
          livePoseRef.current = pose;
          pushPoseToActiveStage(pose);
        } else if (current.trackingMode === 'webcam') {
          const breathPose = computeIdleBreathing(elapsedSec);
          const breathing = clamp(breathPose.shoulderLift / 0.0045, 0, 1);
          const sampled = faceTracker.sampleRig25DPose(nowMs, {
            overrideExpression:
              current.expression === 'calm' ? null : current.expression,
            breathing,
          });
          hasSignal = sampled.hasSignal;
          const smoothed = poseFilter.filter(sampled.pose, nowMs / 1000);
          livePoseRef.current = smoothed;
          pushPoseToActiveStage(smoothed);
        } else if (current.trackingMode === 'audio') {
          const sampled = audioDriver.sampleRig25DPose(
            elapsedSec,
            current.expression,
          );
          hasSignal = sampled.hasSignal;
          audioLevel = audioDriver.getAudioLevel();
          const smoothed = poseFilter.filter(sampled.pose, nowMs / 1000);
          livePoseRef.current = smoothed;
          pushPoseToActiveStage(smoothed);
        }

        if (activeEngineRef.current === 'live2d-cubism') {
          const cubismMotion =
            cubismStageRef.current?.getActiveNativeMotion() ?? null;
          if (cubismMotion !== activeNativeMotionRef.current) {
            activeNativeMotionRef.current = cubismMotion;
            setActiveNativeMotion(cubismMotion);
          }
        } else {
          const stageMotion = rig25dStageRef.current?.getActiveMotion() ?? null;
          if (stageMotion !== activeMotionRef.current) {
            activeMotionRef.current = stageMotion;
            setActiveMotion(stageMotion);
          }
        }
      }

      if (nowMs - lastLivePoseSyncMs >= 120) {
        lastLivePoseSyncMs = nowMs;
        setLivePose(livePoseRef.current);
      }

      const fpsElapsed = nowMs - fpsWindowStart;
      if (fpsElapsed >= 500) {
        const fps = Math.max(1, Math.round((frameCount * 1000) / fpsElapsed));
        frameCount = 0;
        fpsWindowStart = nowMs;
        setTelemetry((prev) => ({
          ...prev,
          fps,
          hasSignal,
          audioLevel,
        }));
      }
    };

    rafId = window.requestAnimationFrame(tick);

    return () => {
      cancelled = true;
      loadNonceRef.current += 1;
      window.cancelAnimationFrame(rafId);
      resizeObserver?.disconnect();
      window.removeEventListener('resize', handleResize);
      faceTracker.dispose();
      audioDriver.dispose();
      destroyBothStages();
      revokeCustomBlobUrls();
    };
  }, [
    destroyBothStages,
    initialModelMeta,
    loadCubismModel,
    loadKazusa25DFallback,
    pushPoseToActiveStage,
    revokeCustomBlobUrls,
  ]);

  // Manage Webcam / Microphone hardware lifecycle cleanly on mode transitions
  useEffect(() => {
    const mode = studioState.trackingMode;
    poseFilterRef.current?.reset();

    if (mode === 'webcam') {
      audioDriverRef.current?.stop();
      void faceTrackerRef.current?.start();
    } else if (mode === 'audio') {
      faceTrackerRef.current?.stop();
      void audioDriverRef.current?.start();
    } else {
      faceTrackerRef.current?.stop();
      audioDriverRef.current?.stop();
    }
  }, [studioState.trackingMode]);

  // Track pointer position across viewport for natural Cursor Look-At in Demo mode
  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      const width = Math.max(1, window.innerWidth);
      const height = Math.max(1, window.innerHeight);
      const nx = clamp((e.clientX / width) * 2 - 1, -1, 1);
      const ny = clamp(-((e.clientY / height) * 2 - 1), -1, 1);
      pointerNormRef.current = { x: nx, y: ny };

      const enabled =
        !isDebugQuery &&
        stateRef.current.cursorLookAt &&
        stateRef.current.trackingMode === 'demo';
      const x = enabled ? nx : 0;
      const y = enabled ? ny : 0;
      cubismStageRef.current?.setCursorLookAt(x, y, enabled);
      rig25dStageRef.current?.setCursorLookAt(x, y, enabled);
    };

    const handleRecenter = () => {
      pointerNormRef.current = { x: 0, y: 0 };
      const enabled =
        !isDebugQuery &&
        stateRef.current.cursorLookAt &&
        stateRef.current.trackingMode === 'demo';
      cubismStageRef.current?.setCursorLookAt(0, 0, enabled);
      rig25dStageRef.current?.setCursorLookAt(0, 0, enabled);
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    document.documentElement.addEventListener('mouseleave', handleRecenter);
    window.addEventListener('blur', handleRecenter);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      document.documentElement.removeEventListener('mouseleave', handleRecenter);
      window.removeEventListener('blur', handleRecenter);
    };
  }, [isDebugQuery]);

  // Attach strongly typed window.__VTUBER_DEBUG__ hook for automated visual QA
  useEffect(() => {
    const debugApi: VtuberDebugApi = {
      setPose: (poseOrPreset) => {
        applyManualPose(poseOrPreset, { immediate: true });
      },
      switchModel: async (id) => {
        if (!isBuiltInAvatarModelId(id)) {
          throw new Error(`Unknown model id "${String(id)}".`);
        }
        await handleSelectBuiltInModel(id);
      },
      playMotion: (groupOrId, index) => {
        if (activeEngineRef.current === 'live2d-cubism') {
          return handlePlayNativeMotion(groupOrId, index);
        }
        if (VALID_25D_MOTIONS.has(groupOrId)) {
          handlePlayMotion(groupOrId as MotionPresetId);
        }
      },
      setExpression: async (name) => {
        if (activeEngineRef.current === 'live2d-cubism') {
          return handleSelectNativeExpression(name);
        }
        return false;
      },
      setBackground: (mode) => {
        const nextParticles = mode === 'piano';
        const nextState: StudioControlsState = {
          ...stateRef.current,
          backgroundMode: mode,
          particlesEnabled: nextParticles,
        };
        stateRef.current = nextState;
        syncDocumentBackground(mode);
        pushVisualOptionsToStage(nextState);
        setStudioState(nextState);
        if (stateRef.current.trackingMode === 'pose') {
          pushPoseToActiveStage(manualPoseRef.current, { immediate: true });
        }
      },
      setHudVisible: (visible) => {
        hudVisibleRef.current = visible;
        setHudVisible(visible);
        setHudToastVisible(false);
        if (toastTimerRef.current !== null) {
          window.clearTimeout(toastTimerRef.current);
          toastTimerRef.current = null;
        }
      },
      setCamera: (opts) => {
        const nextCamera = clampCameraFraming({
          zoom: opts.zoom ?? stateRef.current.camera.zoom,
          panX: opts.panX ?? stateRef.current.camera.panX,
          panY: opts.panY ?? stateRef.current.camera.panY,
        });
        const nextState: StudioControlsState = {
          ...stateRef.current,
          camera: nextCamera,
        };
        stateRef.current = nextState;
        pushVisualOptionsToStage(nextState);
        setStudioState(nextState);
        setActiveCameraPresetId(null);
        if (stateRef.current.trackingMode === 'pose') {
          pushPoseToActiveStage(manualPoseRef.current, { immediate: true });
        }
      },
      getState: () => {
        const rigInfo: StageDebugInfo | null =
          activeEngineRef.current === 'live2d-cubism'
            ? (cubismStageRef.current?.getDebugInfo() ?? null)
            : (rig25dStageRef.current?.getDebugInfo() ?? null);
        return {
          ready: Boolean(rigReadyRef.current && rigInfo?.ready),
          engine: activeEngineRef.current,
          modelId: activeModelIdRef.current,
          mode: stateRef.current.trackingMode,
          backgroundMode: stateRef.current.backgroundMode,
          hudVisible: hudVisibleRef.current,
          pose: rigInfo?.pose ?? livePoseRef.current,
          rigInfo,
        };
      },
    };

    window.__VTUBER_DEBUG__ = debugApi;
    return () => {
      if (window.__VTUBER_DEBUG__ === debugApi) {
        delete window.__VTUBER_DEBUG__;
      }
    };
  }, [
    applyManualPose,
    handlePlayMotion,
    handlePlayNativeMotion,
    handleSelectBuiltInModel,
    handleSelectNativeExpression,
    pushPoseToActiveStage,
    pushVisualOptionsToStage,
    syncDocumentBackground,
  ]);

  const toggleHudVisibility = useCallback(() => {
    const next = !hudVisibleRef.current;
    hudVisibleRef.current = next;
    setHudVisible(next);
    if (!next) {
      setHudToastVisible(true);
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      toastTimerRef.current = window.setTimeout(() => {
        setHudToastVisible(false);
      }, 2200);
    } else {
      setHudToastVisible(false);
    }
  }, []);

  // Keyboard shortcuts: H toggles HUD, 1–5 select expressions, 0 resets to Calm
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (isEditableElement(event.target)) return;

      const key = event.key;
      if (key === 'h' || key === 'H') {
        event.preventDefault();
        toggleHudVisibility();
        return;
      }

      const mapped = HOTKEY_TO_EXPRESSION[key];
      if (mapped) {
        event.preventDefault();
        updateStudioState({ expression: mapped });
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, [toggleHudVisibility, updateStudioState]);

  // Handle dropped or selected Live2D .zip, .model3.json folder, OR custom 2.5D bindings.json
  const handleImportedFiles = useCallback(
    async (fileList: FileList | File[]) => {
      const files = Array.from(fileList);
      if (files.length === 0) return;

      // 1. Live2D .zip archive (in-browser JSZip extraction -> real Live2D Cubism engine!)
      const zipFile = files.find((f) => f.name.toLowerCase().endsWith('.zip'));
      if (zipFile) {
        setIsSwitchingModel(true);
        try {
          const prepared = await extractLive2DFilesFromZip(zipFile);
          revokeCustomBlobUrls();
          await loadCubismModel(prepared.files, {
            modelId: 'custom_live2d',
            label: `${prepared.modelName} (Live2D .zip)`,
            isCustom: true,
          });
          setStatusMessage({
            level: 'info',
            text: `Loaded Live2D Cubism model "${prepared.modelName}" from ${zipFile.name} (${prepared.files.length} files).`,
          });
        } catch (err) {
          const reason = err instanceof Error ? err.message : String(err);
          setStatusMessage({
            level: 'error',
            text: `Could not load Live2D .zip archive (${reason}).`,
          });
          setIsSwitchingModel(false);
        }
        return;
      }

      // 2. Live2D .model3.json folder / multi-file set
      const hasModel3 = files.some((f) => {
        const lower = f.name.toLowerCase();
        return lower.endsWith('.model3.json') || lower.endsWith('.model.json');
      });
      if (hasModel3) {
        const prepared = prepareDroppedLive2DFiles(files);
        if (!prepared) {
          setStatusMessage({
            level: 'error',
            text: 'Could not find a valid .model3.json file in the dropped selection.',
          });
          return;
        }
        revokeCustomBlobUrls();
        await loadCubismModel(prepared.files, {
          modelId: 'custom_live2d',
          label: `${prepared.modelName} (Live2D Custom)`,
          isCustom: true,
        });
        setStatusMessage({
          level: 'info',
          text: `Loaded Live2D Cubism model "${prepared.modelName}" (${prepared.files.length} files).`,
        });
        return;
      }

      // 3. Layered PSD guidance
      const psdFile = files.find((f) => f.name.toLowerCase().endsWith('.psd'));
      if (psdFile) {
        setStatusMessage({
          level: 'info',
          text: `Detected PSD "${psdFile.name}". Open it in Live2D Cubism Editor to export .moc3 + .model3.json (then drop the folder or .zip here), or run "python3 -m pipeline.run_all --mode psd" for the 2.5D Fallback rig.`,
        });
        return;
      }

      // 4. Custom 2.5D bindings.json fallback
      const rigJsonFile = files.find((f) =>
        f.name.toLowerCase().endsWith('.json'),
      );
      if (!rigJsonFile) {
        setStatusMessage({
          level: 'warning',
          text: 'Drop a Live2D .zip archive, a Live2D folder (.model3.json + .moc3 + textures), or a 2.5D bindings.json.',
        });
        return;
      }

      try {
        const text = await rigJsonFile.text();
        const parsed = JSON.parse(text) as unknown;
        if (!isValidBindingsJson(parsed)) {
          setStatusMessage({
            level: 'error',
            text: `Invalid manifest "${rigJsonFile.name}". Expected Live2D .zip/.model3.json or 2.5D bindings.json.`,
          });
          return;
        }

        const bindingsData = parsed as BindingsData;
        const pngFiles = files.filter((f) =>
          f.name.toLowerCase().endsWith('.png'),
        );
        revokeCustomBlobUrls();

        let effectiveBindings: BindingsData = bindingsData;
        if (pngFiles.length > 0) {
          const byBaseName = new Map<string, string>();
          for (const png of pngFiles) {
            const blobUrl = URL.createObjectURL(png);
            customBlobUrlsRef.current.push(blobUrl);
            byBaseName.set(png.name.toLowerCase(), blobUrl);
          }
          effectiveBindings = {
            ...bindingsData,
            parts: bindingsData.parts.map((part) => {
              const base = part.file.split('/').pop()?.toLowerCase() ?? '';
              const matched = byBaseName.get(base);
              return matched ? { ...part, file: matched } : part;
            }),
          };
        }

        await loadKazusa25DFallback(
          effectiveBindings,
          rigJsonFile.name,
          true,
          '/character',
        );
        setStatusMessage({
          level: 'info',
          text: `Loaded custom 2.5D bindings "${rigJsonFile.name}".`,
        });
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        setStatusMessage({
          level: 'error',
          text: `Failed to load bindings manifest (${reason}).`,
        });
      }
    },
    [loadCubismModel, loadKazusa25DFallback, revokeCustomBlobUrls],
  );

  // Window-wide Drag & Drop for Live2D .zip / folders / .model3.json / bindings.json
  useEffect(() => {
    const handleDragEnter = (e: DragEvent) => {
      e.preventDefault();
      dragDepthRef.current += 1;
      setIsDraggingFiles(true);
    };
    const handleDragOver = (e: DragEvent) => {
      e.preventDefault();
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = 'copy';
      }
    };
    const handleDragLeave = (e: DragEvent) => {
      e.preventDefault();
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) {
        setIsDraggingFiles(false);
      }
    };
    const handleDrop = (e: DragEvent) => {
      e.preventDefault();
      dragDepthRef.current = 0;
      setIsDraggingFiles(false);
      if (!e.dataTransfer) return;
      void collectDroppedFiles(e.dataTransfer).then((files) => {
        if (files.length > 0) {
          void handleImportedFiles(files);
        }
      });
    };

    window.addEventListener('dragenter', handleDragEnter);
    window.addEventListener('dragover', handleDragOver);
    window.addEventListener('dragleave', handleDragLeave);
    window.addEventListener('drop', handleDrop);
    return () => {
      window.removeEventListener('dragenter', handleDragEnter);
      window.removeEventListener('dragover', handleDragOver);
      window.removeEventListener('dragleave', handleDragLeave);
      window.removeEventListener('drop', handleDrop);
    };
  }, [handleImportedFiles]);

  const handleRestoreBuiltInRig = useCallback(async () => {
    await handleSelectBuiltInModel('kazusa_25d');
  }, [handleSelectBuiltInModel]);

  // Interactive viewport wheel zoom
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const current = stateRef.current.camera;
      const factor = 1 - e.deltaY * 0.0012;
      const nextCamera = clampCameraFraming({
        ...current,
        zoom: current.zoom * factor,
      });
      setActiveCameraPresetId(null);
      updateStudioState({ camera: nextCamera });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', onWheel);
    };
  }, [updateStudioState]);

  const handleViewportPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    panStateRef.current = {
      active: true,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      origPanX: stateRef.current.camera.panX,
      origPanY: stateRef.current.camera.panY,
      moved: false,
    };
    setIsPanning(true);
  };

  const handleViewportPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const pan = panStateRef.current;
    if (!pan.active || pan.pointerId !== e.pointerId) return;
    const dx = e.clientX - pan.startX;
    const dy = e.clientY - pan.startY;
    if (Math.hypot(dx, dy) > 4) {
      pan.moved = true;
    }
    const nextCamera = clampCameraFraming({
      zoom: stateRef.current.camera.zoom,
      panX: pan.origPanX + dx,
      panY: pan.origPanY + dy,
    });
    setActiveCameraPresetId(null);
    updateStudioState({ camera: nextCamera });
  };

  const handleViewportPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const pan = panStateRef.current;
    if (pan.pointerId === e.pointerId) {
      const wasTap = !pan.moved;
      pan.active = false;
      pan.pointerId = -1;
      setIsPanning(false);

      // Click/tap hit-area interaction in Demo Mode triggers native TapBody / TapHead motion!
      if (
        wasTap &&
        activeEngineRef.current === 'live2d-cubism' &&
        stateRef.current.trackingMode === 'demo' &&
        viewportRef.current
      ) {
        const rect = viewportRef.current.getBoundingClientRect();
        cubismStageRef.current?.triggerTapAt(
          e.clientX - rect.left,
          e.clientY - rect.top,
        );
      }
    }
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (files && files.length > 0) {
      void handleImportedFiles(files);
    }
    e.target.value = '';
  };

  const handleApplyCameraPreset = (preset: CameraPresetItem) => {
    updateStudioState({ camera: { ...preset.framing } });
    setActiveCameraPresetId(preset.id);
  };

  const handleSaveCustomPreset = (label: string) => {
    const item: CameraPresetItem = {
      id: `custom-${Date.now()}`,
      label,
      framing: { ...stateRef.current.camera },
      builtIn: false,
    };
    const next = [...customPresets, item];
    setCustomPresets(next);
    saveCustomCameraPresets(next);
    setActiveCameraPresetId(item.id);
  };

  const handleDeleteCustomPreset = (id: string) => {
    const next = customPresets.filter((p) => p.id !== id);
    setCustomPresets(next);
    saveCustomCameraPresets(next);
    if (activeCameraPresetId === id) {
      setActiveCameraPresetId(null);
    }
  };

  const handleResetCamera = () => {
    updateStudioState({ camera: { ...DEFAULT_CAMERA_PRESET.framing } });
    setActiveCameraPresetId(DEFAULT_CAMERA_PRESET.id);
  };

  const handleCopyObsUrl = () => {
    const obsUrl = buildObsBrowserSourceUrl(
      studioState.trackingMode,
      studioState.backgroundMode === 'chroma' ? 'chroma' : 'transparent',
    );
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(obsUrl).catch(() => {
        // Ignore clipboard errors in non-secure contexts
      });
    }
    setObsCopied(true);
    window.setTimeout(() => setObsCopied(false), 2000);
  };

  const handleQuickModeCycle = () => {
    const nextMode: TrackingMode =
      studioState.trackingMode === 'demo' ? 'pose' : 'demo';
    updateStudioState({ trackingMode: nextMode });
    if (nextMode === 'pose') {
      pushPoseToActiveStage(manualPoseRef.current, { immediate: true });
    }
  };

  const showCheckerboard =
    studioState.backgroundMode === 'transparent' &&
    showAlphaGrid &&
    hudVisible;

  return (
    <main
      className={`relative h-screen w-screen overflow-hidden ${
        showCheckerboard ? 'alpha-checkerboard' : ''
      }`}
    >
      {/* Hidden Multi-File Picker for Live2D .zip archives, .model3.json bundles & 2.5D bindings */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".zip,.json,.model3.json,.moc3,.png,.wav,.mp3"
        onChange={handleFileInputChange}
        className="hidden"
        aria-hidden="true"
      />

      {/* Full-Viewport PixiJS v8 Live2D Cubism / 2.5D WebGL Canvas Container */}
      <div
        ref={viewportRef}
        id="rig25d-viewport"
        onPointerDown={handleViewportPointerDown}
        onPointerMove={handleViewportPointerMove}
        onPointerUp={handleViewportPointerUp}
        onPointerCancel={handleViewportPointerUp}
        className={`absolute inset-0 h-full w-full touch-none ${
          isPanning ? 'cursor-grabbing' : 'cursor-grab'
        }`}
      />

      {/* Graceful WebGL / Asset Fallback Notice */}
      {webglError && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#0b1021] p-6">
          <div className="studio-glass max-w-md rounded-2xl p-6 text-center">
            <h2 className="font-editorial text-2xl font-medium text-[#f2f4f9]">
              Live2D WebGL Stage Unavailable
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-[#98a8c4]">
              {webglError}
            </p>
          </div>
        </div>
      )}

      {/* Collapsible OBS-Ready Studio HUD (100% hidden when ?hud=0 or H pressed) */}
      {hudVisible && !webglError && (
        <>
          <TopBar
            telemetry={telemetry}
            trackingMode={studioState.trackingMode}
            panelOpen={panelOpen}
            onTogglePanel={() => setPanelOpen((prev) => !prev)}
            onQuickModeCycle={handleQuickModeCycle}
            onOpenModelPicker={() => fileInputRef.current?.click()}
            onRestoreBuiltInRig={() => void handleRestoreBuiltInRig()}
            onHideHud={toggleHudVisibility}
          />

          {panelOpen && (
            <ControlPanel
              state={studioState}
              manualPose={manualPose}
              livePose={livePose}
              telemetry={telemetry}
              statusMessage={statusMessage}
              live2dDescriptor={live2dDescriptor}
              activeTab={activeTab}
              onChangeTab={setActiveTab}
              onUpdateState={updateStudioState}
              onUpdateManualPose={(partial) => applyManualPose(partial)}
              onApplyNamedPose={(preset) =>
                applyManualPose(preset, { immediate: true })
              }
              showAlphaGrid={showAlphaGrid}
              onToggleAlphaGrid={setShowAlphaGrid}
              customPresets={customPresets}
              activeCameraPresetId={activeCameraPresetId}
              onApplyCameraPreset={handleApplyCameraPreset}
              onSaveCustomPreset={handleSaveCustomPreset}
              onDeleteCustomPreset={handleDeleteCustomPreset}
              onResetCamera={handleResetCamera}
              onCopyObsUrl={handleCopyObsUrl}
              obsCopied={obsCopied}
              onRestoreBuiltInRig={() => void handleRestoreBuiltInRig()}
              activeMotion={activeMotion}
              onPlayMotion={handlePlayMotion}
              onStopMotion={handleStopMotion}
              activeModelId={activeModelId}
              isSwitchingModel={isSwitchingModel}
              onSelectBuiltInModel={(id) => void handleSelectBuiltInModel(id)}
              onOpenModelPicker={() => fileInputRef.current?.click()}
              nativeMotions={nativeMotions}
              activeNativeMotion={activeNativeMotion}
              onPlayNativeMotion={(group) => void handlePlayNativeMotion(group)}
              onStopNativeMotion={handleStopNativeMotion}
              nativeExpressions={nativeExpressions}
              activeNativeExpression={activeNativeExpression}
              onSelectNativeExpression={(name) =>
                void handleSelectNativeExpression(name)
              }
              isDebugQuery={isDebugQuery}
            />
          )}

          {/* Bottom-left live expression hotkey bar (1–5) */}
          <div className="pointer-events-none fixed bottom-4 left-4 z-20 hidden sm:flex sm:left-6">
            <div className="studio-glass-subtle pointer-events-auto flex items-center gap-1 rounded-xl p-1">
              {EXPRESSION_OPTIONS.map((opt) => {
                const active = studioState.expression === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => updateStudioState({ expression: opt.id })}
                    title={`${opt.label} (${opt.viLabel}) — Hotkey ${opt.hotkey}`}
                    className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] transition-colors ${
                      active
                        ? 'bg-[#15234a]/90 text-[#f2f6ff] border border-[#4fd0e8]/35'
                        : 'border border-transparent text-[#9aa8bf] hover:bg-white/[0.06] hover:text-[#edf3fc]'
                    }`}
                  >
                    <kbd className="font-mono-num text-[10px] text-[#4fd0e8]">
                      {opt.hotkey}
                    </kbd>
                    <span>{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </>
      )}

      {/* Brief unobtrusive toast ONLY when interactively hiding HUD via H/button */}
      {!hudVisible && hudToastVisible && (
        <div className="pointer-events-none fixed bottom-5 left-1/2 z-30 -translate-x-1/2">
          <div className="studio-glass rounded-full px-4 py-1.5 text-xs text-[#dce5f5]">
            HUD hidden for OBS capture — press{' '}
            <kbd className="font-mono-num mx-1 rounded bg-white/10 px-1.5 py-0.5 text-[11px] text-[#4fd0e8]">
              H
            </kbd>{' '}
            to restore
          </div>
        </div>
      )}

      <DropOverlay visible={isDraggingFiles} />
    </main>
  );
}

export default App;

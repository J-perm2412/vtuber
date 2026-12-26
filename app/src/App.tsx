import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  isValidBindingsJson,
  parseLive2DModel3FileSet,
  type Live2DModelDescriptor,
} from './adapters/live2dAdapter';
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
  parseInitialQueryConfig,
  saveCustomCameraPresets,
  type CameraFraming,
  type CameraPresetItem,
} from './ui/presets';
import { TopBar, type StudioTelemetry } from './ui/TopBar';

export interface VtuberDebugState {
  ready: boolean;
  mode: TrackingMode;
  backgroundMode: BackgroundMode;
  hudVisible: boolean;
  pose: Rig25DPose;
  rigInfo: Rig25DDebugInfo | null;
}

export interface VtuberDebugApi {
  setPose: (pose: Partial<Rig25DPose> | NamedPosePreset) => void;
  playMotion: (id: MotionPresetId) => void;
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

const DEFAULT_RIG_URL = '/character/bindings.json';
const BUILTIN_RIG_LABEL = 'Kazusa 2.5D Live2D Rig';

const HOTKEY_TO_EXPRESSION: Record<string, ExpressionPreset> = {
  '1': 'calm',
  '2': 'gentle_smile',
  '3': 'blush',
  '4': 'melancholic',
  '5': 'surprised',
  '0': 'calm',
};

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

export function App() {
  const initialQuery = useMemo(
    () =>
      parseInitialQueryConfig(
        typeof window !== 'undefined' ? window.location.search : '',
      ),
    [],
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
    canvasWidth: 1500,
    canvasHeight: 2388,
    rigLabel: BUILTIN_RIG_LABEL,
    isCustomSource: false,
  });

  // Synchronous refs for the 60fps loop, pointer drag, and window.__VTUBER_DEBUG__
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<Rig25DStage | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const stateRef = useRef<StudioControlsState>(studioState);
  const manualPoseRef = useRef<Rig25DPose>(manualPose);
  const livePoseRef = useRef<Rig25DPose>(livePose);
  const activeMotionRef = useRef<MotionPresetId | null>(null);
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
  }>({
    active: false,
    pointerId: -1,
    startX: 0,
    startY: 0,
    origPanX: 0,
    origPanY: 0,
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
    const stage = stageRef.current;
    if (!stage) return;
    stage.setVisualOptions({
      backgroundMode: next.backgroundMode,
      rimIntensity: next.rimIntensity,
      particlesEnabled:
        next.backgroundMode === 'piano' ? next.particlesEnabled : false,
      physicsEnabled: next.physicsEnabled,
      zoom: next.camera.zoom,
      panX: next.camera.panX,
      panY: next.camera.panY,
    });
  }, []);

  const syncCursorLookAtToStage = useCallback(
    (next: StudioControlsState = stateRef.current) => {
      const stage = stageRef.current;
      if (!stage) return;
      const enabled =
        !isDebugQuery && next.cursorLookAt && next.trackingMode === 'demo';
      stage.setCursorLookAt(
        enabled ? pointerNormRef.current.x : 0,
        enabled ? pointerNormRef.current.y : 0,
        enabled,
      );
    },
    [isDebugQuery],
  );

  const handlePlayMotion = useCallback((id: MotionPresetId) => {
    const stage = stageRef.current;
    if (!stage) return;
    stage.playMotion(id);
    activeMotionRef.current = id;
    setActiveMotion(id);
  }, []);

  const handleStopMotion = useCallback(() => {
    stageRef.current?.stopMotion();
    activeMotionRef.current = null;
    setActiveMotion(null);
  }, []);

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

      pushVisualOptionsToStage(next);
      syncCursorLookAtToStage(next);

      // Keep manual pose expression in sync when user changes expression in Pose Lab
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
        stageRef.current?.setPose(updatedPose);
      }
    },
    [pushVisualOptionsToStage, syncCursorLookAtToStage, syncDocumentBackground],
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

      // Stop any active motion and disable cursor look-at so QA/manual poses stay 100% deterministic
      stageRef.current?.stopMotion();
      activeMotionRef.current = null;
      setActiveMotion(null);
      stageRef.current?.setCursorLookAt(0, 0, false);

      stageRef.current?.setPose(nextPose, { immediate: options.immediate });
    },
    [],
  );

  // Sync document background on initial boot & mode transitions
  useEffect(() => {
    syncDocumentBackground(studioState.backgroundMode);
  }, [studioState.backgroundMode, syncDocumentBackground]);

  // Mount PixiJS v8 Rig25DStage & 60fps tracking loop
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

    const stage = new Rig25DStage();
    stageRef.current = stage;

    void stage
      .init(container, DEFAULT_RIG_URL)
      .then(() => {
        if (cancelled) return;
        rigReadyRef.current = true;
        pushVisualOptionsToStage(stateRef.current);
        syncCursorLookAtToStage(stateRef.current);

        // If booted with ?pose=... or switched to pose mode during boot, snap & settle immediately!
        if (stateRef.current.trackingMode === 'pose') {
          stage.stopMotion();
          stage.setCursorLookAt(0, 0, false);
          stage.setPose(manualPoseRef.current, { immediate: true });
        }

        const info = stage.getDebugInfo();
        setTelemetry((prev) => ({
          ...prev,
          rigReady: info.ready,
          layerCount: info.layerCount,
          canvasWidth: info.canvasWidth,
          canvasHeight: info.canvasHeight,
        }));
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const reason = err instanceof Error ? err.message : String(err);
        setWebglError(
          `Unable to initialize 2.5D PixiJS WebGL Stage (${reason}). Verify WebGL support and character rig assets at ${DEFAULT_RIG_URL}.`,
        );
      });

    // Responsive viewport resize
    const handleResize = () => {
      const rect = container.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        stage.resize(Math.round(rect.width), Math.round(rect.height));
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
          stage.setPose(pose);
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
          stage.setPose(smoothed);
        } else if (current.trackingMode === 'audio') {
          const sampled = audioDriver.sampleRig25DPose(
            elapsedSec,
            current.expression,
          );
          hasSignal = sampled.hasSignal;
          audioLevel = audioDriver.getAudioLevel();
          const smoothed = poseFilter.filter(sampled.pose, nowMs / 1000);
          livePoseRef.current = smoothed;
          stage.setPose(smoothed);
        }
        // In 'pose' mode, manualPose is applied directly via sliders / presets / __VTUBER_DEBUG__

        const stageMotion = stage.getActiveMotion();
        if (stageMotion !== activeMotionRef.current) {
          activeMotionRef.current = stageMotion;
          setActiveMotion(stageMotion);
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
      window.cancelAnimationFrame(rafId);
      resizeObserver?.disconnect();
      window.removeEventListener('resize', handleResize);
      faceTracker.dispose();
      audioDriver.dispose();
      stage.destroy();
      stageRef.current = null;
      rigReadyRef.current = false;
      revokeCustomBlobUrls();
    };
  }, [pushVisualOptionsToStage, revokeCustomBlobUrls, syncCursorLookAtToStage]);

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

  // Track pointer position across the viewport for natural Cursor Look-At in Demo mode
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
      stageRef.current?.setCursorLookAt(
        enabled ? nx : 0,
        enabled ? ny : 0,
        enabled,
      );
    };

    const handleRecenter = () => {
      pointerNormRef.current = { x: 0, y: 0 };
      const enabled =
        !isDebugQuery &&
        stateRef.current.cursorLookAt &&
        stateRef.current.trackingMode === 'demo';
      stageRef.current?.setCursorLookAt(0, 0, enabled);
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
      playMotion: (id) => {
        handlePlayMotion(id);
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
          stageRef.current?.setPose(manualPoseRef.current, { immediate: true });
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
          stageRef.current?.setPose(manualPoseRef.current, { immediate: true });
        }
      },
      getState: () => {
        const rigInfo = stageRef.current?.getDebugInfo() ?? null;
        return {
          ready: Boolean(rigReadyRef.current && rigInfo?.ready),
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

  // Handle dropped or selected Live2D .model3.json OR custom rig_data.json files
  const handleImportedFiles = useCallback(
    async (fileList: FileList | File[]) => {
      const files = Array.from(fileList);
      if (files.length === 0) return;

      const hasModel3 = files.some((f) =>
        f.name.toLowerCase().endsWith('.model3.json'),
      );
      if (hasModel3) {
        const result = await parseLive2DModel3FileSet(files);
        if (!result.ok) {
          setStatusMessage({
            level: 'error',
            text: result.errors.join(' '),
          });
          return;
        }
        setLive2dDescriptor(result.descriptor);
        setPanelOpen(true);
        setActiveTab('tracking');
        setTelemetry((prev) => ({
          ...prev,
          rigLabel: `${result.descriptor.modelName} (Live2D Telemetry)`,
          isCustomSource: true,
        }));
        setStatusMessage({
          level: 'info',
          text: `Validated Live2D Cubism v${result.descriptor.version} manifest (${result.descriptor.sourceFileName}). Live parameter telemetry active alongside 2.5D Artwork Rig.`,
        });
        return;
      }

      const psdFile = files.find((f) => f.name.toLowerCase().endsWith('.psd'));
      if (psdFile) {
        setStatusMessage({
          level: 'info',
          text: `Detected PSD "${psdFile.name}". Place it at assets/ref/character_layers.psd and run "python3 -m pipeline.run_all --mode psd" to slice & hot-reload bindings.json, or drop bindings.json + layer PNGs directly here.`,
        });
        return;
      }

      const rigJsonFile = files.find((f) =>
        f.name.toLowerCase().endsWith('.json'),
      );
      if (!rigJsonFile) {
        setStatusMessage({
          level: 'warning',
          text: 'Please drop a Live2D .model3.json, a bindings.json (+ layer PNGs), or a layered .psd file.',
        });
        return;
      }

      try {
        const text = await rigJsonFile.text();
        const parsed = JSON.parse(text) as unknown;
        if (!isValidBindingsJson(parsed)) {
          setStatusMessage({
            level: 'error',
            text: `Invalid bindings manifest "${rigJsonFile.name}". Expected Live2D .model3.json or v2 bindings.json with canvas_size, deformer_tree, and parts.`,
          });
          return;
        }

        const bindingsData = parsed as BindingsData;
        const stage = stageRef.current;
        if (!stage) return;

        // If companion layer PNGs were dropped alongside bindings.json, bind them via PixiJS textures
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

        await stage.loadBindings(effectiveBindings, undefined, '/character');
        setLive2dDescriptor(null);
        const info = stage.getDebugInfo();
        setTelemetry((prev) => ({
          ...prev,
          rigReady: info.ready,
          layerCount: info.layerCount,
          canvasWidth: info.canvasWidth,
          canvasHeight: info.canvasHeight,
          rigLabel: rigJsonFile.name,
          isCustomSource: true,
        }));
        setStatusMessage({
          level: 'info',
          text: `Loaded custom 2.5D bindings "${rigJsonFile.name}" (${info.layerCount} parts).`,
        });
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        setStatusMessage({
          level: 'error',
          text: `Failed to load bindings manifest (${reason}).`,
        });
      }
    },
    [revokeCustomBlobUrls],
  );

  // Window-wide Drag & Drop for Live2D .model3.json / bindings.json / .psd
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
      const files = e.dataTransfer?.files;
      if (!files || files.length === 0) return;
      void handleImportedFiles(files);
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
    setLive2dDescriptor(null);
    revokeCustomBlobUrls();
    const stage = stageRef.current;
    if (stage) {
      try {
        await stage.loadBindings(DEFAULT_RIG_URL);
        const info = stage.getDebugInfo();
        setTelemetry((prev) => ({
          ...prev,
          rigReady: info.ready,
          layerCount: info.layerCount,
          canvasWidth: info.canvasWidth,
          canvasHeight: info.canvasHeight,
          rigLabel: BUILTIN_RIG_LABEL,
          isCustomSource: false,
        }));
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        setStatusMessage({
          level: 'error',
          text: `Could not reload built-in rig (${reason}).`,
        });
        return;
      }
    } else {
      setTelemetry((prev) => ({
        ...prev,
        rigLabel: BUILTIN_RIG_LABEL,
        isCustomSource: false,
      }));
    }
    setStatusMessage({
      level: 'info',
      text: 'Switched back to built-in 2.5D Artwork Rig.',
    });
  }, [revokeCustomBlobUrls]);

  // Interactive viewport wheel zoom (non-passive native listener prevents Chromium console warnings)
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
    };
    setIsPanning(true);
  };

  const handleViewportPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const pan = panStateRef.current;
    if (!pan.active || pan.pointerId !== e.pointerId) return;
    const dx = e.clientX - pan.startX;
    const dy = e.clientY - pan.startY;
    const nextCamera = clampCameraFraming({
      zoom: stateRef.current.camera.zoom,
      panX: pan.origPanX + dx,
      panY: pan.origPanY + dy,
    });
    setActiveCameraPresetId(null);
    updateStudioState({ camera: nextCamera });
  };

  const handleViewportPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (panStateRef.current.pointerId === e.pointerId) {
      panStateRef.current.active = false;
      panStateRef.current.pointerId = -1;
      setIsPanning(false);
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
      stageRef.current?.setPose(manualPoseRef.current);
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
      {/* Hidden Multi-File Picker for Live2D .model3.json & custom rig_data.json */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".json,.model3.json,.moc3,.png"
        onChange={handleFileInputChange}
        className="hidden"
        aria-hidden="true"
      />

      {/* Full-Viewport PixiJS v8 2.5D WebGL Canvas Container */}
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
              2.5D WebGL Stage Unavailable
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

      {/* Brief unobtrusive toast ONLY when interactively hiding HUD via H/button (NEVER on ?hud=0 or debug hook) */}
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

      {/* Full-viewport Live2D / Rig Drag & Drop Scrim */}
      <DropOverlay visible={isDraggingFiles} />
    </main>
  );
}

export default App;

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { EmotionPresetId } from './tracking/types';
import {
  VNSceneManager,
  type StudioRuntimeState,
  type StudioTelemetry,
} from './vfx/vnSceneManager';
import { probeDefaultVrmModel } from './vrm/vrmLoader';
import { ControlPanel, type ControlTab } from './ui/ControlPanel';
import { DropOverlay } from './ui/DropOverlay';
import {
  buildObsBrowserSourceUrl,
  DEFAULT_CAMERA_PRESET,
  EMOTION_OPTIONS,
  loadCustomCameraPresets,
  parseInitialQueryConfig,
  saveCustomCameraPresets,
  type CameraPresetItem,
} from './ui/presets';
import { TopBar } from './ui/TopBar';

const HOTKEY_TO_EMOTION: Record<string, EmotionPresetId> = {
  '1': 'gentleSmile',
  '2': 'melancholic',
  '3': 'softBlush',
  '4': 'surprised',
  '5': 'closedEyes',
  '0': 'neutral',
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

export function App() {
  const initialQuery = useMemo(
    () =>
      parseInitialQueryConfig(
        typeof window !== 'undefined' ? window.location.search : '',
      ),
    [],
  );

  const [studioState, setStudioState] = useState<StudioRuntimeState>(() => ({
    trackingMode: initialQuery.trackingMode,
    demoTalking: true,
    springPhysicsEnabled: true,
    filterParams: {
      minCutoff: 1.2,
      beta: 0.35,
      dCutoff: 1.0,
    },
    emotion: 'neutral',
    backgroundMode: initialQuery.backgroundMode,
    rimIntensity: 1.15,
    rimAzimuthDeg: -132,
    rimElevationDeg: 28,
    bloomEnabled: true,
    bloomStrength: 0.18,
    particlesEnabled: initialQuery.backgroundMode === 'piano',
  }));

  const [hudVisible, setHudVisible] = useState<boolean>(initialQuery.hudVisible);
  const [hudToastVisible, setHudToastVisible] = useState<boolean>(false);
  const [panelOpen, setPanelOpen] = useState<boolean>(true);
  const [activeTab, setActiveTab] = useState<ControlTab>('tracking');
  const [showAlphaGrid, setShowAlphaGrid] = useState<boolean>(true);
  const [isDraggingVrm, setIsDraggingVrm] = useState<boolean>(false);
  const [obsCopied, setObsCopied] = useState<boolean>(false);
  const [webglError, setWebglError] = useState<string | null>(null);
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
    avatarName: 'Nocturne VN Heroine (Built-in)',
    avatarKind: 'placeholder',
    vrmVersion: 'stylized',
    blendshapeCount: 17,
  });

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const managerRef = useRef<VNSceneManager | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dragDepthRef = useRef<number>(0);
  const toastTimerRef = useRef<number | null>(null);
  const initialStateRef = useRef<StudioRuntimeState>(studioState);

  const updateStudioState = useCallback(
    (partial: Partial<StudioRuntimeState>) => {
      setStudioState((prev) => {
        const effectivePartial: Partial<StudioRuntimeState> = { ...partial };
        // Keep chroma and transparent OBS captures spotless when switching modes;
        // users can still manually re-enable particles anytime in the VFX tab.
        if (
          partial.backgroundMode !== undefined &&
          partial.backgroundMode !== prev.backgroundMode &&
          partial.particlesEnabled === undefined
        ) {
          effectivePartial.particlesEnabled = partial.backgroundMode === 'piano';
        }

        const next: StudioRuntimeState = {
          ...prev,
          ...effectivePartial,
          filterParams: effectivePartial.filterParams
            ? { ...effectivePartial.filterParams }
            : prev.filterParams,
        };
        managerRef.current?.updateState(effectivePartial);
        return next;
      });
    },
    [],
  );

  // Mount Three.js / VRM Scene Manager once
  useEffect(() => {
    const container = viewportRef.current;
    if (!container) return;

    let cancelled = false;
    let manager: VNSceneManager;

    try {
      manager = new VNSceneManager(
        container,
        initialStateRef.current,
        DEFAULT_CAMERA_PRESET.pose,
        {
          onTelemetry: (next) => {
            if (!cancelled) setTelemetry(next);
          },
          onStatusMessage: (msg) => {
            if (!cancelled) setStatusMessage(msg);
          },
        },
      );
      managerRef.current = manager;
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      setWebglError(
        `Unable to initialize WebGL 3D viewport (${reason}). Verify hardware acceleration or WebGL support in your browser.`,
      );
      return;
    }

    // Quietly probe /models/avatar.vrm on startup without noisy 404 errors
    void probeDefaultVrmModel('/models/avatar.vrm').then((buffer) => {
      if (!cancelled && buffer && managerRef.current) {
        void managerRef.current.loadVrmBuffer(buffer, 'avatar.vrm');
      }
    });

    return () => {
      cancelled = true;
      manager.dispose();
      managerRef.current = null;
    };
  }, []);

  // Keep document background transparent for OBS Browser Source
  useEffect(() => {
    if (studioState.backgroundMode === 'chroma') {
      document.documentElement.style.background = '#00FF00';
      document.body.style.background = '#00FF00';
    } else {
      document.documentElement.style.background = 'transparent';
      document.body.style.background = 'transparent';
    }
  }, [studioState.backgroundMode]);

  const toggleHudVisibility = useCallback(() => {
    setHudVisible((prev) => {
      const next = !prev;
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
      return next;
    });
  }, []);

  // Keyboard shortcuts: H toggles HUD, 1-5 toggle emotions, 0 resets to neutral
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

      const mappedEmotion = HOTKEY_TO_EMOTION[key];
      if (mappedEmotion) {
        event.preventDefault();
        setStudioState((prev) => {
          const nextEmotion: EmotionPresetId =
            mappedEmotion !== 'neutral' && prev.emotion === mappedEmotion
              ? 'neutral'
              : mappedEmotion;
          managerRef.current?.updateState({ emotion: nextEmotion });
          return { ...prev, emotion: nextEmotion };
        });
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, [toggleHudVisibility]);

  // Window-wide Drag & Drop for .vrm files
  useEffect(() => {
    const handleDragEnter = (e: DragEvent) => {
      e.preventDefault();
      dragDepthRef.current += 1;
      setIsDraggingVrm(true);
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
        setIsDraggingVrm(false);
      }
    };
    const handleDrop = (e: DragEvent) => {
      e.preventDefault();
      dragDepthRef.current = 0;
      setIsDraggingVrm(false);
      const files = e.dataTransfer?.files;
      if (!files || files.length === 0) return;

      const vrmFile = Array.from(files).find((f) =>
        f.name.toLowerCase().endsWith('.vrm'),
      );
      if (!vrmFile) {
        setStatusMessage({
          level: 'warning',
          text: 'Please drop a valid .vrm file (VRM 0.x or VRM 1.0).',
        });
        return;
      }
      void managerRef.current?.loadVrmFile(vrmFile);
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
  }, []);

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.vrm')) {
      setStatusMessage({
        level: 'warning',
        text: 'Selected file must use the .vrm extension.',
      });
      return;
    }
    void managerRef.current?.loadVrmFile(file);
  };

  const handleApplyCameraPreset = (preset: CameraPresetItem) => {
    managerRef.current?.applyCameraPose(preset.pose);
    setActiveCameraPresetId(preset.id);
  };

  const handleSaveCustomPreset = (label: string) => {
    const pose = managerRef.current?.getCameraPose();
    if (!pose) return;
    const item: CameraPresetItem = {
      id: `custom-${Date.now()}`,
      label,
      pose,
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
    managerRef.current?.applyCameraPose(DEFAULT_CAMERA_PRESET.pose);
    setActiveCameraPresetId(DEFAULT_CAMERA_PRESET.id);
  };

  const handleCopyObsUrl = () => {
    const obsUrl = buildObsBrowserSourceUrl(
      studioState.trackingMode,
      studioState.backgroundMode === 'chroma' ? 'chroma' : 'transparent',
    );
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(obsUrl).catch(() => {
        // Fallback silently if clipboard denied in insecure context
      });
    }
    setObsCopied(true);
    window.setTimeout(() => setObsCopied(false), 2000);
  };

  const handleToggleDemoMode = () => {
    const nextMode = studioState.trackingMode === 'demo' ? 'webcam' : 'demo';
    updateStudioState({ trackingMode: nextMode });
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
      {/* Hidden VRM File Picker */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".vrm"
        onChange={handleFileInputChange}
        className="hidden"
        aria-hidden="true"
      />

      {/* Full-Viewport 3D WebGL Canvas Container */}
      <div
        ref={viewportRef}
        id="vrm-viewport"
        className="absolute inset-0 h-full w-full"
      />

      {/* Graceful WebGL Fallback Notice */}
      {webglError && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#080b14] p-6">
          <div className="studio-glass max-w-md rounded-2xl p-6 text-center">
            <h2 className="font-editorial text-2xl font-medium text-[#f2f4f9]">
              WebGL Viewport Unavailable
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-[#98a6be]">
              {webglError}
            </p>
          </div>
        </div>
      )}

      {/* Collapsible OBS-Ready Studio HUD */}
      {hudVisible && !webglError && (
        <>
          <TopBar
            telemetry={telemetry}
            trackingMode={studioState.trackingMode}
            panelOpen={panelOpen}
            onTogglePanel={() => setPanelOpen((prev) => !prev)}
            onToggleDemoMode={handleToggleDemoMode}
            onOpenVrmPicker={() => fileInputRef.current?.click()}
            onUseBuiltInDemo={() => managerRef.current?.useBuiltInVNAvatar()}
            onHideHud={toggleHudVisibility}
          />

          {panelOpen && (
            <ControlPanel
              state={studioState}
              telemetry={telemetry}
              statusMessage={statusMessage}
              activeTab={activeTab}
              onChangeTab={setActiveTab}
              onUpdateState={updateStudioState}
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
              onUseBuiltInDemo={() => managerRef.current?.useBuiltInVNAvatar()}
            />
          )}

          {/* Subtle bottom-left expression hotkey strip for live performance */}
          <div className="pointer-events-none fixed bottom-4 left-4 z-20 hidden sm:flex sm:left-6">
            <div className="studio-glass-subtle pointer-events-auto flex items-center gap-1 rounded-xl p-1">
              {EMOTION_OPTIONS.map((opt) => {
                const active = studioState.emotion === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      const next: EmotionPresetId =
                        active && opt.id !== 'neutral' ? 'neutral' : opt.id;
                      updateStudioState({ emotion: next });
                    }}
                    className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] transition-colors ${
                      active
                        ? 'bg-[#a6c4eb]/20 text-[#f2f6ff]'
                        : 'text-[#9aa8bf] hover:bg-white/[0.06] hover:text-[#edf3fc]'
                    }`}
                  >
                    <kbd className="font-mono-num text-[10px] text-[#a6c4eb]">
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

      {/* Brief unobtrusive toast when interactively hiding HUD (never shown on ?hud=0 boot) */}
      {!hudVisible && hudToastVisible && (
        <div className="pointer-events-none fixed bottom-5 left-1/2 z-30 -translate-x-1/2">
          <div className="studio-glass rounded-full px-4 py-1.5 text-xs text-[#dce5f5]">
            HUD hidden for OBS capture — press{' '}
            <kbd className="font-mono-num mx-1 rounded bg-white/10 px-1.5 py-0.5 text-[11px] text-[#a6c4eb]">
              H
            </kbd>{' '}
            to restore
          </div>
        </div>
      )}

      {/* Full-viewport VRM Drag & Drop Scrim */}
      <DropOverlay visible={isDraggingVrm} />
    </main>
  );
}

export default App;

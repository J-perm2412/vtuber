import { useState } from 'react';
import {
  Camera,
  Check,
  Copy,
  Mic,
  Plus,
  RotateCcw,
  Smile,
  Sparkles,
  SunMedium,
  Trash2,
  Video,
  Waves,
} from 'lucide-react';
import type {
  BackgroundMode,
  EmotionPresetId,
  TrackingMode,
} from '../tracking/types';
import type { StudioRuntimeState, StudioTelemetry } from '../vfx/vnSceneManager';
import {
  BUILTIN_CAMERA_PRESETS,
  EMOTION_OPTIONS,
  type CameraPresetItem,
} from './presets';

export type ControlTab = 'tracking' | 'expressions' | 'lighting' | 'camera';

interface ControlPanelProps {
  state: StudioRuntimeState;
  telemetry: StudioTelemetry;
  statusMessage: { level: 'info' | 'warning' | 'error'; text: string } | null;
  activeTab: ControlTab;
  onChangeTab: (tab: ControlTab) => void;
  onUpdateState: (partial: Partial<StudioRuntimeState>) => void;
  showAlphaGrid: boolean;
  onToggleAlphaGrid: (show: boolean) => void;
  customPresets: CameraPresetItem[];
  activeCameraPresetId: string | null;
  onApplyCameraPreset: (preset: CameraPresetItem) => void;
  onSaveCustomPreset: (label: string) => void;
  onDeleteCustomPreset: (id: string) => void;
  onResetCamera: () => void;
  onCopyObsUrl: () => void;
  obsCopied: boolean;
  onUseBuiltInDemo: () => void;
}

const TABS: Array<{ id: ControlTab; label: string }> = [
  { id: 'tracking', label: 'Tracking' },
  { id: 'expressions', label: 'Emotions' },
  { id: 'lighting', label: 'VFX' },
  { id: 'camera', label: 'Camera' },
];

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <div className="mb-2 text-[10px] font-medium uppercase tracking-[0.14em] text-[#8392ab]">
      {children}
    </div>
  );
}

function ToggleRow({
  id,
  label,
  hint,
  checked,
  onChange,
}: {
  id: string;
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3 py-1.5">
      <div className="min-w-0">
        <label
          htmlFor={id}
          className="block cursor-pointer text-xs font-medium text-[#e4ebf7]"
        >
          {label}
        </label>
        {hint && <p className="text-[11px] text-[#7c8ba3]">{hint}</p>}
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors ${
          checked
            ? 'border-[#a6c4eb]/45 bg-[#a6c4eb]/30'
            : 'border-white/12 bg-white/[0.06]'
        }`}
      >
        <span
          className={`inline-block h-3.5 w-3.5 transform rounded-full transition-transform ${
            checked
              ? 'translate-x-4 bg-[#f2f6ff]'
              : 'translate-x-0.5 bg-[#8a97ad]'
          }`}
        />
      </button>
    </div>
  );
}

function SliderRow({
  id,
  label,
  value,
  min,
  max,
  step,
  displayValue,
  onChange,
}: {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  displayValue: string;
  onChange: (value: number) => void;
}) {
  return (
    <div className="space-y-1.5 py-1">
      <div className="flex items-center justify-between text-xs">
        <label htmlFor={id} className="text-[#ccd6e6]">
          {label}
        </label>
        <span className="font-mono-num text-[11px] text-[#a6c4eb]">
          {displayValue}
        </span>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="studio-slider"
      />
    </div>
  );
}

export function ControlPanel({
  state,
  telemetry,
  statusMessage,
  activeTab,
  onChangeTab,
  onUpdateState,
  showAlphaGrid,
  onToggleAlphaGrid,
  customPresets,
  activeCameraPresetId,
  onApplyCameraPreset,
  onSaveCustomPreset,
  onDeleteCustomPreset,
  onResetCamera,
  onCopyObsUrl,
  obsCopied,
  onUseBuiltInDemo,
}: ControlPanelProps) {
  const [presetName, setPresetName] = useState('');

  const handleSavePreset = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = presetName.trim();
    onSaveCustomPreset(trimmed || `Custom ${customPresets.length + 1}`);
    setPresetName('');
  };

  return (
    <aside
      aria-label="Studio Controls"
      className="studio-glass fixed right-4 top-[68px] z-20 flex max-h-[calc(100vh-88px)] w-[310px] flex-col overflow-hidden rounded-2xl sm:right-6"
    >
      {/* Compact 4-tab navigation */}
      <nav
        aria-label="Inspector Tabs"
        className="grid grid-cols-4 border-b border-white/[0.08] p-1.5"
      >
        {TABS.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              id={`tab-${tab.id}`}
              type="button"
              onClick={() => onChangeTab(tab.id)}
              className={`rounded-lg py-1.5 text-[11px] font-medium tracking-wide transition-colors ${
                active
                  ? 'bg-white/[0.11] text-[#f5f8ff]'
                  : 'text-[#8e9cb4] hover:bg-white/[0.04] hover:text-[#d8e1f0]'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </nav>

      {/* Scrollable tab body */}
      <div className="studio-scroll flex-1 space-y-4 overflow-y-auto p-4">
        {statusMessage && (
          <div
            role="status"
            className={`rounded-xl border px-3 py-2 text-[11px] leading-relaxed ${
              statusMessage.level === 'error'
                ? 'border-rose-400/25 bg-rose-950/40 text-rose-200'
                : statusMessage.level === 'warning'
                  ? 'border-amber-300/25 bg-amber-950/35 text-amber-100'
                  : 'border-[#a6c4eb]/25 bg-[#a6c4eb]/10 text-[#dce9fa]'
            }`}
          >
            {statusMessage.text}
          </div>
        )}

        {/* TAB 1: TRACKING */}
        {activeTab === 'tracking' && (
          <div className="space-y-4">
            <div>
              <SectionLabel>Input Source</SectionLabel>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { id: 'demo', label: 'Demo', icon: Sparkles },
                    { id: 'webcam', label: 'Webcam', icon: Video },
                    { id: 'audio', label: 'Audio', icon: Mic },
                  ] as Array<{
                    id: TrackingMode;
                    label: string;
                    icon: typeof Sparkles;
                  }>
                ).map(({ id, label, icon: Icon }) => {
                  const selected = state.trackingMode === id;
                  return (
                    <button
                      key={id}
                      id={`mode-${id}`}
                      type="button"
                      onClick={() => onUpdateState({ trackingMode: id })}
                      className={`flex flex-col items-center gap-1 rounded-xl border px-2 py-2.5 text-[11px] font-medium transition-colors ${
                        selected
                          ? 'border-[#a6c4eb]/40 bg-[#a6c4eb]/15 text-[#f2f6ff]'
                          : 'border-white/[0.07] bg-white/[0.02] text-[#96a4bc] hover:bg-white/[0.06] hover:text-[#e2eaf7]'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      <span>{label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {state.trackingMode === 'audio' && (
              <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-3">
                <div className="mb-1.5 flex items-center justify-between text-[11px] text-[#a7b4c9]">
                  <span className="inline-flex items-center gap-1.5">
                    <Waves className="h-3.5 w-3.5 text-[#a6c4eb]" />
                    Mic Vocal Energy
                  </span>
                  <span className="font-mono-num">
                    {Math.round(telemetry.audioLevel * 100)}%
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                  <div
                    className="h-full rounded-full bg-[#a6c4eb] transition-[width] duration-75"
                    style={{ width: `${Math.min(100, telemetry.audioLevel * 100)}%` }}
                  />
                </div>
              </div>
            )}

            <div className="divide-y divide-white/[0.06] rounded-xl border border-white/[0.07] bg-white/[0.02] px-3 py-1">
              {state.trackingMode === 'demo' && (
                <ToggleRow
                  id="toggle-demo-speech"
                  label="Conversational Lip-Sync"
                  hint="Vowel-rich talking waves in Demo Mode"
                  checked={state.demoTalking}
                  onChange={(demoTalking) => onUpdateState({ demoTalking })}
                />
              )}
              <ToggleRow
                id="toggle-spring-physics"
                label="SpringBone Hair & Tulle"
                hint="Damped pendulum inertia on head motion"
                checked={state.springPhysicsEnabled}
                onChange={(springPhysicsEnabled) =>
                  onUpdateState({ springPhysicsEnabled })
                }
              />
            </div>

            <div>
              <div className="mb-2 flex items-center justify-between">
                <SectionLabel>One-Euro Smoothing</SectionLabel>
                <button
                  id="btn-reset-filter"
                  type="button"
                  onClick={() =>
                    onUpdateState({
                      filterParams: { minCutoff: 1.2, beta: 0.35, dCutoff: 1.0 },
                    })
                  }
                  className="mb-2 text-[10px] text-[#8fa1bc] transition-colors hover:text-[#edf4ff]"
                >
                  Reset
                </button>
              </div>
              <div className="space-y-2 rounded-xl border border-white/[0.07] bg-white/[0.02] p-3">
                <SliderRow
                  id="slider-min-cutoff"
                  label="Rest Smoothing (minCutoff)"
                  value={state.filterParams.minCutoff}
                  min={0.2}
                  max={4.0}
                  step={0.05}
                  displayValue={`${state.filterParams.minCutoff.toFixed(2)} Hz`}
                  onChange={(minCutoff) =>
                    onUpdateState({
                      filterParams: { ...state.filterParams, minCutoff },
                    })
                  }
                />
                <SliderRow
                  id="slider-beta"
                  label="Motion Response (beta)"
                  value={state.filterParams.beta}
                  min={0}
                  max={2.0}
                  step={0.05}
                  displayValue={state.filterParams.beta.toFixed(2)}
                  onChange={(beta) =>
                    onUpdateState({
                      filterParams: { ...state.filterParams, beta },
                    })
                  }
                />
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: EXPRESSIONS */}
        {activeTab === 'expressions' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <SectionLabel>VN Expression Hotkeys</SectionLabel>
              <span className="mb-2 inline-flex items-center gap-1 text-[10px] text-[#7f8da6]">
                <Smile className="h-3 w-3" />
                Keys 1–5 / 0
              </span>
            </div>

            <div className="space-y-1.5">
              {EMOTION_OPTIONS.map((option) => {
                const active = state.emotion === option.id;
                const handleClick = () => {
                  const next: EmotionPresetId =
                    active && option.id !== 'neutral' ? 'neutral' : option.id;
                  onUpdateState({ emotion: next });
                };
                return (
                  <button
                    key={option.id}
                    id={`emotion-${option.id}`}
                    type="button"
                    onClick={handleClick}
                    className={`flex w-full items-center justify-between rounded-xl border px-3 py-2.5 text-left transition-colors ${
                      active
                        ? 'border-[#a6c4eb]/45 bg-[#a6c4eb]/16 text-[#f5f8ff]'
                        : 'border-white/[0.06] bg-white/[0.02] text-[#c7d2e3] hover:bg-white/[0.06] hover:text-white'
                    }`}
                  >
                    <div>
                      <div className="text-xs font-medium">{option.label}</div>
                      <div className="text-[11px] text-[#7f8ea6]">
                        {option.subtitle}
                      </div>
                    </div>
                    <kbd
                      className={`font-mono-num rounded-md px-2 py-0.5 text-[11px] ${
                        active
                          ? 'bg-[#a6c4eb]/25 text-[#f2f7ff]'
                          : 'bg-white/[0.06] text-[#8d9cb4]'
                      }`}
                    >
                      {option.hotkey}
                    </kbd>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* TAB 3: LIGHTING & VFX */}
        {activeTab === 'lighting' && (
          <div className="space-y-4">
            <div>
              <div className="mb-2 flex items-center justify-between">
                <SectionLabel>Blue-Violet Rim Light</SectionLabel>
                <span className="font-mono-num mb-2 inline-flex items-center gap-1.5 text-[10px] text-[#98a8c4]">
                  <span
                    className="h-2.5 w-2.5 rounded-full border border-white/25"
                    style={{ backgroundColor: '#7A8CFF' }}
                  />
                  #7A8CFF
                </span>
              </div>
              <div className="space-y-2 rounded-xl border border-white/[0.07] bg-white/[0.02] p-3">
                <SliderRow
                  id="slider-rim-intensity"
                  label="Rim Intensity"
                  value={state.rimIntensity}
                  min={0}
                  max={2.5}
                  step={0.05}
                  displayValue={state.rimIntensity.toFixed(2)}
                  onChange={(rimIntensity) => onUpdateState({ rimIntensity })}
                />
                <SliderRow
                  id="slider-rim-azimuth"
                  label="Azimuth Angle"
                  value={state.rimAzimuthDeg}
                  min={-180}
                  max={180}
                  step={1}
                  displayValue={`${Math.round(state.rimAzimuthDeg)}°`}
                  onChange={(rimAzimuthDeg) => onUpdateState({ rimAzimuthDeg })}
                />
                <SliderRow
                  id="slider-rim-elevation"
                  label="Elevation Angle"
                  value={state.rimElevationDeg}
                  min={-20}
                  max={80}
                  step={1}
                  displayValue={`${Math.round(state.rimElevationDeg)}°`}
                  onChange={(rimElevationDeg) =>
                    onUpdateState({ rimElevationDeg })
                  }
                />
              </div>
            </div>

            <div>
              <SectionLabel>Atmosphere & Post-FX</SectionLabel>
              <div className="space-y-2 rounded-xl border border-white/[0.07] bg-white/[0.02] px-3 py-2">
                <ToggleRow
                  id="toggle-bloom"
                  label="Subtle Concert Bloom"
                  hint={
                    state.backgroundMode === 'piano'
                      ? 'Soft highlight glow over Midnight Piano'
                      : 'Auto-bypassed in Transparent/Chroma for clean key'
                  }
                  checked={state.bloomEnabled}
                  onChange={(bloomEnabled) => onUpdateState({ bloomEnabled })}
                />
                {state.bloomEnabled && state.backgroundMode === 'piano' && (
                  <SliderRow
                    id="slider-bloom-strength"
                    label="Bloom Intensity"
                    value={state.bloomStrength}
                    min={0}
                    max={0.65}
                    step={0.01}
                    displayValue={state.bloomStrength.toFixed(2)}
                    onChange={(bloomStrength) =>
                      onUpdateState({ bloomStrength })
                    }
                  />
                )}
                <div className="border-t border-white/[0.06] pt-1">
                  <ToggleRow
                    id="toggle-particles"
                    label="Floating Light Particles"
                    hint="Drifting moonlight motes in background"
                    checked={state.particlesEnabled}
                    onChange={(particlesEnabled) =>
                      onUpdateState({ particlesEnabled })
                    }
                  />
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between rounded-xl border border-white/[0.06] bg-white/[0.015] px-3 py-2 text-[11px] text-[#8b99b1]">
              <span className="inline-flex items-center gap-1.5">
                <SunMedium className="h-3.5 w-3.5 text-[#a6c4eb]" />
                Soft VN Face Shading
              </span>
              <span className="font-mono-num text-[10px] text-[#a6c4eb]">
                32° Portrait
              </span>
            </div>
          </div>
        )}

        {/* TAB 4: CAMERA & OBS */}
        {activeTab === 'camera' && (
          <div className="space-y-4">
            <div>
              <SectionLabel>Backdrop Mode</SectionLabel>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { id: 'piano', label: 'Piano' },
                    { id: 'transparent', label: 'Alpha OBS' },
                    { id: 'chroma', label: 'Chroma' },
                  ] as Array<{ id: BackgroundMode; label: string }>
                ).map((item) => {
                  const active = state.backgroundMode === item.id;
                  return (
                    <button
                      key={item.id}
                      id={`bg-${item.id}`}
                      type="button"
                      onClick={() => onUpdateState({ backgroundMode: item.id })}
                      className={`rounded-xl border px-2 py-2 text-[11px] font-medium transition-colors ${
                        active
                          ? 'border-[#a6c4eb]/45 bg-[#a6c4eb]/16 text-[#f5f8ff]'
                          : 'border-white/[0.07] bg-white/[0.02] text-[#98a6be] hover:bg-white/[0.06] hover:text-white'
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>

              {state.backgroundMode === 'transparent' && (
                <div className="mt-2 rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-1">
                  <ToggleRow
                    id="toggle-alpha-grid"
                    label="Preview Alpha Grid"
                    hint="Auto-hides when HUD is off (H)"
                    checked={showAlphaGrid}
                    onChange={onToggleAlphaGrid}
                  />
                </div>
              )}
            </div>

            <div>
              <div className="mb-2 flex items-center justify-between">
                <SectionLabel>Framing Presets</SectionLabel>
                <button
                  id="btn-reset-camera"
                  type="button"
                  onClick={onResetCamera}
                  className="mb-2 inline-flex items-center gap-1 text-[10px] text-[#8fa1bc] transition-colors hover:text-white"
                >
                  <RotateCcw className="h-3 w-3" />
                  Reset
                </button>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {BUILTIN_CAMERA_PRESETS.map((preset) => {
                  const active = activeCameraPresetId === preset.id;
                  return (
                    <button
                      key={preset.id}
                      id={`preset-${preset.id}`}
                      type="button"
                      onClick={() => onApplyCameraPreset(preset)}
                      className={`rounded-xl border px-2 py-2 text-[11px] font-medium transition-colors ${
                        active
                          ? 'border-[#a6c4eb]/45 bg-[#a6c4eb]/16 text-[#f5f8ff]'
                          : 'border-white/[0.07] bg-white/[0.02] text-[#98a6be] hover:bg-white/[0.06] hover:text-white'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>

              {/* Save custom camera angle */}
              <form onSubmit={handleSavePreset} className="mt-2.5 flex gap-1.5">
                <input
                  id="input-custom-preset"
                  type="text"
                  value={presetName}
                  onChange={(e) => setPresetName(e.target.value)}
                  placeholder="Save current camera..."
                  maxLength={24}
                  className="min-w-0 flex-1 rounded-xl border border-white/[0.09] bg-black/25 px-2.5 py-1.5 text-xs text-[#edf3fc] placeholder-[#6b7890] outline-none transition-colors focus:border-[#a6c4eb]/45"
                />
                <button
                  id="btn-save-preset"
                  type="submit"
                  className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-white/[0.1] bg-white/[0.06] px-2.5 py-1.5 text-xs font-medium text-[#e4ecf8] transition-colors hover:bg-white/[0.12]"
                  title="Save current OrbitControls camera view"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Save
                </button>
              </form>

              {customPresets.length > 0 && (
                <div className="mt-2 space-y-1">
                  {customPresets.map((preset) => (
                    <div
                      key={preset.id}
                      className="flex items-center justify-between gap-1 rounded-lg border border-white/[0.06] bg-white/[0.02] px-2.5 py-1.5"
                    >
                      <button
                        type="button"
                        onClick={() => onApplyCameraPreset(preset)}
                        className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-xs text-[#d6e0f0] hover:text-white"
                      >
                        <Camera className="h-3 w-3 shrink-0 text-[#8fa5c8]" />
                        <span className="truncate">{preset.label}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteCustomPreset(preset.id)}
                        aria-label={`Delete preset ${preset.label}`}
                        className="rounded p-1 text-[#7b89a1] transition-colors hover:bg-white/[0.08] hover:text-rose-300"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-2 border-t border-white/[0.07] pt-3">
              <SectionLabel>OBS Browser Source</SectionLabel>
              <button
                id="btn-copy-obs-url"
                type="button"
                onClick={onCopyObsUrl}
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-[#a6c4eb]/30 bg-[#a6c4eb]/14 px-3 py-2 text-xs font-medium text-[#edf4ff] transition-colors hover:bg-[#a6c4eb]/22"
              >
                {obsCopied ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-[#8fd4b8]" />
                    <span>Copied OBS Source URL</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5 text-[#a6c4eb]" />
                    <span>Copy OBS URL (?bg=transparent&amp;hud=0)</span>
                  </>
                )}
              </button>
              <p className="text-[11px] leading-relaxed text-[#7c8ba3]">
                Drag &amp; drop any <code className="font-mono-num text-[#b8c9e4]">.vrm</code>{' '}
                file directly onto the canvas, or press{' '}
                <kbd className="font-mono-num rounded bg-white/[0.07] px-1 text-[#c6d6ee]">
                  H
                </kbd>{' '}
                to hide all HUD panels.
              </p>

              {telemetry.avatarKind === 'vrm' && (
                <button
                  type="button"
                  onClick={onUseBuiltInDemo}
                  className="w-full rounded-xl border border-white/[0.08] bg-white/[0.03] px-3 py-1.5 text-xs text-[#b8c6dc] transition-colors hover:bg-white/[0.08] hover:text-white"
                >
                  Restore Built-in VN Bust Demo
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}

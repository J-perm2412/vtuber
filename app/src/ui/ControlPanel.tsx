import { useState } from 'react';
import {
  Camera,
  Check,
  Copy,
  FolderOpen,
  Layers,
  Mic,
  Play,
  Plus,
  RotateCcw,
  Sliders,
  Smile,
  Sparkles,
  Square,
  Trash2,
  User,
  Video,
  Waves,
} from 'lucide-react';
import type { Live2DModelDescriptor } from '../adapters/live2dAdapter';
import type {
  AvatarModelId,
  BuiltInAvatarModelId,
  NativeMotionGroupInfo,
} from '../live2d/types';
import { MOTION_PRESET_LIST, type MotionPresetId } from '../rig25d';
import type {
  BackgroundMode,
  ExpressionPreset,
  NamedPosePreset,
  OneEuroFilterParams,
  Rig25DPose,
  TrackingMode,
  VowelShape,
} from '../tracking/types';
import { Live2DStatusCard } from './Live2DStatusCard';
import {
  BUILTIN_CAMERA_PRESETS,
  EXPRESSION_OPTIONS,
  QA_POSE_OPTIONS,
  VOWEL_OPTIONS,
  type CameraFraming,
  type CameraPresetItem,
} from './presets';
import type { StudioTelemetry } from './TopBar';

export type ControlTab = 'tracking' | 'expressions' | 'lighting' | 'camera';

export interface StudioControlsState {
  trackingMode: TrackingMode;
  demoTalking: boolean;
  cursorLookAt: boolean;
  physicsEnabled: boolean;
  filterParams: OneEuroFilterParams;
  expression: ExpressionPreset;
  backgroundMode: BackgroundMode;
  rimIntensity: number;
  particlesEnabled: boolean;
  camera: CameraFraming;
}

interface ControlPanelProps {
  state: StudioControlsState;
  manualPose: Rig25DPose;
  livePose: Rig25DPose;
  telemetry: StudioTelemetry;
  statusMessage: { level: 'info' | 'warning' | 'error'; text: string } | null;
  live2dDescriptor: Live2DModelDescriptor | null;
  activeTab: ControlTab;
  onChangeTab: (tab: ControlTab) => void;
  onUpdateState: (partial: Partial<StudioControlsState>) => void;
  onUpdateManualPose: (partial: Partial<Rig25DPose>) => void;
  onApplyNamedPose: (preset: NamedPosePreset) => void;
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
  onRestoreBuiltInRig: () => void;
  activeMotion: MotionPresetId | null;
  onPlayMotion: (id: MotionPresetId) => void;
  onStopMotion: () => void;
  activeModelId: AvatarModelId;
  isSwitchingModel: boolean;
  onSelectBuiltInModel: (id: BuiltInAvatarModelId) => void;
  onOpenModelPicker: () => void;
  nativeMotions: NativeMotionGroupInfo[];
  activeNativeMotion: string | null;
  onPlayNativeMotion: (group: string) => void;
  onStopNativeMotion: () => void;
  nativeExpressions: string[];
  activeNativeExpression: string | null;
  onSelectNativeExpression: (name: string | null) => void;
  isDebugQuery?: boolean;
}

const TABS: Array<{ id: ControlTab; label: string }> = [
  { id: 'tracking', label: 'Tracking' },
  { id: 'expressions', label: 'Emotions' },
  { id: 'lighting', label: 'VFX' },
  { id: 'camera', label: 'Camera' },
];

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <div className="mb-2 text-[10px] font-medium uppercase tracking-[0.14em] text-[#8396b8]">
      {children}
    </div>
  );
}

function ToggleRow({
  id,
  label,
  hint,
  checked,
  disabled = false,
  onChange,
}: {
  id: string;
  label: string;
  hint?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div
      className={`flex items-center justify-between gap-3 py-1.5 ${
        disabled ? 'opacity-55' : ''
      }`}
    >
      <div className="min-w-0">
        <label
          htmlFor={id}
          className={`block text-xs font-medium text-[#e4ebf7] ${
            disabled ? 'cursor-not-allowed' : 'cursor-pointer'
          }`}
        >
          {label}
        </label>
        {hint && <p className="text-[11px] text-[#7e90ae]">{hint}</p>}
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => {
          if (!disabled) onChange(!checked);
        }}
        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors ${
          disabled ? 'cursor-not-allowed' : ''
        } ${
          checked
            ? 'border-[#4fd0e8]/55 bg-[#15234a]'
            : 'border-white/12 bg-white/[0.06]'
        }`}
      >
        <span
          className={`inline-block h-3.5 w-3.5 transform rounded-full transition-transform ${
            checked
              ? 'translate-x-4 bg-[#4fd0e8]'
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
        <span className="font-mono-num text-[11px] text-[#4fd0e8]">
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
  manualPose,
  livePose,
  telemetry,
  statusMessage,
  live2dDescriptor,
  activeTab,
  onChangeTab,
  onUpdateState,
  onUpdateManualPose,
  onApplyNamedPose,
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
  onRestoreBuiltInRig,
  activeMotion,
  onPlayMotion,
  onStopMotion,
  activeModelId,
  isSwitchingModel,
  onSelectBuiltInModel,
  onOpenModelPicker,
  nativeMotions,
  activeNativeMotion,
  onPlayNativeMotion,
  onStopNativeMotion,
  nativeExpressions,
  activeNativeExpression,
  onSelectNativeExpression,
  isDebugQuery = false,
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
      className="studio-glass fixed right-4 top-[68px] z-20 flex max-h-[calc(100vh-88px)] w-[320px] flex-col overflow-hidden rounded-2xl sm:right-6"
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
                  ? 'bg-[#15234a]/90 text-[#f5f8ff] border border-[#4fd0e8]/30'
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
                  : 'border-[#4fd0e8]/30 bg-[#15234a]/50 text-[#dceeff]'
            }`}
          >
            {statusMessage.text}
          </div>
        )}

        {live2dDescriptor && (
          <Live2DStatusCard
            descriptor={live2dDescriptor}
            pose={livePose}
            onReturnToBuiltIn={onRestoreBuiltInRig}
          />
        )}

        {/* TAB 1: TRACKING & POSE LAB */}
        {activeTab === 'tracking' && (
          <div className="space-y-4">
            {/* Touma Kazusa Status Card & Live2D Cubism 4/5 Import */}
            <div>
              <div className="flex items-center justify-between">
                <SectionLabel>Character &amp; Engine</SectionLabel>
                <span className="mb-2 inline-flex items-center gap-1 text-[10px] text-[#7f8da6]">
                  <User className="h-3 w-3" />
                  {isSwitchingModel
                    ? 'Loading...'
                    : telemetry.engine === 'live2d-cubism'
                      ? 'Cubism 4/5'
                      : '2.5D Preview'}
                </span>
              </div>

              <div className="space-y-2.5 rounded-xl border border-white/[0.08] bg-white/[0.025] p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold text-[#f5f8ff]">
                      {activeModelId === 'custom_live2d'
                        ? telemetry.rigLabel
                        : 'Touma Kazusa'}
                    </div>
                    <div className="mt-0.5 text-[11px] text-[#8d9cb4]">
                      {telemetry.engine === 'live2d-cubism'
                        ? 'Official Live2D Cubism Core WASM'
                        : `${telemetry.layerCount || 18}-layer PixiJS v8 Artwork Rig`}
                    </div>
                  </div>
                  <span
                    className={`font-mono-num shrink-0 rounded-md border px-1.5 py-0.5 text-[10px] font-medium ${
                      telemetry.engine === 'live2d-cubism'
                        ? 'border-[#4fd0e8]/45 bg-[#15234a] text-[#4fd0e8]'
                        : 'border-white/[0.08] bg-white/[0.05] text-[#b8c6dc]'
                    }`}
                  >
                    {telemetry.engine === 'live2d-cubism'
                      ? 'Live2D Cubism 4 Active'
                      : '2.5D Preview'}
                  </span>
                </div>

                <button
                  id="btn-import-live2d-panel"
                  type="button"
                  disabled={isSwitchingModel}
                  onClick={onOpenModelPicker}
                  className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-[#4fd0e8]/40 bg-[#15234a]/80 px-3 py-2 text-[11px] font-medium text-[#edf6ff] transition-colors hover:border-[#4fd0e8]/70 hover:bg-[#15234a] hover:text-white disabled:cursor-wait disabled:opacity-65"
                >
                  <FolderOpen className="h-3.5 w-3.5 text-[#4fd0e8]" />
                  <span>Import Kazusa Live2D (.zip / .model3.json)</span>
                </button>

                {telemetry.engine === 'live2d-cubism' ? (
                  <button
                    id="avatar-model-kazusa_25d"
                    type="button"
                    disabled={isSwitchingModel}
                    onClick={() => onSelectBuiltInModel('kazusa_25d')}
                    className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-white/[0.09] bg-white/[0.03] px-3 py-1.5 text-[11px] font-medium text-[#c5d1e3] transition-colors hover:bg-white/[0.08] hover:text-white disabled:cursor-wait disabled:opacity-65"
                  >
                    <RotateCcw className="h-3 w-3" />
                    <span>Switch to Kazusa 2.5D Preview</span>
                  </button>
                ) : (
                  <button
                    id="avatar-model-kazusa_live2d"
                    type="button"
                    disabled={isSwitchingModel}
                    onClick={() => onSelectBuiltInModel('kazusa_live2d')}
                    title="Load app/public/live2d/models/Kazusa/Kazusa.model3.json if exported locally"
                    className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-[#7a8cff]/40 bg-[#7a8cff]/[0.06] px-3 py-1.5 text-[11px] font-medium text-[#d2dcff] transition-colors hover:border-[#7a8cff]/70 hover:bg-[#7a8cff]/[0.14] hover:text-white disabled:cursor-wait disabled:opacity-65"
                  >
                    <Layers className="h-3 w-3 text-[#7a8cff]" />
                    <span>Load Local Kazusa .moc3</span>
                  </button>
                )}

                <p className="text-[10.5px] leading-relaxed text-[#7e90ae]">
                  Export{' '}
                  <code className="font-mono-num text-[#c7d6f2]">
                    assets/exports/character_live2d_ready.psd
                  </code>{' '}
                  in Live2D Cubism Editor → drop{' '}
                  <code className="font-mono-num text-[#4fd0e8]">.zip</code> or
                  folder here for full Live2D Cubism 4/5 engine.
                </p>
              </div>
            </div>

            <div>
              <SectionLabel>Tracking Source</SectionLabel>
              <div className="grid grid-cols-4 gap-1.5">
                {(
                  [
                    { id: 'demo', label: 'Demo', icon: Sparkles },
                    { id: 'pose', label: 'Pose Lab', icon: Sliders },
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
                      className={`flex flex-col items-center gap-1 rounded-xl border px-1.5 py-2 text-[10px] font-medium transition-colors ${
                        selected
                          ? 'border-[#4fd0e8]/45 bg-[#15234a]/80 text-[#f2f6ff]'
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
                    <Waves className="h-3.5 w-3.5 text-[#4fd0e8]" />
                    Mic Vocal Energy
                  </span>
                  <span className="font-mono-num">
                    {Math.round(telemetry.audioLevel * 100)}%
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                  <div
                    className="h-full rounded-full bg-[#4fd0e8] transition-[width] duration-75"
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
                  hint="Vowel-rich A/I/U/E/O speech waves in Demo"
                  checked={state.demoTalking}
                  onChange={(demoTalking) => onUpdateState({ demoTalking })}
                />
              )}
              <ToggleRow
                id="toggle-cursor-look-at"
                label="Cursor Look-At"
                hint={
                  isDebugQuery
                    ? 'Auto-disabled in ?debug=1 QA mode'
                    : state.trackingMode === 'demo'
                      ? 'Eyes & head gently follow your pointer'
                      : 'Active in Demo mode (disabled in Pose Lab / QA)'
                }
                checked={
                  !isDebugQuery &&
                  state.trackingMode === 'demo' &&
                  state.cursorLookAt
                }
                disabled={isDebugQuery || state.trackingMode !== 'demo'}
                onChange={(cursorLookAt) => onUpdateState({ cursorLookAt })}
              />
              <ToggleRow
                id="toggle-hair-physics"
                label="Hair & Sidelock Physics"
                hint="Verlet pendulum sway on bangs, sidelocks & back hair"
                checked={state.physicsEnabled}
                onChange={(physicsEnabled) => onUpdateState({ physicsEnabled })}
              />
            </div>

            {/* Manual Pose Lab Controls */}
            {state.trackingMode === 'pose' ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <SectionLabel>QA Pose Presets</SectionLabel>
                  <button
                    id="btn-reset-pose"
                    type="button"
                    onClick={() => onApplyNamedPose('neutral')}
                    className="mb-2 inline-flex items-center gap-1 text-[10px] text-[#8fa1bc] transition-colors hover:text-[#edf4ff]"
                  >
                    <RotateCcw className="h-3 w-3" />
                    Neutral
                  </button>
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {QA_POSE_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      id={`qa-pose-${opt.id}`}
                      type="button"
                      onClick={() => onApplyNamedPose(opt.id)}
                      className="rounded-lg border border-white/[0.08] bg-white/[0.03] px-2 py-1.5 text-[11px] font-medium text-[#d4def0] transition-colors hover:border-[#4fd0e8]/40 hover:bg-[#15234a]/70 hover:text-white"
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <div>
                  <SectionLabel>Manual Rig Sliders</SectionLabel>
                  <div className="space-y-1 rounded-xl border border-white/[0.07] bg-white/[0.02] p-3">
                    <SliderRow
                      id="slider-pose-yaw"
                      label="Head Yaw"
                      value={manualPose.yaw}
                      min={-30}
                      max={30}
                      step={1}
                      displayValue={`${Math.round(manualPose.yaw)}°`}
                      onChange={(yaw) => onUpdateManualPose({ yaw })}
                    />
                    <SliderRow
                      id="slider-pose-pitch"
                      label="Head Pitch"
                      value={manualPose.pitch}
                      min={-20}
                      max={20}
                      step={1}
                      displayValue={`${Math.round(manualPose.pitch)}°`}
                      onChange={(pitch) => onUpdateManualPose({ pitch })}
                    />
                    <SliderRow
                      id="slider-pose-roll"
                      label="Head Roll"
                      value={manualPose.roll}
                      min={-25}
                      max={25}
                      step={1}
                      displayValue={`${Math.round(manualPose.roll)}°`}
                      onChange={(roll) => onUpdateManualPose({ roll })}
                    />
                    <SliderRow
                      id="slider-pose-blink-l"
                      label="Blink Left"
                      value={manualPose.blinkLeft}
                      min={0}
                      max={1}
                      step={0.01}
                      displayValue={manualPose.blinkLeft.toFixed(2)}
                      onChange={(blinkLeft) => onUpdateManualPose({ blinkLeft })}
                    />
                    <SliderRow
                      id="slider-pose-blink-r"
                      label="Blink Right"
                      value={manualPose.blinkRight}
                      min={0}
                      max={1}
                      step={0.01}
                      displayValue={manualPose.blinkRight.toFixed(2)}
                      onChange={(blinkRight) => onUpdateManualPose({ blinkRight })}
                    />
                    <SliderRow
                      id="slider-pose-eye-x"
                      label="Eye Gaze X"
                      value={manualPose.eyeX}
                      min={-1}
                      max={1}
                      step={0.02}
                      displayValue={manualPose.eyeX.toFixed(2)}
                      onChange={(eyeX) => onUpdateManualPose({ eyeX })}
                    />
                    <SliderRow
                      id="slider-pose-eye-y"
                      label="Eye Gaze Y"
                      value={manualPose.eyeY}
                      min={-1}
                      max={1}
                      step={0.02}
                      displayValue={manualPose.eyeY.toFixed(2)}
                      onChange={(eyeY) => onUpdateManualPose({ eyeY })}
                    />
                    <SliderRow
                      id="slider-pose-mouth-open"
                      label="Mouth Open"
                      value={manualPose.mouthOpen}
                      min={0}
                      max={1}
                      step={0.01}
                      displayValue={manualPose.mouthOpen.toFixed(2)}
                      onChange={(mouthOpen) =>
                        onUpdateManualPose({
                          mouthOpen,
                          vowel:
                            mouthOpen > 0.05 && manualPose.vowel === 'neutral'
                              ? 'a'
                              : mouthOpen <= 0.02
                                ? 'neutral'
                                : manualPose.vowel,
                        })
                      }
                    />
                  </div>
                </div>

                <div>
                  <SectionLabel>Vowel Articulation</SectionLabel>
                  <div className="grid grid-cols-6 gap-1">
                    {VOWEL_OPTIONS.map((opt) => {
                      const active = manualPose.vowel === opt.id;
                      const handleVowel = (vowel: VowelShape) => {
                        onUpdateManualPose({
                          vowel,
                          mouthOpen:
                            vowel === 'neutral'
                              ? 0
                              : Math.max(manualPose.mouthOpen, 0.65),
                        });
                      };
                      return (
                        <button
                          key={opt.id}
                          id={`vowel-${opt.id}`}
                          type="button"
                          onClick={() => handleVowel(opt.id)}
                          className={`rounded-lg border py-1.5 text-[10px] font-medium transition-colors ${
                            active
                              ? 'border-[#4fd0e8]/55 bg-[#15234a] text-[#4fd0e8]'
                              : 'border-white/[0.08] bg-white/[0.03] text-[#98a8c4] hover:bg-white/[0.07] hover:text-white'
                          }`}
                        >
                          {opt.label === 'Neutral' ? '—' : opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            ) : (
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
            )}
          </div>
        )}

        {/* TAB 2: EXPRESSIONS */}
        {activeTab === 'expressions' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <SectionLabel>VN Expression Hotkeys</SectionLabel>
              <span className="mb-2 inline-flex items-center gap-1 text-[10px] text-[#7f8da6]">
                <Smile className="h-3 w-3" />
                Keys 1–5
              </span>
            </div>

            <div className="space-y-1.5">
              {EXPRESSION_OPTIONS.map((option) => {
                const active = state.expression === option.id;
                return (
                  <button
                    key={option.id}
                    id={`expression-${option.id}`}
                    type="button"
                    onClick={() => onUpdateState({ expression: option.id })}
                    className={`flex w-full items-center justify-between rounded-xl border px-3 py-2.5 text-left transition-colors ${
                      active
                        ? 'border-[#4fd0e8]/45 bg-[#15234a]/80 text-[#f5f8ff]'
                        : 'border-white/[0.06] bg-white/[0.02] text-[#c7d2e3] hover:bg-white/[0.06] hover:text-white'
                    }`}
                  >
                    <div>
                      <div className="flex items-center gap-1.5 text-xs font-medium">
                        <span>{option.label}</span>
                        <span className="text-[10px] font-normal text-[#7a8cff]">
                          · {option.viLabel}
                        </span>
                      </div>
                      <div className="text-[11px] text-[#7f8ea6]">
                        {option.subtitle}
                      </div>
                    </div>
                    <kbd
                      className={`font-mono-num rounded-md px-2 py-0.5 text-[11px] ${
                        active
                          ? 'bg-[#4fd0e8]/20 text-[#4fd0e8]'
                          : 'bg-white/[0.06] text-[#8d9cb4]'
                      }`}
                    >
                      {option.hotkey}
                    </kbd>
                  </button>
                );
              })}
            </div>

            {/* Native Live2D Expressions (.exp3.json) when available */}
            {telemetry.engine === 'live2d-cubism' &&
              nativeExpressions.length > 0 && (
                <div className="border-t border-white/[0.07] pt-3">
                  <div className="flex items-center justify-between">
                    <SectionLabel>Native Live2D Expressions</SectionLabel>
                    {activeNativeExpression && (
                      <button
                        id="btn-reset-native-expression"
                        type="button"
                        onClick={() => onSelectNativeExpression(null)}
                        className="mb-2 inline-flex items-center gap-1 text-[10px] font-medium text-[#4fd0e8] transition-colors hover:text-[#9ee8f7]"
                      >
                        <RotateCcw className="h-2.5 w-2.5" />
                        Reset
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {nativeExpressions.map((exprName) => {
                      const active = activeNativeExpression === exprName;
                      return (
                        <button
                          key={exprName}
                          id={`native-expr-${exprName}`}
                          type="button"
                          onClick={() =>
                            onSelectNativeExpression(active ? null : exprName)
                          }
                          className={`rounded-lg border px-2 py-1.5 text-[11px] font-medium transition-colors ${
                            active
                              ? 'border-[#4fd0e8]/55 bg-[#15234a]/85 text-[#f5f8ff]'
                              : 'border-white/[0.06] bg-white/[0.02] text-[#c7d2e3] hover:border-[#4fd0e8]/30 hover:bg-white/[0.06] hover:text-white'
                          }`}
                        >
                          <span className="truncate">{exprName}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

            {/* Live2D Motions / Gestures */}
            {telemetry.engine === 'live2d-cubism' ? (
              <div className="border-t border-white/[0.07] pt-3">
                <div className="flex items-center justify-between">
                  <SectionLabel>Native Live2D Motions</SectionLabel>
                  {activeNativeMotion ? (
                    <button
                      id="btn-stop-native-motion"
                      type="button"
                      onClick={onStopNativeMotion}
                      className="mb-2 inline-flex items-center gap-1 text-[10px] font-medium text-[#4fd0e8] transition-colors hover:text-[#9ee8f7]"
                    >
                      <Square className="h-2.5 w-2.5 fill-current" />
                      Stop
                    </button>
                  ) : (
                    <span className="mb-2 inline-flex items-center gap-1 text-[10px] text-[#7f8da6]">
                      <Play className="h-2.5 w-2.5" />
                      .motion3.json
                    </span>
                  )}
                </div>

                {nativeMotions.length > 0 ? (
                  <div className="grid grid-cols-2 gap-1.5">
                    {nativeMotions.map((motion, idx) => {
                      const playing = activeNativeMotion === motion.group;
                      const isLastOdd =
                        nativeMotions.length % 2 === 1 &&
                        idx === nativeMotions.length - 1;
                      return (
                        <button
                          key={motion.group}
                          id={`native-motion-${motion.group}`}
                          type="button"
                          onClick={() => onPlayNativeMotion(motion.group)}
                          className={`flex items-center justify-between gap-2 rounded-xl border px-2.5 py-2 text-left transition-colors ${
                            isLastOdd ? 'col-span-2' : ''
                          } ${
                            playing
                              ? 'border-[#4fd0e8]/55 bg-[#15234a]/85 text-[#f5f8ff] shadow-[0_0_12px_rgba(79,208,232,0.16)]'
                              : 'border-white/[0.06] bg-white/[0.02] text-[#c7d2e3] hover:border-[#4fd0e8]/30 hover:bg-white/[0.06] hover:text-white'
                          }`}
                        >
                          <span className="flex min-w-0 items-center gap-1.5 text-[11px] font-medium">
                            <span
                              className={`h-1.5 w-1.5 shrink-0 rounded-full transition-colors ${
                                playing
                                  ? 'animate-pulse bg-[#4fd0e8]'
                                  : 'bg-white/20'
                              }`}
                            />
                            <span className="truncate">{motion.group}</span>
                          </span>
                          <span
                            className={`font-mono-num shrink-0 text-[10px] ${
                              playing ? 'text-[#4fd0e8]' : 'text-[#7f8ea6]'
                            }`}
                          >
                            ×{motion.count}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <p className="text-[11px] text-[#7c8ba3]">
                    No motion groups defined in this .model3.json.
                  </p>
                )}
              </div>
            ) : (
              <div className="border-t border-white/[0.07] pt-3">
                <div className="flex items-center justify-between">
                  <SectionLabel>2.5D Rig Motions</SectionLabel>
                  {activeMotion ? (
                    <button
                      id="btn-stop-motion"
                      type="button"
                      onClick={onStopMotion}
                      className="mb-2 inline-flex items-center gap-1 text-[10px] font-medium text-[#4fd0e8] transition-colors hover:text-[#9ee8f7]"
                    >
                      <Square className="h-2.5 w-2.5 fill-current" />
                      Stop
                    </button>
                  ) : (
                    <span className="mb-2 inline-flex items-center gap-1 text-[10px] text-[#7f8da6]">
                      <Play className="h-2.5 w-2.5" />
                      One-shot
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  {MOTION_PRESET_LIST.map((motion, idx) => {
                    const playing = activeMotion === motion.id;
                    const isLastOdd =
                      MOTION_PRESET_LIST.length % 2 === 1 &&
                      idx === MOTION_PRESET_LIST.length - 1;
                    return (
                      <button
                        key={motion.id}
                        id={`motion-${motion.id}`}
                        type="button"
                        title={motion.description}
                        onClick={() => onPlayMotion(motion.id)}
                        className={`flex items-center justify-between gap-2 rounded-xl border px-2.5 py-2 text-left transition-colors ${
                          isLastOdd ? 'col-span-2' : ''
                        } ${
                          playing
                            ? 'border-[#4fd0e8]/55 bg-[#15234a]/85 text-[#f5f8ff] shadow-[0_0_12px_rgba(79,208,232,0.16)]'
                            : 'border-white/[0.06] bg-white/[0.02] text-[#c7d2e3] hover:border-[#4fd0e8]/30 hover:bg-white/[0.06] hover:text-white'
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-1.5 text-[11px] font-medium">
                          <span
                            className={`h-1.5 w-1.5 shrink-0 rounded-full transition-colors ${
                              playing
                                ? 'animate-pulse bg-[#4fd0e8]'
                                : 'bg-white/20'
                            }`}
                          />
                          <span className="truncate">{motion.label}</span>
                        </span>
                        <span
                          className={`font-mono-num shrink-0 text-[10px] ${
                            playing ? 'text-[#4fd0e8]' : 'text-[#7f8ea6]'
                          }`}
                        >
                          {motion.durationSec.toFixed(1)}s
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB 3: VFX & ATMOSPHERE */}
        {activeTab === 'lighting' && (
          <div className="space-y-4">
            <div>
              <div className="mb-2 flex items-center justify-between">
                <SectionLabel>Midnight Rim Light</SectionLabel>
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
                  label="Rim Aura Intensity"
                  value={state.rimIntensity}
                  min={0}
                  max={1}
                  step={0.02}
                  displayValue={state.rimIntensity.toFixed(2)}
                  onChange={(rimIntensity) => onUpdateState({ rimIntensity })}
                />
              </div>
            </div>

            <div>
              <SectionLabel>Midnight Piano VFX</SectionLabel>
              <div className="space-y-2 rounded-xl border border-white/[0.07] bg-white/[0.02] px-3 py-2">
                <ToggleRow
                  id="toggle-particles"
                  label="Floating Light Particles"
                  hint={
                    state.backgroundMode === 'piano'
                      ? 'Drifting concert-hall light motes'
                      : 'Auto-suppressed in Transparent/Chroma for clean OBS key'
                  }
                  checked={state.particlesEnabled}
                  onChange={(particlesEnabled) =>
                    onUpdateState({ particlesEnabled })
                  }
                />
              </div>
            </div>

            <div className="flex items-center justify-between rounded-xl border border-white/[0.06] bg-white/[0.015] px-3 py-2 text-[11px] text-[#8b99b1]">
              <span className="inline-flex items-center gap-1.5">
                <Layers className="h-3.5 w-3.5 text-[#4fd0e8]" />
                {telemetry.engine === 'live2d-cubism'
                  ? 'Live2D Cubism 4/5 Core'
                  : 'PixiJS v8 2.5D Mesh Rig'}
              </span>
              <span className="font-mono-num text-[10px] text-[#4fd0e8]">
                {telemetry.canvasWidth}×{telemetry.canvasHeight}
              </span>
            </div>
          </div>
        )}

        {/* TAB 4: CAMERA & OBS */}
        {activeTab === 'camera' && (
          <div className="space-y-4">
            <div>
              <SectionLabel>OBS Backdrop Mode</SectionLabel>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { id: 'piano', label: 'Piano VFX' },
                    { id: 'transparent', label: 'Transparent' },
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
                          ? 'border-[#4fd0e8]/45 bg-[#15234a]/80 text-[#f5f8ff]'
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
                    hint="Auto-hides when HUD is off (H or ?hud=0)"
                    checked={showAlphaGrid}
                    onChange={onToggleAlphaGrid}
                  />
                </div>
              )}
            </div>

            <div>
              <div className="mb-2 flex items-center justify-between">
                <SectionLabel>Camera Framing</SectionLabel>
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
                      className={`rounded-xl border px-1.5 py-2 text-[10px] font-medium transition-colors ${
                        active
                          ? 'border-[#4fd0e8]/45 bg-[#15234a]/80 text-[#f5f8ff]'
                          : 'border-white/[0.07] bg-white/[0.02] text-[#98a6be] hover:bg-white/[0.06] hover:text-white'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>

              <div className="mt-2 rounded-xl border border-white/[0.07] bg-white/[0.02] px-3 py-2">
                <SliderRow
                  id="slider-camera-zoom"
                  label="Zoom (Scroll Wheel)"
                  value={state.camera.zoom}
                  min={0.5}
                  max={2.4}
                  step={0.05}
                  displayValue={`${Math.round(state.camera.zoom * 100)}%`}
                  onChange={(zoom) =>
                    onUpdateState({ camera: { ...state.camera, zoom } })
                  }
                />
                <div className="flex items-center justify-between pt-1 text-[10px] text-[#7e90ae]">
                  <span>Drag canvas to pan</span>
                  <span className="font-mono-num text-[#98a8c4]">
                    X:{Math.round(state.camera.panX)} Y:{Math.round(state.camera.panY)}
                  </span>
                </div>
              </div>

              {/* Save custom camera framing */}
              <form onSubmit={handleSavePreset} className="mt-2.5 flex gap-1.5">
                <input
                  id="input-custom-preset"
                  type="text"
                  value={presetName}
                  onChange={(e) => setPresetName(e.target.value)}
                  placeholder="Save current framing..."
                  maxLength={24}
                  className="min-w-0 flex-1 rounded-xl border border-white/[0.09] bg-black/25 px-2.5 py-1.5 text-xs text-[#edf3fc] placeholder-[#6b7890] outline-none transition-colors focus:border-[#4fd0e8]/45"
                />
                <button
                  id="btn-save-preset"
                  type="submit"
                  className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-white/[0.1] bg-white/[0.06] px-2.5 py-1.5 text-xs font-medium text-[#e4ecf8] transition-colors hover:bg-white/[0.12]"
                  title="Save current zoom & pan framing to localStorage"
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
                        <Camera className="h-3 w-3 shrink-0 text-[#4fd0e8]" />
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
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-[#4fd0e8]/35 bg-[#15234a]/75 px-3 py-2 text-xs font-medium text-[#edf6ff] transition-colors hover:bg-[#15234a]"
              >
                {obsCopied ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-[#4fd0e8]" />
                    <span>Copied OBS Source URL</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5 text-[#4fd0e8]" />
                    <span>Copy OBS URL (?bg=transparent&amp;hud=0)</span>
                  </>
                )}
              </button>
              <p className="text-[11px] leading-relaxed text-[#7c8ba3]">
                Drop a Live2D{' '}
                <code className="font-mono-num text-[#4fd0e8]">.model3.json</code>{' '}
                or custom{' '}
                <code className="font-mono-num text-[#7a8cff]">rig_data.json</code>{' '}
                onto the viewport, or press{' '}
                <kbd className="font-mono-num rounded bg-white/[0.07] px-1 text-[#c6d6ee]">
                  H
                </kbd>{' '}
                to hide all HUD panels.
              </p>

              {(telemetry.isCustomSource ||
                telemetry.engine === 'live2d-cubism') && (
                <button
                  type="button"
                  onClick={onRestoreBuiltInRig}
                  className="w-full rounded-xl border border-white/[0.08] bg-white/[0.03] px-3 py-1.5 text-xs text-[#b8c6dc] transition-colors hover:bg-white/[0.08] hover:text-white"
                >
                  Switch to Kazusa 2.5D Preview
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}

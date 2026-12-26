import {
  EyeOff,
  FolderOpen,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import type { StageEngineType } from '../live2d/types';
import type { TrackingMode } from '../tracking/types';

export interface StudioTelemetry {
  fps: number;
  hasSignal: boolean;
  audioLevel: number;
  rigReady: boolean;
  layerCount: number;
  canvasWidth: number;
  canvasHeight: number;
  rigLabel: string;
  isCustomSource: boolean;
  engine: StageEngineType;
}

interface TopBarProps {
  telemetry: StudioTelemetry;
  trackingMode: TrackingMode;
  panelOpen: boolean;
  onTogglePanel: () => void;
  onQuickModeCycle: () => void;
  onOpenModelPicker: () => void;
  onRestoreBuiltInRig: () => void;
  onHideHud: () => void;
}

const MODE_LABELS: Record<TrackingMode, string> = {
  demo: 'Demo Mode',
  pose: 'Pose Lab',
  webcam: 'Webcam',
  audio: 'Audio Mic',
};

export function TopBar({
  telemetry,
  trackingMode,
  panelOpen,
  onTogglePanel,
  onQuickModeCycle,
  onOpenModelPicker,
  onRestoreBuiltInRig,
  onHideHud,
}: TopBarProps) {
  const engineBadge = !telemetry.rigReady
    ? 'Loading...'
    : telemetry.engine === 'live2d-cubism'
      ? 'Live2D Cubism 4'
      : `${telemetry.layerCount} Layers`;

  return (
    <header className="pointer-events-none fixed inset-x-0 top-0 z-20 flex items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
      {/* Left: Nocturne Live2D Studio brand & active model badge */}
      <div className="pointer-events-auto flex items-center gap-3">
        <div className="studio-glass flex items-center gap-3 rounded-xl px-3.5 py-2">
          <div className="flex items-baseline gap-2">
            <h1 className="font-editorial text-[19px] font-medium tracking-[0.04em] text-[#f2f4f9]">
              Nocturne Live2D
            </h1>
            <span className="hidden text-[10px] uppercase tracking-[0.18em] text-[#7a8cff] sm:inline">
              VTuber Studio
            </span>
          </div>

          <span className="h-3.5 w-px bg-white/10" aria-hidden="true" />

          <div className="flex items-center gap-2 text-xs">
            <span className="max-w-[165px] truncate font-medium text-[#e0e8f7] sm:max-w-[230px]">
              {telemetry.rigLabel}
            </span>
            <span className="font-mono-num rounded-md bg-[#15234a]/80 px-1.5 py-0.5 text-[10px] tracking-wide text-[#4fd0e8] border border-[#4fd0e8]/25">
              {engineBadge}
            </span>
          </div>

          {(telemetry.isCustomSource ||
            telemetry.engine === 'live2d-cubism') && (
            <button
              id="btn-restore-builtin-rig"
              type="button"
              onClick={onRestoreBuiltInRig}
              title="Switch back to Touma Kazusa (2.5D Preview)"
              className="ml-0.5 inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-[#98a8c4] transition-colors hover:bg-white/[0.08] hover:text-[#f2f4f9]"
            >
              <RotateCcw className="h-3 w-3" />
              <span className="hidden md:inline">Kazusa 2.5D</span>
            </button>
          )}
        </div>
      </div>

      {/* Right: Live telemetry + primary studio actions */}
      <div className="pointer-events-auto flex items-center gap-2">
        <div className="studio-glass hidden items-center gap-2.5 rounded-xl px-3 py-2 text-xs md:flex">
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              telemetry.hasSignal ? 'bg-[#4fd0e8]' : 'bg-[#d8b474]'
            }`}
            aria-hidden="true"
          />
          <span className="text-[#dce4f2]">{MODE_LABELS[trackingMode]}</span>
          <span className="h-3 w-px bg-white/10" aria-hidden="true" />
          <span className="font-mono-num text-[11px] text-[#98a8c4]">
            {telemetry.fps} FPS
          </span>
        </div>

        <button
          id="btn-quick-mode-toggle"
          type="button"
          onClick={onQuickModeCycle}
          className={`studio-glass inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium transition-colors ${
            trackingMode === 'demo'
              ? 'bg-[#15234a]/75 text-[#edf6ff] border-[#4fd0e8]/40'
              : 'text-[#c3cfe2] hover:bg-white/[0.08] hover:text-white'
          }`}
          title={
            trackingMode === 'demo'
              ? 'Demo Mode active (click to switch to Pose Lab)'
              : 'Switch to animated Demo Mode'
          }
        >
          <Sparkles className="h-3.5 w-3.5 text-[#4fd0e8]" />
          <span className="hidden sm:inline">
            {trackingMode === 'demo' ? 'Demo Active' : 'Demo Mode'}
          </span>
        </button>

        <button
          id="btn-load-model"
          type="button"
          onClick={onOpenModelPicker}
          className="studio-glass inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium text-[#e4ebf7] transition-colors hover:bg-white/[0.1] hover:text-white"
          title="Import Live2D .zip archive or .model3.json files"
        >
          <FolderOpen className="h-3.5 w-3.5 text-[#7a8cff]" />
          <span className="hidden sm:inline">Import Live2D</span>
        </button>

        <button
          id="btn-toggle-panel"
          type="button"
          onClick={onTogglePanel}
          aria-pressed={panelOpen}
          className={`studio-glass inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium transition-colors ${
            panelOpen
              ? 'text-[#edf4ff] border-[#7a8cff]/40'
              : 'text-[#a8b5ca] hover:bg-white/[0.08] hover:text-white'
          }`}
          title="Toggle Studio Inspector Panel"
        >
          <SlidersHorizontal className="h-3.5 w-3.5" />
          <span className="hidden lg:inline">Inspector</span>
        </button>

        <button
          id="btn-hide-hud"
          type="button"
          onClick={onHideHud}
          className="studio-glass inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium text-[#c5d0e2] transition-colors hover:bg-white/[0.1] hover:text-white"
          title="Hide HUD for clean OBS capture (Hotkey: H)"
        >
          <EyeOff className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Hide HUD</span>
          <kbd className="font-mono-num hidden rounded bg-white/[0.08] px-1.5 py-0.5 text-[10px] text-[#4fd0e8] md:inline">
            H
          </kbd>
        </button>
      </div>
    </header>
  );
}

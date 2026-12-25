import {
  EyeOff,
  FolderOpen,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import type { TrackingMode } from '../tracking/types';
import type { StudioTelemetry } from '../vfx/vnSceneManager';

interface TopBarProps {
  telemetry: StudioTelemetry;
  trackingMode: TrackingMode;
  panelOpen: boolean;
  onTogglePanel: () => void;
  onToggleDemoMode: () => void;
  onOpenVrmPicker: () => void;
  onUseBuiltInDemo: () => void;
  onHideHud: () => void;
}

const MODE_LABELS: Record<TrackingMode, string> = {
  demo: 'Demo Mode',
  webcam: 'Webcam',
  audio: 'Audio Lip-Sync',
};

export function TopBar({
  telemetry,
  trackingMode,
  panelOpen,
  onTogglePanel,
  onToggleDemoMode,
  onOpenVrmPicker,
  onUseBuiltInDemo,
  onHideHud,
}: TopBarProps) {
  const versionBadge =
    telemetry.vrmVersion === 'stylized'
      ? 'VN Bust'
      : `VRM ${telemetry.vrmVersion}.0`;

  return (
    <header className="pointer-events-none fixed inset-x-0 top-0 z-20 flex items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
      {/* Left: Concert-hall editorial brand & active model status */}
      <div className="pointer-events-auto flex items-center gap-3">
        <div className="studio-glass flex items-center gap-3 rounded-xl px-3.5 py-2">
          <div className="flex items-baseline gap-2">
            <h1 className="font-editorial text-[19px] font-medium tracking-[0.04em] text-[#f2f4f9]">
              Nocturne VRM
            </h1>
            <span className="hidden text-[11px] uppercase tracking-[0.16em] text-[#7f8da6] sm:inline">
              Studio
            </span>
          </div>

          <span className="h-3.5 w-px bg-white/10" aria-hidden="true" />

          <div className="flex items-center gap-2 text-xs">
            <span className="max-w-[170px] truncate font-medium text-[#dbe4f2] sm:max-w-[230px]">
              {telemetry.avatarName}
            </span>
            <span className="font-mono-num rounded-md bg-white/[0.06] px-1.5 py-0.5 text-[10px] tracking-wide text-[#a6c4eb]">
              {versionBadge}
            </span>
          </div>

          {telemetry.avatarKind === 'vrm' && (
            <button
              id="btn-reset-vn-bust"
              type="button"
              onClick={onUseBuiltInDemo}
              title="Switch back to built-in stylized Mature VN bust"
              className="ml-0.5 inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-[#98a5ba] transition-colors hover:bg-white/[0.08] hover:text-[#f2f4f9]"
            >
              <RotateCcw className="h-3 w-3" />
              <span className="hidden md:inline">Use VN Bust</span>
            </button>
          )}
        </div>
      </div>

      {/* Right: Live telemetry + primary studio actions */}
      <div className="pointer-events-auto flex items-center gap-2">
        <div className="studio-glass hidden items-center gap-2.5 rounded-xl px-3 py-2 text-xs md:flex">
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              telemetry.hasSignal ? 'bg-[#8fd4b8]' : 'bg-[#d8b474]'
            }`}
            aria-hidden="true"
          />
          <span className="text-[#dce4f2]">{MODE_LABELS[trackingMode]}</span>
          <span className="h-3 w-px bg-white/10" aria-hidden="true" />
          <span className="font-mono-num text-[11px] text-[#98a5ba]">
            {telemetry.fps} FPS
          </span>
        </div>

        <button
          id="btn-quick-demo-toggle"
          type="button"
          onClick={onToggleDemoMode}
          className={`studio-glass inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium transition-colors ${
            trackingMode === 'demo'
              ? 'bg-[#a6c4eb]/18 text-[#edf4ff] border-[#a6c4eb]/35'
              : 'text-[#c3cfe2] hover:bg-white/[0.08] hover:text-white'
          }`}
          title={
            trackingMode === 'demo'
              ? 'Demo Mode active (click to switch to Webcam)'
              : 'Enable Demo Mode (No Webcam)'
          }
        >
          <Sparkles className="h-3.5 w-3.5 text-[#a6c4eb]" />
          <span className="hidden sm:inline">
            {trackingMode === 'demo' ? 'Demo Active' : 'Demo Mode'}
          </span>
        </button>

        <button
          id="btn-load-vrm"
          type="button"
          onClick={onOpenVrmPicker}
          className="studio-glass inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium text-[#e4ebf7] transition-colors hover:bg-white/[0.1] hover:text-white"
        >
          <FolderOpen className="h-3.5 w-3.5 text-[#a6c4eb]" />
          <span className="hidden sm:inline">Load .vrm</span>
        </button>

        <button
          id="btn-toggle-panel"
          type="button"
          onClick={onTogglePanel}
          aria-pressed={panelOpen}
          className={`studio-glass inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium transition-colors ${
            panelOpen
              ? 'text-[#edf4ff] border-white/20'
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
          <kbd className="font-mono-num hidden rounded bg-white/[0.08] px-1.5 py-0.5 text-[10px] text-[#a6c4eb] md:inline">
            H
          </kbd>
        </button>
      </div>
    </header>
  );
}

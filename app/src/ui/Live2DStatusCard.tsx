import { CheckCircle2, AlertTriangle, Layers, RotateCcw } from 'lucide-react';
import {
  mapPoseToLive2DParameters,
  type Live2DModelDescriptor,
} from '../adapters/live2dAdapter';
import type { Rig25DPose } from '../tracking/types';

interface Live2DStatusCardProps {
  descriptor: Live2DModelDescriptor;
  pose: Rig25DPose;
  onReturnToBuiltIn: () => void;
}

export function Live2DStatusCard({
  descriptor,
  pose,
  onReturnToBuiltIn,
}: Live2DStatusCardProps) {
  const liveParams = mapPoseToLive2DParameters(pose, descriptor);
  const telemetryKeys = [
    'ParamAngleX',
    'ParamAngleY',
    'ParamAngleZ',
    'ParamEyeLOpen',
    'ParamEyeROpen',
    'ParamMouthOpenY',
    'ParamEyeBallX',
    'ParamEyeBallY',
  ];

  return (
    <div className="space-y-2.5 rounded-xl border border-[#4fd0e8]/30 bg-[#15234a]/45 p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <Layers className="h-3.5 w-3.5 shrink-0 text-[#4fd0e8]" />
            <span className="truncate text-xs font-semibold text-[#f2f6ff]">
              {descriptor.modelName}
            </span>
          </div>
          <p className="mt-0.5 text-[10px] text-[#98a8c4]">
            Live2D Cubism v{descriptor.version} Manifest • Parameter Telemetry Active
          </p>
        </div>
        <span className="font-mono-num shrink-0 rounded bg-[#4fd0e8]/15 px-1.5 py-0.5 text-[10px] text-[#4fd0e8]">
          .model3.json
        </span>
      </div>

      {/* Manifest Asset Inventory */}
      <div className="grid grid-cols-2 gap-1.5 text-[10px]">
        <div className="rounded-lg bg-black/25 px-2 py-1.5">
          <div className="text-[#7e90ae]">Moc Binary</div>
          <div className="mt-0.5 flex items-center gap-1 truncate text-[#dce6f7]">
            {descriptor.inventory.mocPresent ? (
              <CheckCircle2 className="h-3 w-3 shrink-0 text-[#4fd0e8]" />
            ) : (
              <AlertTriangle className="h-3 w-3 shrink-0 text-amber-300" />
            )}
            <span className="truncate font-mono-num">{descriptor.mocFile}</span>
          </div>
        </div>
        <div className="rounded-lg bg-black/25 px-2 py-1.5">
          <div className="text-[#7e90ae]">Textures</div>
          <div className="mt-0.5 font-mono-num text-[#dce6f7]">
            {descriptor.inventory.totalDroppedFiles > 0
              ? `${descriptor.inventory.texturesFound.length}/${descriptor.textures.length} loaded`
              : `${descriptor.textures.length} declared`}
          </div>
        </div>
      </div>

      {/* Parameter Groups */}
      <div className="flex flex-wrap gap-1 text-[10px]">
        <span className="rounded bg-white/[0.06] px-1.5 py-0.5 text-[#c5d4ec]">
          EyeBlink: {descriptor.eyeBlinkParamIds.length}
        </span>
        <span className="rounded bg-white/[0.06] px-1.5 py-0.5 text-[#c5d4ec]">
          LipSync: {descriptor.lipSyncParamIds.length}
        </span>
        <span className="rounded bg-white/[0.06] px-1.5 py-0.5 text-[#c5d4ec]">
          Expressions: {descriptor.expressions.length}
        </span>
        {descriptor.physicsFile && (
          <span className="rounded bg-[#7a8cff]/20 px-1.5 py-0.5 text-[#c9d2ff]">
            Physics
          </span>
        )}
      </div>

      {/* Live Parameter Telemetry */}
      <div className="rounded-lg bg-black/30 p-2">
        <div className="mb-1 text-[9px] uppercase tracking-[0.14em] text-[#7e90ae]">
          Live Cubism Parameter Telemetry
        </div>
        <div className="grid grid-cols-2 gap-x-2.5 gap-y-0.5 font-mono-num text-[10px]">
          {telemetryKeys.map((key) => (
            <div key={key} className="flex items-center justify-between">
              <span className="truncate text-[#8fa2c0]">{key.replace('Param', '')}</span>
              <span className="text-[#4fd0e8]">
                {(liveParams[key] ?? 0).toFixed(2)}
              </span>
            </div>
          ))}
        </div>
      </div>

      {descriptor.warnings.length > 0 && (
        <div className="space-y-0.5 rounded-lg border border-amber-300/20 bg-amber-950/30 px-2 py-1.5 text-[10px] text-amber-100/90">
          {descriptor.warnings.slice(0, 2).map((w, idx) => (
            <div key={idx} className="leading-snug">
              • {w}
            </div>
          ))}
        </div>
      )}

      <button
        id="btn-live2d-return-builtin"
        type="button"
        onClick={onReturnToBuiltIn}
        className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-white/12 bg-white/[0.06] px-2.5 py-1.5 text-[11px] font-medium text-[#e6eefc] transition-colors hover:bg-white/[0.12]"
      >
        <RotateCcw className="h-3 w-3 text-[#4fd0e8]" />
        Switch Back to Built-in 2.5D Rig
      </button>
    </div>
  );
}

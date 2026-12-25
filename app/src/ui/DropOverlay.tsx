import { Upload } from 'lucide-react';

interface DropOverlayProps {
  visible: boolean;
}

export function DropOverlay({ visible }: DropOverlayProps) {
  if (!visible) return null;

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-[#060914]/76 backdrop-blur-md transition-opacity"
    >
      <div className="studio-glass flex max-w-md flex-col items-center rounded-2xl border-[#4fd0e8]/35 px-10 py-9 text-center">
        <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-full border border-[#4fd0e8]/35 bg-[#15234a]/70 text-[#4fd0e8]">
          <Upload className="h-5 w-5" />
        </div>
        <div className="font-editorial text-2xl font-medium tracking-wide text-[#f4f7fc]">
          Drop Live2D or 2.5D Rig
        </div>
        <p className="mt-2 text-xs leading-relaxed text-[#98a8c4]">
          Drop a Live2D Cubism{' '}
          <code className="font-mono-num text-[#4fd0e8]">.model3.json</code>{' '}
          (with optional <code className="font-mono-num text-[#c7d6f2]">.moc3</code>,
          textures &amp; physics) or a custom{' '}
          <code className="font-mono-num text-[#7a8cff]">rig_data.json</code>{' '}
          manifest anywhere in the studio.
        </p>
      </div>
    </div>
  );
}

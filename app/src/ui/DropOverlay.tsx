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
          Drop Kazusa Live2D Model
        </div>
        <p className="mt-2 text-xs leading-relaxed text-[#98a8c4]">
          Drop any Live2D Cubism 4/5{' '}
          <code className="font-mono-num text-[#4fd0e8]">.zip</code> archive or
          exported folder containing{' '}
          <code className="font-mono-num text-[#c7d6f2]">.model3.json</code> +{' '}
          <code className="font-mono-num text-[#c7d6f2]">.moc3</code> &amp;
          textures — or a 2.5D{' '}
          <code className="font-mono-num text-[#7a8cff]">bindings.json</code>.
        </p>
      </div>
    </div>
  );
}
